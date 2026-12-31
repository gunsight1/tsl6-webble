# tsl6-webble/ · v2.11.2 실측 결과 재평가 및 v2.10.1 재개 완료 보고서

- **작성 시각**: 2026-12-30 19:52 KST (`WB-2112-02`)
- **대상 프로젝트**: `tsl6-webble/` (`main`, HEAD `efaf5b1`, 기존 미커밋 변경 보존)
- **작업 제한 준수**: 추가 OTA 실행·차량 연결·펌웨어 기록/변경·Prepare 승인 조건 변경·UID 검증 변경·APK 프로젝트 수정·Git 커밋/푸시/배포 없음, 원본 진단 ZIP 및 민감정보·개인 절대 경로 비포함

---

## 1. 더미 펌웨어 가설 재평가 (`README.md` vs v2.11 / v2.11.1 실측 대조)

원작자 `README.md`의 **`Recover a module stuck in TSL6-BOOT`** 절(`README.md:130-141`)은 다음 사례를 명시하고 있다.
> 일부 모듈 ID에 대해 제조사 업데이트 서버(`iffrc.com/ffkj/user/ble.php`, `fun=update`)가 `success: true`와 함께 정상 펌웨어 대신 **바이트 `0x31`("1111…")로 채워진 10페이지의 더미 데이터**를 반환한다. 부트로더가 이를 앱 슬롯에 기록하고 점프하면 앱이 크래시하여 모듈이 다시 `TSL6-BOOT`로 복귀하고, 위챗 미니프로그램이 이를 100% 완료 후 "init mode" 반복 루프로 표시한다.

### 1.1 항목별 수치·증상 대조표

