# TSL6 모듈 `TSL6-BOOT` 부트루프 복구 최종 정리 및 시행착오 보고서

- **작성 시각**: 2026-12-30 20:15 KST (`WB-212-01`)
- **대상 프로젝트**: `tsl6-webble/` (`main`, HEAD `efaf5b1` 기반 로컬 수정본)
- **최종 결과**: **실기기 완전 복구 성공** — `TSL6-BOOT` 부트루프 상태였던 모듈(Bootloader `V1.0.00`)에 Secured 빌드(`runtime-nokey.bin`, 72페이지, 백도어 제거본)를 Chrome WebBLE로 72/72 플래싱 완료 → 자동 런타임 점프(`TSL6`) → BLE 비밀번호(`1234`) 인증 및 정상 연결 확인
- **비식별 원칙**: 모듈 ID, MAC 주소, VIN, 기기 시리얼, 비밀번호(기본값 언급 외), 토큰, 원시 패킷 전체, 개인 절대 경로는 본 문서에서 제외함

---

## 1. 한눈에 보는 전체 원인 및 해결 요약

이번 장애는 하나의 문제가 아니라 **서로 독립된 2가지 문제가 겹쳐** 발생했다.

| 구분 | 문제 | 최종 확정 원인 | 해결 방법 |
|---|---|---|---|
| **문제 A (부트루프 원인)** | 위챗 `TSL模块` 미니프로그램으로 OTA 완료 후에도 모듈이 `TSL6-BOOT`로 계속 복귀 | 제조사 업데이트 서버가 정상 72페이지 런타임(`74,304 B` 와이어) 대신 **10개 `1,032 B` 그룹 + 11개 `22 B` 쓰기(총 `10,625 B`)**만 내려보내는 현상 2회 재현 (`README.md`의 10페이지 `0x31` 더미 반환 사례와 페이지 수·증상 일치; 단, ATT 페이로드 미관측으로 `0x31` 여부는 유력 가설 유지) | 위챗 OTA 사용 중단 및 검증된 공개 **Secured 빌드(`runtime-nokey.bin`, 72p)**로 직접 복구 |
| **문제 B (WebBLE 복구 차단 원인)** | Chrome WebBLE에서 `0x55` (Prepare) 송신 시 모듈이 응답 없이 타임아웃(`PREPARE_TIMEOUT`, `notifyDelta = 0`) | **Bootloader 버전별 `UID14` 형식 차이 실측 확정**: 원작자 코드는 Bootloader `V1.2.00`용 치환식(`id[4:12] + id[0:6]`)을 사용했으나, 대상 모듈(**Bootloader `V1.0.00`**, `boot[1] = 0x10`)은 치환된 `UID14`를 **무응답으로 무시**하고 `A0` 응답의 **원본 `bytes[4..17]` 14바이트**를 그대로 요구함 | `public/app/pages/firmware.js`의 `resolveBootUid()`에서 `boot[1] === 0x10` 감지 시 `raw bytes[4..17]`을 `UID14`로 사용하도록 수정 (`V1.2.00` 기존 식 유지) |

---

## 2. 시행착오 전체 타임라인 (2026-12-28 ~ 2026-12-30)

### 1단계 · 초기 증상 발생 및 Chrome WebBLE Prepare 무응답 (12/28)
- **상황**: 위챗 미니프로그램에서 `V4.1.60` → `V4.1.50` 다운그레이드 시도 이후 모듈이 `TSL6-BOOT`에 고정됨. Chrome WebBLE로 복구를 시도했으나 `0xA0` 상태 조회(4회)는 정상 응답하는 반면 `0x55` Prepare(6회, 2071 ms / 2158 ms)는 **알림 증가 0건**으로 전부 실패.
- **시행착오/교훈**: 당시에는 `rawNotifyDelta`, 청크 분할, 지연 응답, `UID14` 불일치 중 어느 원인인지 구분할 진단 정보가 부족했음 → 이후 v2.6~v2.9에 걸쳐 정밀 진단 계측과 Prepare 안전 검증을 구축하는 계기가 됨.

