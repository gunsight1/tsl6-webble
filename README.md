# TSL6 웹 앱 (`tsl6-webble`)

TSL6(Feifan Commander 6세대) 오토파일럿 모듈용 Web Bluetooth 웹 애플리케이션입니다. 제조사 위챗 미니프로그램을 대체하며, BLE 보드 펌웨어 릴리스 조회(GitHub)를 제외하면 외부 네트워크 호출을 수행하지 않고 모듈 제어·설정·펌웨어 복구/플래싱을 처리합니다.

**원작자 라이브 앱:** https://tsl6-app.surge.sh/
(구 복구 주소 https://tsl6-recovery.surge.sh/ 는 `/#firmware` 페이지로 리다이렉트되며, `#flash`·`flash.html` 경로도 동일하게 연결됩니다.)

> 사용에 따른 모든 책임은 사용자 본인에게 있습니다. 본 프로젝트는 모듈 제조사, 판매처, Tesla와 무관합니다. **반드시 차량이 주차(P)된 상태에서만 작업하세요.**

---

## 주요 업데이트 내역 (로컬 포크 · v2.6 ~ v2.12 실기기 복구 완료)

원작자 저장소(`n0k0m3/tsl6-webble`, `49bb4ee`)를 기반으로, 실제 `TSL6-BOOT` 부트루프 모듈(Bootloader `V1.0.00`) 복구 과정에서 확인된 호환성·안정성·진단 기능을 추가·검증했습니다. 전체 시행착오와 실측 근거는 [최종 복구 회고 보고서](report/tsl6-webble__final_recovery_postmortem_20261230.md)에서 확인할 수 있습니다.

- **Bootloader `V1.0.00` `UID14` 실기기 호환 지원 (`public/app/pages/firmware.js`)**:
  - 기존 코드는 Bootloader `V1.2.00` 기준 치환식(`id[4:12] + id[0:6]`)만 사용했으나, **Bootloader `V1.0.00`(`boot[1] === 0x10`) 실기기에서는 치환된 `UID14`가 무응답으로 무시되고 `A0` 상태 응답의 원본 `bytes[4..17]` 14바이트가 필요함**을 비파괴 `0x55` 프로브 실측(`87–96 ms`, `payload=00`)으로 확정했습니다.
  - `resolveBootUid()`에서 `V1.0.00` 감지 시 원본 `bytes[4..17]`을 자동 사용하고, `V1.2.00`은 기존 치환식을 그대로 유지합니다.
  - 실제 차량 내 `TSL6-BOOT` 모듈에 **Secured 빌드(`runtime-nokey.bin`)** 및 **Prompt build v1(`runtime-prompt-v1.bin`)** 72페이지 플래싱 → 자동 런타임 전환(`TSL6`) → BLE 비밀번호(`1234`) 정상 인증까지 실기기 복구 검증을 완료했습니다.
- **macOS 로컬 서버 및 검증 캐시 자동 로딩 (`scripts/dev-server.mjs`, `scripts/start-local-mac.sh`)**:
  - `public/` 디렉터리에 배포 바이너리를 복사·커밋하지 않으면서, 루프백(`127.0.0.1`) 전용으로 사용자 로컬 캐시(`~/.local/share/tsl6-webble/`)에서 `GET /runtime-nokey.bin`(Secured) 및 `GET /runtime-prompt-v1.bin`(Prompt v1)을 크기·페이지 인덱스·전체 SHA-256 검증 후 `HTTP 200`으로 자동 서빙합니다(부재 시 `404`, 손상·심볼릭 링크·디렉터리·해시 불일치 시 본문 미전송 `422`).
- **7종 BLE 연결 상태 모델 및 Device 연결 진단 (`public/app/ble.js`, `app.js`, `pages/me.js`)**:
  - `TSL6-BOOT` 연결 상태(`connected=true, boot=true, status=null`)에서 `Restart module` 클릭 시 `"Connect to the module first."`가 잘못 출력되던 UI 판정 오류를 수정했습니다.
  - 7종 연결 상태(`DISCONNECTED`, `CONNECTING`, `CONNECTED_WAITING_STATUS`, `CONNECTED_BOOTLOADER`, `CONNECTED_RUNTIME`, `AUTH_REQUIRED`, `CONNECTION_ERROR`), 11항목 `Connection diagnostics` 카드, Bootloader 모드 `Restart module` 비활성화 및 사유 안내, `Module reply` Bootloader/Runtime 구분 표시, `attach()` 실패 시 반열림 GATT 자동 정리를 추가했습니다.
- **Prepare(`0x55`) 정밀 진단·안전 게이트 및 오프라인 로그 분석기 (`tsl6-flash.js`, `ble.js`, `scripts/tsl6-webble__v2_10__observe.mjs`)**:
  - 지연 응답, 교차 요청 오염, 20B 청크 분할 경계, 재시도 모호 응답을 구분 차단하고, 이미지 검증을 파일 획득·구조·완전성·전체 SHA-256 빌드 식별·기기 호환성(`unverified`) 5단계로 분리했습니다.
  - 플래싱(`0x53`/`0x57`/`0x45`)을 실행하지 않고 `0x55` 응답 여부만 확인하는 **`Probe 0x55 (no flash)`** 비파괴 진단 버튼을 추가했습니다.
  - 외부 공유용 진단 내보내기에서 기기 ID·MAC·VIN·비밀번호·원시 패킷·개인 절대 경로를 제외합니다.

---

## 앱 기능 구성

제조사 미니프로그램의 기능을 깔끔한 UI로 재구성했습니다. 영문 UI를 기본으로 하며 중문(`中`) 전환을 지원합니다.

| 탭 / 페이지 | 기능 |
|---|---|
| **Car** | 차량 모델, CAN 연결 상태, 실시간 스위치(AP 보조, AP 복구, 배터리 예열, 충전구, 경적/라이트 점멸, 스포츠 모드, 시트 마사지), 시트 이동·메모리, 도어·프렁크·트렁크·잠금, 가상 스크롤 휠 |
| Car > **Gauges** | `B0` 스트림 기반 전체 화면 계기판 및 제조사 게이지 메뉴 |
| Car > **Battery** | 배터리 팩, 셀 전압, DC-DC 상태 (`D0`) |
| **Settings** | 제조사 앱 전체 설정 항목 및 검색. 항목 변경 시 `A3` 프레임 1회 전송 후 모듈 응답 검증 |
| Settings > **Shortcuts** | 트리거 → 동작 단축키 테이블 (`AB`) |
| Settings > **BLE buttons** | BLE 물리 버튼 페어링 및 클릭/더블클릭 동작 지정 (`BA`) |
| Settings > **Ambient light** | 구역별 앰비언트 라이트 규칙 및 전체 효과 (`B9`) |
| **Device** | 브라우저 BLE 기기 선택·연결, 11항목 연결 진단, BLE 비밀번호, 쓰기 청크 크기, 펌웨어 업데이트, 비밀번호 변경, 재시작(Runtime 전용), 설정 초기화, 브라우저 캐시 삭제, 환경 설정, 모듈 ID/MAC/VIN/버전 확인 |
| Device > **Backup and restore** | 설정·단축키·BLE 버튼을 로컬 JSON 파일로 백업/복원(제조사 클라우드 백업 대체; 펌웨어 바이너리 백업은 BLE 프로토콜상 미지원) |
| Device | 로그 및 캡처, BLE 호스트 페어링, CAN 디버그, Tesla 서비스 모드 |
| Device > **Update firmware** (`#firmware`, `#flash`) | 연결 중인 모듈을 부트 모드로 전환해 1단계 플래싱하거나, 이미 `TSL6-BOOT` 상태인 모듈을 복구. Bootloader `V1.0.00`(원본 `bytes[4..17]`) 및 `V1.2.00`(치환 `uid14`) 모두 지원 |

### 앱 내 안전 규칙
- 제조사 서버 전용 제어 명령 `AD`, `AE`, `AF`는 절대 전송하지 않습니다.
- 전/후방 모터 끄기, ESP 끄기, Tesla 서비스 모드, 원시 CAN 전송은 **Device > Allow driving-system controls**를 켜기 전까지 차단됩니다.
- 도어, 프렁크, 트렁크, 잠금, 시트 메모리, 초기화, 재시작, 비밀번호 변경은 실행 전 확인창을 표시합니다.
- 시트·스크롤 버튼은 손을 떼거나 페이지 포커스가 벗어나면 즉시 해제 프레임을 전송합니다.
- 세션 내 `A0`, `A8`, `A3` 이외의 명령을 처음 사용할 때 경고를 표시합니다.
- 실험실 설정과 서비스 모드는 서버 인증 코드 대신 로컬 확인으로 진입합니다.

2026-11-14 실차 테스트(iPhone BLE Link / Bluefy) 기준 연결, 비밀번호, 상태 스위치, CAN 상태, 설정, 단축키, BLE 버튼, 앰비언트 라이트, 백업/복원, 배터리, 게이지, BLE 호스트가 정상 동작했습니다. **June 2026 공개 런타임(`V1.0.00` 기반)에서는 시트 이동 기능이 동작하지 않습니다.**

기능 이름과 도움말 텍스트는 2026-11-13 제조사 서버 데이터(`public/data/`) 사본과 영문 번역입니다. 상세 프로토콜은 [docs/miniapp-protocol.md](docs/miniapp-protocol.md)를 참고하세요.

---

## 지원 브라우저 및 로컬 실행

### 지원 브라우저
- **macOS / Windows / Android**: Chrome 또는 Edge (Web Bluetooth 지원).
- **iPhone**: App Store의 **Bluefy – Web BLE Browser** (Safari·Firefox는 Web Bluetooth 미지원).

### 시작 전 확인
1. 차량이 깨어 있는 상태(공조 또는 캠프 모드 등)를 유지하세요.
2. 제조사 위챗 미니프로그램이 실행된 휴대폰의 블루투스를 끄세요. 모듈은 동시에 하나의 BLE 연결만 허용합니다.

### macOS 로컬 서버 실행 (Apple Silicon / Intel)
```sh
./scripts/start-local-mac.sh
```
- `http://127.0.0.1:8080/#firmware` 및 `http://127.0.0.1:8080/#me`로 접속합니다(`127.0.0.1` 루프백 전용 바인딩).
- 로컬 캐시에 Secured 빌드(`runtime-nokey.bin`)를 준비하려면:
  ```sh
  node scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch
  node scripts/tsl6-webble__v2_8__verify_secured.mjs --check
  ```

---

## 연결 및 설정 변경

1. **Device** 탭에서 **Connect**를 누르고 `TSL6`를 선택합니다.
2. BLE 비밀번호(기본값 `1234`)를 입력합니다. 브라우저에 저장되어 다음 연결 시 자동 전송됩니다. 인증 전에는 설정값이 비어 있는 상태로 수신됩니다.
3. **Settings** 탭에서 원하는 항목을 변경하면 즉시 `A3` 프레임을 전송하고 모듈 응답 확인 후 **Saved**를 표시합니다.

모듈 없이 UI만 테스트하려면 `?mock` 또는 `?mock&boot` 쿼리를 붙여 접속하세요(상단에 빨간색 **MOCK MODULE** 배지 표시).

---

## BLE 보드 (`scrl-ble-board`, H2)

본 앱은 `scrl-ble-board` 펌웨어가 올라간 ESP32 BLE 보드(M5Stack NanoH2 + Unit Mini CAN, ATOM Lite/Matrix, ESP32 DevKit, T-CAN485, T-Display, T-2CAN, T-2CAN FD, Waveshare S3-CAN 등)도 지원합니다. 블루투스 목록에서 `SCRL-xxxx`를 선택하면 보드 전용 탭(Mode, Warnings, Live state, Pairing, OTA update)과 펌웨어 0.6.0 이상에서의 TSL6 호환 기능을 사용할 수 있습니다.

모듈 없이 보드 UI를 테스트하려면 `?mock=h2` 쿼리(`&pair`, `&nopair`, `&lock`, `&pending`, `&cut=N`, `&lo`, `&board=ID`, `&can=mcp2515` 등)를 사용합니다.

---

## 펌웨어 이미지 (플래셔 1단계)

| 이미지 | 로딩 방법 | 설명 |
|---|---|---|
| **Secured build (권장)** | **Load** (`runtime-nokey.bin`) | June 2026 런타임에서 **제조사 고정 백도어 비밀번호를 제거**한 빌드 |
| **Prompt build v1 (실차 검증)** | **Load** (`runtime-prompt-v1.bin`) | Secured 빌드에 **핸즈온 경고 감지 시 스크롤 휠 1회 조작**(`On hands-on prompt`) 옵션 추가 (2026-11-14 실차 검증) |
| **Prompt build v2 (테스트)** | **Load** (`runtime-prompt.bin`) | Prompt v1 + 핸즈온 경고가 경고음 단계로 올라갈 때마다 추가 스크롤(최대 3회) |
| Original June 2026 덤프 | 패스프레이즈 입력 후 **Load** | 원본 런타임(**백도어 포함** — 모든 모듈을 여는 제조사 고정 키 존재) |
| 기타 이미지 파일 | **Choose file** | 아래 무결성 검증을 통과하는 `.bin` 또는 JSON 이미지 |

모든 이미지는 플래싱 전 다음 항목을 검사합니다:
- 페이지 인덱스 연속성(`0..N-1`) 및 중복·누락 차단
- 더미(필러) 이미지 차단(단일 바이트 값이 50% 초과 시 거부 — 제조사 서버의 `0x31` 10페이지 더미 차단)
- 첫 명령어가 RISC-V 점프(`0x6F`)인지 확인
- 전체 SHA-256 기준 알려진 빌드(`known`) 여부 확인

---

## `TSL6-BOOT` 부트루프 복구 방법

OTA 실패 후 모듈이 `TSL6-BOOT`로 광고되는 경우가 있습니다. 대표적인 원인 중 하나로, 제조사 업데이트 서버(`iffrc.com/ffkj/user/ble.php`, `fun=update`)가 특정 모듈 ID에 대해 `success: true`와 함께 정상 72페이지 펌웨어 대신 **`0x31`("1111…")로 채워진 10페이지 더미 데이터**를 반환해 부트루프를 일으키는 사례가 보고되어 있습니다.

### 복구 절차 (Bootloader `V1.0.00` 및 `V1.2.00` 공통)
1. 로컬 서버(`http://127.0.0.1:8080/#firmware`) 또는 https://tsl6-app.surge.sh/#flash 에 Chrome으로 접속합니다.
2. **Connect**를 눌러 `TSL6-BOOT`에 연결합니다(Device 탭의 **Bytes per BLE write**가 macOS 기준 `180`, Android/Linux 기준 `240`인지 확인).
3. **Secured build** 또는 **Prompt build v1**을 선택해 **Load**를 누르고 `72 pages`·`known` 상태를 확인합니다.
4. `Module already in boot mode` 아래의 **UID14**가 자동 채워졌는지 확인합니다(Bootloader `V1.0.00`은 `raw bytes[4..17]` 자동 적용).
5. 안전 확인 체크박스를 선택하고 **Flash runtime**을 클릭합니다.
6. `page 72/72` 및 `0x45 finish: OK` 완료 후 5~10초 기다리면 모듈이 자동으로 런타임(`TSL6`)으로 점프합니다(필요 시 10초 전원 분리 후 재인가). 재연결 시 BLE 비밀번호(기본 `1234`) 입력창이 뜨면 정상 복구 완료입니다.

> **주의: 복구 후 제조사 위챗 미니프로그램에서 OTA 업데이트를 다시 실행하지 마세요.** 서버가 동일 모듈 ID에 더미 이미지를 다시 내려보내 `TSL6-BOOT`로 돌아갈 수 있습니다. 또한 `Prompt build v1/v2` 사용 중 위챗 앱에서 설정을 저장하면 스크롤 간격이 다시 2~3초 타이머로 덮어씌워집니다.

---

## 부트로더 업데이트 명령어

| 명령어 | 페이로드 | 부트로더 동작 |
|---|---|---|
| `0x55` Prepare | `01` + `UID14` | `UID14` 검증 (`payload=00` 승인; 불일치 시 `V1.0.00`은 무응답 무시) |
| `0x53` Start | `01` + `UID14` | 대상 `01`(런타임)만 허용, 부트 플래그를 업데이트 모드로 전환 |
| `0x57` Page | 1,026바이트 페이지 1개 | `0x08008000 + index × 0x400`에 1 KiB 소거·기록·읽기 검증 |
| `0x45` Finish | `01` + `UID14` | 약 200 ms 뒤 BLE 종료, 약 400 ms 뒤 런타임으로 점프 |

프레임 형식: `55 7F TYPE LEN_H LEN_L PAYLOAD CHK` (`CHK = (TYPE + LEN_H + LEN_L + sum(PAYLOAD)) & 0xFF`)

- **Bootloader `V1.0.00`** (`boot[1] === 0x10`, 2026-12-30 실기기 검증): `UID14 = boot_status[4..17]` (치환 없음)
- **Bootloader `V1.2.00`** (`boot[1] === 0x12`, 2026-11-12 실기기 검증): `UID14 = module_id[4:12] + module_id[0:6]`
- **Runtime 명령**: `status[4..17]` 원본 그대로 사용

부트로더 쓰기 핸들러는 앱 슬롯(`0x08008000`–`0x0801FF00`)만 허용하므로 부트로더 자체를 덮어쓰지 않으며, 설정·BLE 페어링·활성화 코드 영역(`0x08077800`–`0x08077FFF`)도 보존됩니다.

---

## 펌웨어 이미지 출처 및 SHA-256

- `public/runtime.bin`: [LQCross/TSL6-Firmware](https://github.com/LQCross/TSL6-Firmware)의 June 2026 덤프 (`72 pages × 1,026 B = 73,872 B`, 순수 페이로드 `73,728 B`, SHA-256 `b1b2a3aa5e71d88336719bccb5da822faffc05acf50b5b482e570f1981dabbd5`)
- **Secured build** (`runtime-nokey.bin`, 저장소 비포함·로컬 캐시 서빙): SHA-256 `7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af`
- **Prompt build v1** (`runtime-prompt-v1.bin`, 저장소 비포함·로컬 캐시 서빙): SHA-256 `8d22e7b1d7b8dfa4fc7d82abcd4eca175633786bbf584af9a5bf703a97b55373`
- **Prompt build v2** (`runtime-prompt.bin`, 저장소 비포함): SHA-256 `8f69a6e4387e2b356a095d47839f93ca61c5811ac8a551d18c4f6517aa9f7aeb`

---

## Python CLI 플래셔

`tools/tsl6_ble_flash.py`는 노트북에서 `bleak`(`pip install bleak`)을 이용해 부트 모드 플래싱을 수행합니다(실기기 미검증).

```sh
python3 tools/tsl6_ble_flash.py scan
python3 tools/tsl6_ble_flash.py check public/runtime.bin
python3 tools/tsl6_ble_flash.py status <ADDRESS>
python3 tools/tsl6_ble_flash.py flash <ADDRESS> public/runtime.bin --id <24-HEX-MODULE-ID> --yes
```

---

## 테스트 및 오프라인 분석 도구

### 오프라인 Node 회귀 테스트
```sh
node test/flash.mjs
node test/scrl.mjs
node test/verify-serve.mjs
node test/prepare-diagnostics-v26.mjs
node test/tsl6-webble__v2_7_1__regression.mjs
node test/tsl6-webble__v2_8__regression.mjs
node test/tsl6-webble__v2_8__image_paths.mjs
node --test test/tsl6-webble__v2_8__verify_secured.test.mjs
node --test test/tsl6-webble__v2_9__prepare.mjs
node --test test/tsl6-webble__v2_10__cache.mjs
node --test test/tsl6-webble__v2_10__observe.mjs
node --test test/tsl6-webble__v2_10_1__ble_state.mjs
node --test test/tsl6-webble__v2_12__boot_v10_uid.mjs
```

### 실제 헤드리스 Chrome 브라우저 테스트 (Playwright)
```sh
PLAYWRIGHT_CORE=<path>/playwright-core/index.mjs CHROME="<chrome-path>" node test/h2-ui.mjs
PLAYWRIGHT_CORE=<path>/playwright-core/index.mjs CHROME="<chrome-path>" node test/tsl6-webble__v2_9__browser.mjs
PLAYWRIGHT_CORE=<path>/playwright-core/index.mjs CHROME="<chrome-path>" node test/tsl6-webble__v2_10__browser_autoload.mjs
PLAYWRIGHT_CORE=<path>/playwright-core/index.mjs CHROME="<chrome-path>" node test/tsl6-webble__v2_10_1__browser_ble.mjs
```

### 오프라인 Prepare 로그 분석 CLI
```sh
node scripts/tsl6-webble__v2_10__observe.mjs <exported-log.json>
```

---

## 브라우저 참고사항
- Bluefy는 짧은 특성 UUID(`FFF1`, `FFF2`)를 반환하며 `FFF2`가 먼저 나올 수 있습니다. 앱은 송수신에 `FFF1`을 선택합니다.
- iPhone 브라우저는 파일 다운로드를 직접 저장하지 않으므로 백업/로그 저장 시 공유 시트나 복사 버튼을 표시합니다.
- iOS는 앱 간 BLE 링크를 공유하므로 다른 앱으로 전환하기 전에 연결을 해제하세요.
- 웹 페이지는 협상된 BLE MTU를 직접 읽을 수 없습니다. 쓰기 청크 기본값은 Apple 기기 180바이트, 그 외 240바이트이며, 쓰기 실패 시 자동으로 20바이트로 강등됩니다.
- iOS는 자체 서명 HTTPS 인증서를 거부하므로 신뢰할 수 있는 HTTPS 호스트나 로컬 개발 환경을 사용하세요.

---

## 관련 문서 색인
- [최종 복구 회고 보고서 (2026-12-30)](report/tsl6-webble__final_recovery_postmortem_20261230.md)
- [작업 기록 (WORKLOG)](docs/WORKLOG.md) · [아키텍처 결정 기록 (DECISIONS)](docs/DECISIONS.md) · [인수인계 (HANDOFF)](docs/HANDOFF.md)
- [미니프로그램 BLE 프로토콜 분석](docs/miniapp-protocol.md)