| 대조 항목 | 기존 문서 근거 (`README.md` / `miniapp-protocol.md`) | 실제 위챗 OTA 관측 (Run #1 `19:06` & Run #2 `19:18`) | 비교 판정 |
|---|---|---|---|
| **더미 이미지 페이지 수** | **`10 pages`** (`0x31` 채움, `README.md:132`) | 대용량 `1,032 B` 그룹 **`10회`** (`4×244B + 56B`, 두 회차 동일) | **정확히 일치** (단, `0x31` 채움 여부는 페이로드 미관측) |
| **정상 공개 펌웨어 페이지 수** | **`72 pages`** (`public/runtime.bin`, 캐시 `runtime-nokey.bin`) | 대용량 `1,032 B` 그룹 **10회**만 관측 (72페이지 대비 13.9%) | **현저히 짧음 (약 1/7 규모)** |
| **전송량 vs 순수 펌웨어 크기** | 공개 72p 기준: 순수 페이로드 `73,728 B` (`72×1,024 B`) / `.bin` 파일 `73,872 B` (`72×1,026 B`) / `0x57` BLE 와이어 `74,304 B` (`72×1,032 B`) | OTA 구간 BLE 와이어 총 **`10,625 B`** (`3×21 B` + `10×1,032 B` + `11×22 B`). 대용량 10그룹 기준 `0x57` 가정 시 순수 페이로드 `10,240 B` (`10×1,024 B`) | **BLE 와이어 총량과 순수 페이로드 크기를 엄격 구분** |
| **`11회` 반복된 `22B` 쓰기** | **`README.md`·`docs/miniapp-protocol.md`에 해당 22B 단계 기록 없음** (기존 문서는 `0x55` 21B → `0x53` 21B → `0x57` 1,032B×N → `0x45` 21B만 기술) | 10번째 `1,032 B` 그룹 직후 연속 **`11 × 22 B`** 쓰기(각 쓰기 직후 `5×BTA_GATTC_NOTIF_EVT`, 109–184 ms 간격) 후 마지막 `21B` 쓰기 | **기존 문서로 설명되지 않는 미확인 구간** |
| **OTA 종료 후 `TSL6-BOOT` 복귀** | 완료 후 BLE 종료(~200 ms)·점프 실패·`TSL6-BOOT` 복귀 반복 (`README.md:130-133, 159`) | 마지막 `21B` 후 `+268–282 ms`에 `status=19` 종료 → 3.6–5.7초 뒤 재연결 시 **두 회차 모두 `TSL6-BOOT` 유지** | **표면 증상 일치** (단, `status=19`만으로 리셋·크래시 단정 불가) |

### 1.2 ① 더미 펌웨어 가설을 지지하는 근거
1. **대용량 그룹 수의 정확한 일치**: `README.md`에 보고된 제조사 서버 더미 이미지 분량(`10 pages`)과 실제 위챗 OTA 2회 독립 실측의 `1,032 B` 그룹 수(`10회`)가 정확히 일치한다.
2. **정상 런타임 대비 1/7 수준의 극단적 소용량**: 공개 런타임(72페이지, `0x57` 와이어 74,304 B / 순수 페이로드 73,728 B)에 비해 10개 대용량 그룹(와이어 10,320 B / 순수 페이로드 10,240 B)은 정상 런타임 이미지가 될 수 없는 분량이다.
3. **재현성 및 종료 후 `TSL6-BOOT` 잔류 증상 일치**: 두 번의 독립적인 위챗 OTA 모두 64 writes 길이 시퀀스가 100% 동일하게 재현되었으며, 마지막 `21B` 이후 약 268–282 ms 만에 원격 연결 종료(`status=19`)가 발생하고 재연결 시 두 회차 모두 `TSL6-BOOT`로 복귀했다.

### 1.3 ② 해당 가설을 반박하거나 미확정인 근거
1. **실제 페이로드 바이트 미확보 (결정적 미확정)**: ATT 계층 페이로드나 `fun=update` 서버 응답 본문이 확보되지 않았으므로, `10 × 1,032 B` 프레임이 실제로 `0x57` 명령인지, 그리고 내부 바이트가 `0x31`로 채워졌는지 확인하지 못했다.
2. **기존 문서에 없는 `11 × 22 B` 쓰기 및 매 블록 `5×NOTIF`**: `README.md`와 `miniapp-protocol.md`의 부트로더 명령 표(`0x55`, `0x53`, `0x57`, `0x45`)에는 `10 × 1,032 B` 직후 `11 × 22 B`(6B 프레임 가정 시 16B 페이로드)를 11회 반복하는 절차가 문서화되어 있지 않다. 또한 각 `1,032 B` 그룹뿐 아니라 단문 `22 B` 쓰기 직후에도 예외 없이 정확히 `5 × BTA_GATTC_NOTIF_EVT`가 수신된 이유가 규명되지 않았다.
3. **기록 성공 및 재부팅의 미확정**: Android Logcat의 `GATT_SUCCESS (0x00)`는 실제 MCU 플래시 기록 성공이 아니며, `status=19` 역시 원격 종료 요청 사실만 증명할 뿐 "플래시 기록 → 앱 점프 → 크래시 → 부트로더 복귀" 연쇄를 직접 증명하지 못한다.

**종합 판정**: 더미 펌웨어 가설은 기존 원작자 문서와 실측 패턴이 강하게 부합하는 **가장 유력한 설명 가설**이나, 실제 페이로드 바이트와 `11 × 22 B` 구간의 정체가 미관측이므로 **확정 결론으로 채택하지 않는다**.

---

## 2. 기존 v2.11 / v2.11.1 보고서 해석 정정 사항

본 v2.11.2에서 기존 보고서 및 ADR의 표현·경계를 아래 5가지 기준으로 명확히 정정한다(`ADR-014` 반영).

| 정정 항목 | 기존 표현의 위험 / 한계 | v2.11.2 확정 기준 |
|---|---|---|
| **1. 문제 분리** | 위챗 OTA와 WebBLE 결과를 단일 원인으로 혼동할 여지 | **제조사 위챗 OTA 실패(`TSL6-BOOT` 잔류 — 서버 응답/이미지 계층 문제 가능성)**와 **2026-12-28 Chrome WebBLE `0x55` Prepare 무응답(클라이언트·BLE 전송·인증 계층 문제 가능성)**을 **독립적인 두 문제로 분리**한다. |
| **2. `GATT_SUCCESS` 해석** | `GATT_SUCCESS (0x00)`를 플래싱 성공과 혼동할 위험 | `GATT_SUCCESS (0x00)`는 Android GATT 스택 쓰기 완료 상태일 뿐 **MCU 플래시 기록·검증 성공 증거로 사용하지 않는다**. |
| **3. `status=19` 해석** | v2.11 1차 기술에서 "모듈 재부팅"으로 축약 표기 | `status=19`(`HCI_ERR_PEER_USER`, `Remote User Disconnected`)는 원격 기기의 연결 종료 요청 사실만 증명하며 **재부팅의 확정 증거로 사용하지 않는다**. |
| **4. 전송량 vs 펌웨어 크기** | 총 `10,625 B`를 펌웨어 크기로 오독할 위험 | **BLE GATT 와이어 총 전송량**(`10,625 B`, 페이지당 `1,032 B`), **`.bin` 파일 크기**(공개 72p `73,872 B`, 페이지당 `1,026 B`), **순수 펌웨어 페이로드 크기**(공개 72p `73,728 B`, 페이지당 `1,024 B`)를 항상 구분 표기한다. |
| **5. 비루팅 ATT 확보 범위** | `ADR-013` 문구가 모든 비루팅 환경에서 ATT 확보가 불가능한 것처럼 읽힐 여지 | 이번 결과는 **해당 S25 Ultra 기기·OS 빌드에서 수집한 `*#9900#` SysDump 및 `adb bugreport` 수집본에 ATT 기록이 없었다**는 사실에 한정되며, **모든 비루팅 환경에서 확보가 불가능하다는 일반화로 확대하지 않는다**. |

---

## 3. 보류된 v2.10.1 작업 재개 및 검증 결과

### 3.1 WebBLE 연결 상태 판정 오류 수정 결과 (`v2.10.1`)
- 상세 내역은 [tsl6-webble__v2_10_1__ble_connection_report.md](tsl6-webble__v2_10_1__ble_connection_report.md)에 기록했다.
- **원인**: 실제 BLE 통신 로직은 원본(`49bb4ee`)과 동일하며, `me.js`의 `restart()`가 `!S.status`만으로 미연결을 판정(`S.boot` 연결 시에도 `"Connect to the module first."` 출력), `Module reply`의 `S.boot` 미표시, `boot`/`auth` 버스 이벤트 미구독이 원인이었다.
- **수정**:
  - `public/app/ble.js`·`public/app/app.js`: 7종 연결 상태(`DISCONNECTED`, `CONNECTING`, `CONNECTED_WAITING_STATUS`, `CONNECTED_BOOTLOADER`, `CONNECTED_RUNTIME`, `AUTH_REQUIRED`, `CONNECTION_ERROR`), 단계별 진단(`connDiag`), `attach()` 실패 시 반열림 GATT 정리 구현.
  - `public/app/pages/me.js`: `connected=true, boot=true, status=null`에서 미연결 메시지 제거, `Restart module` 비활성화 + 사유 표시(`Unsupported in Bootloader mode`), `Module reply`의 `S.boot`/`S.status` 구분, 11개 항목 `Connection diagnostics` 카드 추가.
  - `test/tsl6-webble__v2_10_1__browser_ble.mjs`: 시나리오 B 확인 버튼 선택자를 `.dlg .btn.primary` → `.dlg .dlg-btn.primary`로 보정 후 실제 Chrome **2/2 PASS**.

### 3.2 Secured 펌웨어 자동 로딩 재확인 및 8080 로컬 서버 재기동
- **로컬 8080 서버 재기동**: 기존 구 프로세스 종료 후 `./scripts/start-local-mac.sh`로 수정본 재기동 완료 (`http://127.0.0.1:8080/#firmware`, `http://127.0.0.1:8080/#me`).
- **실서버 응답 확인**:
  - `GET /runtime-nokey.bin`: **`HTTP 200`**, `application/octet-stream`, `73,872 B`, `72 pages`, SHA-256 `7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af`, `public/` 복사/심볼릭 링크 0건.
  - `GET /app/pages/me.js`, `GET /app/ble.js`: `HTTP 200`, `CONNECTED_BOOTLOADER`·`diag-ble-conn`·`CONN_STATES` 수정본 정상 서빙 확인.
- **실제 Chrome 자동 로딩 테스트**: `test/tsl6-webble__v2_10__browser_autoload.mjs` 데스크톱(`1280×960`)·모바일(`393×852`) 모두 `HTTP 200`, 파일 선택창 `0회`, `fileAcquisition: "loaded"`, `buildIdentification: "known"`, `pages: 72`, `sha256Match: true`, `compatibility: "unverified"`, `external: 0`, `ble: 0` **PASS**.

### 3.3 전체 회귀 테스트 결과 (17/17 스위트 전원 PASS)

실제 macOS Apple Silicon (Node `v26.13.0`, Google Chrome `159.0.8154.113`, 외부 임시 `playwright-core`)에서 오프라인 Node 13종 + 실제 Chrome 브라우저 4종을 모두 실행해 **17/17 전원 통과**했다(외부 네트워크 0건, 실기기 BLE 호출 0건).

| # | 테스트 명령 | 결과 | 핵심 확인 내용 |
|---:|---|---|---|
| 1 | `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check` | **PASS** | 로컬 Secured 캐시 `73,872 B` / `72 pages` / SHA-256 일치 / `compatibility: unverified` |
| 2 | `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs` | **4/4 PASS** | 71p 절단·중복 인덱스·크기 일치≠빌드 식별·명시 `--fetch` 전용 검증 |
| 3 | `node test/tsl6-webble__v2_8__image_paths.mjs` | **3/3 PASS** | 정상 일치 / 71p 절단 거부 / 1비트 변형 거부 |
| 4 | `node test/tsl6-webble__v2_8__regression.mjs` | **4/4 PASS** | 8개 입력·4개 진입점 분리, 취소/역순 상태 초기화, 교차 요청 격리, 비식별 내보내기 |
| 5 | `node test/tsl6-webble__v2_7_1__regression.mjs` | **10/10 PASS** | 404 분리, JSON/HEX 오류 차단, 지연/모호 응답, 재연결 세션 격리 |
| 6 | `node --test test/tsl6-webble__v2_9__prepare.mjs` | **11/11 PASS** | Prepare 경계 조건·세션 오염·20B 청크 분할·재시도 모호성 판정 |
| 7 | `node --test test/tsl6-webble__v2_10__cache.mjs` | **5/5 PASS** | `public/` 무복사, 캐시 부재 404, 정상 200, 손상/심볼릭/디렉터리 422, 수동 선택 유지 |
| 8 | `node --test test/tsl6-webble__v2_10__observe.mjs` | **4/4 PASS** | 2026-12-28 중앙값 2071/2158 ms(차이 87 ms), 중복 내보내기 방지, 민감정보 제거 |
| 9 | `node --test test/tsl6-webble__v2_10_1__ble_state.mjs` | **5/5 PASS** | `connected=true, boot=true, status=null` 미연결 오판 제거·7종 상태·`notify_start` 오류 정리 |
| 10 | `node test/prepare-diagnostics-v26.mjs` | **8/8 PASS** | Prepare 시뮬레이션 8종·오류 코드 6종·진단 항목 10종 |
| 11 | `node test/flash.mjs` | **13/13 PASS** | `uid14`, 55/53/57/45 순서, 20B 폴백, 패스프레이즈 게이트 (배포 `.bin` 3종 skip) |
| 12 | `node test/scrl.mjs` | **35/35 PASS** | BLE 보드 코덱·어댑터·타입 필터·캡처 |
| 13 | `node test/verify-serve.mjs` | **PASS** | 잘못된 경로 400 응답 및 서버 유지 |
| 14 | `node test/tsl6-webble__v2_10_1__browser_ble.mjs` | **2/2 PASS** | **실제 Chrome**: 실 `WebLink` `TSL6-BOOT` 연결·진단 11항목·Restart 비활성화·탭 유지·`notify_start` 실패 + `?mock#me` Runtime 인증·Restart 활성화 |
| 15 | `node test/tsl6-webble__v2_10__browser_autoload.mjs` | **2/2 PASS** | **실제 Chrome** (`1280×960`, `393×852`): `HTTP 200`, 파일 선택창 0회, 72p, SHA-256 일치, `compatibility: unverified` |
| 16 | `node test/tsl6-webble__v2_9__browser.mjs` | **2/2 PASS** | **실제 Chrome** (`1280×960`, `393×852`): 404 안내, 정상/이름변경, 변형본 2종 차단, `external: 0`, `ble: 0` |
| 17 | `node test/h2-ui.mjs` | **50/50 PASS** | **실제 Chrome**: Linux UA 강등(`update-cut-write-steps-down`) + macOS UA(`update-cut-write-mac-fits`) + TSL6 실연결 포함 전원 통과 |

---

## 4. 미해결 문제와 다음 판단에 필요한 근거

1. **미해결 문제 A — 제조사 위챗 OTA의 `10 × 1,032 B` + `11 × 22 B` 후 `TSL6-BOOT` 잔류**
   - **다음 판단에 필요한 근거**: 실제 `iffrc.com/ffkj/user/ble.php` (`fun=update`) 응답 본문 또는 ATT 계층 패킷 캡처(외장 BLE 스니퍼 또는 ATT 스누프 추출이 확인된 별도 진단 환경). 이를 통해 ① 10개 `1,032 B` 그룹의 `0x31` 필러 채움 여부, ② `11 × 22 B` 쓰기의 명령 코드·목적, ③ 각 블록 직후 `5×NOTIF`의 페이로드를 직접 확인해야 한다.
2. **미해결 문제 B — 2026-12-28 Chrome WebBLE의 `0x55` Prepare 무응답 (알림 증가 0건)**
   - **다음 판단에 필요한 근거**: 위챗이 53–57 ms 만에 응답을 받은 첫 `21B` 프레임의 ATT 쓰기 방식(`ATT_WRITE_REQ 0x12` vs `ATT_WRITE_CMD 0x52`)과 14바이트 `UID14` 바이트 배열, 그리고 수정된 로컬 웹앱(`http://127.0.0.1:8080/#me`)에서 실기기 `TSL6-BOOT` 연결 시 Device 진단 카드(11개 항목)와 비식별 로그 확인 결과.
3. **안전 원칙 유지**: 위 독립 근거가 확보되기 전까지 `tsl6-webble/`의 실제 OTA 프로토콜, Prepare 승인 조건, UID 검증식, Secured 펌웨어 바이너리는 변경하지 않는다.