### 2단계 · 위챗 OTA 패킷/펌웨어 확보 시도 실패 — 제조사 서버 네트워크 오류 (12/29, v2.5.1~v2.5.2)
- **시도**: Galaxy S25 Ultra에 USB 디버깅 + ADB Logcat + Bluetooth HCI 스누프 로그를 구성하고 위챗 미니프로그램 OTA 관찰 시도.
- **막힌 지점**:
  1. 위챗 미니프로그램 내 별도 다운로드/파일 내보내기 메뉴 부재 확인.
  2. 당일 제조사 서버 측에서 `네트워크 오류 5, 6` / `fallout` / 타임아웃이 반복 발생해 펌웨어 다운로드 단계 자체가 실패(BLE는 `MTU 247`·`FFF1` 알림·`6B` 초기 조회까지만 관측되고 OTA 전송 0건).
  3. USB 디버깅 해제 후에도 동일 오류가 발생해 서버/네트워크 측 장애임을 확인하고 기록 보존.

### 3단계 · 로컬 웹앱 복구 환경 구축 및 HTTP 404·UI 버그 정비 (12/30 오전~오후, v2.7.1~v2.10.1)
- **v2.7.1 ~ v2.9**: Prepare 경계 조건(지연 응답, 세션 오염, 교차 요청, 20B 청크 분할, 모호 응답 차단) 및 펌웨어 무결성 검증(구조·완전성·전체 SHA-256·호환성 분리) 구현.
- **v2.8**: 공개 Secured 빌드(`runtime-nokey.bin`, `73,872 B`, `72 pages`, SHA-256 `7008bd0d...93af`)를 `public/` 외부 사용자 캐시에 검증 보관(`verify_secured.mjs`).
- **v2.10 (HTTP 404 해결)**:
  - **시행착오**: 로컬 정적 서버가 `public/` 밖의 Secured 캐시를 읽지 못해 Firmware 탭에서 `Load` 클릭 시 `HTTP 404` 발생, `test/h2-ui.mjs`는 macOS UA(`platformChunk=180`) 차이로 `48/49` 실패.
  - **해결**: `scripts/dev-server.mjs`에 루프백 전용 검증 서빙(`GET /runtime-nokey.bin` → 정상 `200`, 부재 `404`, 손상/심볼릭/디렉터리 `422`, `public/` 무복사) 구현, `h2-ui.mjs` Linux/macOS UA 분리로 **50/50 PASS**.
- **v2.10.1 (Bootloader 연결 UI 오판 수정)**:
  - **시행착오**: `TSL6-BOOT` 연결 상태에서 `Device > Restart module` 클릭 시 실제 연결됨에도 `"Connect to the module first."` 출력.
  - **해결**: 원본(`49bb4ee`) 대조 결과 통신 회귀가 아닌 `me.js`의 `!S.status` 판정 오류임을 확인 → 7종 연결 상태 모델(`CONN_STATES`), 11항목 `Connection diagnostics` 카드, Bootloader 시 `Restart module` 비활성화 및 사유 표시 구현.

### 4단계 · 위챗 OTA 재동작 실측 및 삼성 SysDump / `adb bugreport` 한계 확인 (12/30 19:05~19:42, v2.11~v2.11.2)
- **실측 확보**: 12/30 저녁 위챗 OTA가 다시 동작하며 플래싱까지 진행됨. S25 Ultra USB 연결 후 Logcat 비초기화 보존(`-c` 금지)으로 **독립 OTA 2회(Run #1 `19:05:55`–`19:06:25`, Run #2 `19:18:22`–`19:18:34`)**를 밀리초 단위로 확보.
- **결정적 관측 (2회 100% 동일)**:
  - `MTU=247` → `FFF1`(`handle=0x5`) 알림 활성화 → `6B` 상태 조회 → **`21B` (53–57 ms 만에 `1×NOTIF`)** → `+60 ms` **`21B` (88–113 ms 만에 `1×NOTIF`)** → **`10 × 1,032 B`** (`4×244B + 56B`, 각 `5×NOTIF`) → **`11 × 22 B`** (각 `5×NOTIF`) → **`21B` (78–80 ms 만에 `1×NOTIF`)** → 총 **64 writes / 10,625 wire bytes / 3.70–3.72초**, 전원 `GATT_SUCCESS (0x00)` → `+268–282 ms` `status=19` 종료 → 재연결 시 두 회차 모두 **`TSL6-BOOT` 복귀**.
- **시행착오 (펌웨어 원본·ATT 패킷 추출 한계)**:
  - Android 공유 저장소(`/sdcard/Download`, `/sdcard/Documents`, 위챗 사용자 폴더)에 펌웨어 파일 0건(`wxacache` 7개 파일은 PNG/JPEG 이미지).
  - Logcat/`dumpstate.txt`에 위챗 HTTP URL 0건(`libwechatxlog`/`mm_cronet`).
  - macOS OpenMTP 점유 충돌을 종료·재연결로 해소한 뒤 삼성 `*#9900#` SysDump ZIP 2종(`dumpState_*.zip`, `logFolder_*.zip`)과 공식 `adb bugreport`(`bugreport_20261230.zip`, CRC OK) 모두 전수 검사했으나, `persist.bluetooth.btsnooplogmode=full` 활성에도 `btsnoop_hci.*` 미포함 및 `BTSNOOP_LOG_SUMMARY`/`PickENH`/`QCENH` 모두 **ACL/ATT = 0건** 확인.
- **중요한 재평가 (v2.11.2)**:
  - 원작자 `README.md`의 **10페이지 `0x31` 더미 반환 사례**와 실측 `10 × 1,032 B` + `TSL6-BOOT` 복귀가 강하게 부합함을 확인(단, 페이로드 미관측 및 문서에 없는 `11 × 22 B` 구간으로 인해 확정 결론은 유보).
  - **제조사 OTA 실패와 Chrome WebBLE Prepare 무응답을 별개 문제로 분리**함으로써 Chrome WebBLE 쪽 직접 진단으로 전환할 수 있었음.

### 5단계 · 결정적 원인 규명 및 실기기 복구 성공 (12/30 19:55~20:10)

외장 BLE 스니퍼 없이도, 앞서 구축해 둔 v2.7.1~v2.10.1 정밀 진단 로그와 가설 소거법으로 **단 3번의 비파괴 실험 만에** 근본 원인을 100% 특정했다.

1. **실험 1 — 최신 Chrome 진단 JSON 분석 (`19:58`)**
   - `0xA0` (`6B`, `[6]`)는 **5 ms 만에 24B 알림 1건**(`18B` Bootloader `V1.0.00` 상태)으로 정상 응답 → 링크 MTU가 이미 27B 이상임을 증명.
   - 반면 `0x55` (`21B`)는 브라우저 저장값 `configuredChunk = 20` 때문에 **`chunkLengths: [20, 1]`** 두 조각(97–116 ms)으로 분할 송신되고 있었음.
2. **실험 2 — `Bytes per BLE write = 180` 변경 후 단일 패킷 검증 (`20:01`)**
   - 코드 수정 0줄로 `Bytes per BLE write`를 `180`으로 변경해 `chunkLengths: [21]` **단일 패킷(37–57 ms, `writeOk: true`)** 송신 확인.
   - 결과: 여전히 `rawNotifyDelta = 0` (`PREPARE_TIMEOUT`) → **청크 분할 원인 100% 소거!**
   - 남은 변수는 물리적으로 **딱 2가지**(`UID14` 바이트 순서 vs GATT `withResponse`/`withoutResponse`)로 압축됨.
3. **실험 3 — 비파괴 `0x55` 전용 프로브(`Probe 0x55 (no flash)`) 실측 (`20:05`)**
   - `0x53`/`0x57`/`0x45`를 절대 보내지 않고 `0x55` 1회 응답만 확인하는 진단 버튼을 추가해 3가지 조합을 테스트한 결과:

   | 조합 | UID14 형식 | GATT 쓰기 방식 | 실측 결과 |
   |---|---|---|---|
   | 기존 기본값 | 치환식 (`id[4:12]+id[0:6]`) | `withResponse` | 무응답 (`notifyDelta = 0`) |
   | **조합 1** | **원본 `bytes[4..17]`** | **`withResponse`** | **`REPLY 0x55 payload=00` (`96 ms`, `notifyDelta = 1`) — 승인!** |
   | 조합 2 | 치환식 (`id[4:12]+id[0:6]`) | `withoutResponse` | 무응답 (`1503 ms`, `notifyDelta = 0`) |
   | **조합 3** | **원본 `bytes[4..17]`** | **`withoutResponse`** | **`REPLY 0x55 payload=00` (`87 ms`, `notifyDelta = 1`) — 승인!** |

   - **근본 원인 100% 확정**:
     - GATT 쓰기 방식(`withResponse` vs `withoutResponse`)은 무관했다.
     - **Bootloader `V1.0.00`(`boot[1] = 0x10`)은 `V1.2.00`용 치환 `UID14`를 오류 응답 없이 무응답으로 무시하고, `A0` 상태 응답의 원본 `bytes[4..17]` 14바이트를 그대로 요구한다.**

4. **최종 수정 및 실기기 복구 (`20:06~20:10`)**
   - `public/app/pages/firmware.js`에 `resolveBootUid(link)` 추가: `boot.length >= 18 && boot[1] === 0x10`인 경우 `boot.slice(4, 18)`(원본 `bytes[4..17]`)을 자동 선택하고, `V1.2.00` 등은 기존 `uid14()` 치환식을 그대로 유지.
   - 관련 회귀 테스트 7종(`flash`, `v2_7_1`, `v2_8`, `v2_9__prepare`, `v2_10__cache`, `v2_10_1__ble_state`, 실제 Chrome `v2_10_1__browser_ble`) 전원 통과 확인.
   - 실차에서 Chrome(`http://127.0.0.1:8080/#firmware`)으로 **`runtime-nokey.bin` (Secured build, 72 pages)** 플래싱 실행 → `0x55` 승인 → `0x53` 시작 → **72/72 페이지 기록 완료** → `0x45` 완료 후 센터콘솔 물리 분리 없이 자동 런타임 점프 → 브라우저 새로고침 후 재연결 시 BLE 비밀번호 입력창(`A8 FF`) 표시 → `1234` 입력으로 **런타임 정상 연결 완료!**

---

## 3. 남은 유의사항 및 후속 권고

1. **위챗 미니프로그램 OTA 재실행 금지**: 제조사 서버가 동일 모듈 ID에 다시 10페이지 더미를 내려보내 `TSL6-BOOT`로 복귀시킬 위험이 있으므로, 설정·제어는 로컬/웹 `tsl6-webble` 앱을 사용한다.
2. **설정 백업 및 비밀번호 관리**: 복구된 Secured 빌드(`runtime-nokey.bin`)는 제조사 고정 백도어 키가 제거되어 있다. `Device > Backup and restore`로 현재 설정 JSON 백업을 보관하고, 필요 시 BLE 비밀번호를 `1234`에서 변경한다.
3. **개발자 옵션 정리**: 스마트폰 개발자 옵션의 `Bluetooth HCI 스누프 로그`를 비활성화하고, `/sdcard/log/`에 남은 SysDump 임시 파일(약 226 MB)을 필요 시 삭제한다.
4. **코드 정리(선택)**: `public/app/pages/firmware.js`의 임시 `Probe 0x55 (no flash)` 진단 버튼은 유지해도 무방하나(`0x53`/`0x57`/`0x45` 미실행), 추후 정리하거나 `Bootloader V1.0.00` 자동 테스트 케이스를 `test/`에 추가해 장기 회귀 방지할 수 있다.
5. **미규명 학술 항목(실사용 영향 없음)**: 위챗 OTA 실측에서 `10 × 1,032 B` 뒤에 나타난 `11 × 22 B` 쓰기 및 매 블록 `5×NOTIF`의 정확한 페이로드는 ATT 미확보로 미확인 상태이나, 실기기 복구가 완료되었으므로 추가 조사는 필수가 아니다.
