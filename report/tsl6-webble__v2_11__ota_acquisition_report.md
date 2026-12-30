# tsl6-webble/ · v2.11 제조사 OTA 펌웨어 원본 확보 및 BLE 진단 보고서

- **작성 시각**: 2026-12-30 19:30 KST (`WB-211-02`, 1차 `WB-211-01` 갱신)
- **대상 환경**: macOS Apple Silicon · Samsung Galaxy S25 Ultra (`SM-S938N`, 비루팅 One UI / Android 17) · WeChat `TSL模块` 미니프로그램
- **관련 프로젝트**: `tsl6-webble/` (`v2.10.1` 미커밋 변경 보존·일시 보류 상태), `tsl-korean-companion/` (APK 미수정)
- **안전·비식별 원칙 준수**: Logcat 초기화(`-c`) 미실행, 위챗 강제 종료·캐시 삭제·재부팅·OTA 중단 미실행, 비공개 저장소(`/data/data`)·인증·암호화 우회 미실행, 토큰·쿠키·세션키·기기 시리얼·MAC·VIN·원시 패킷·개인 절대 경로 비수집/비기록

---

## 1. 핵심 결과 요약 (8항목)

| 항목 | 결과 | 근거 (관측 사실) |
|---|---|---|
| ① 스마트폰 ADB 연결 여부 | **연결·수집 완료 후 현재 해제됨** | 수집 시점 `adb devices -l`로 `SM_S938N` USB 디버깅 연결 확인 후 Logcat 2회·`dumpsys bluetooth_manager`·공유 저장소 점검·SysDump ZIP 2종(`adb pull`) 완료. 사용자가 ZIP 복사 후 USB 해제하여 현재 `adb devices -l` 미연결 |
| ② 이번 OTA 관련 기록 확보 여부 | **확보 완료 (실제 위챗 OTA 2회 Logcat + SysDump ZIP 2종)** | **Run #1**(`19:05:55`–`19:06:25`, 72 writes / 116 `BTA_GATTC_NOTIF_EVT`) 및 **Run #2**(`19:18:22`–`19:18:34`, 66 writes / 110 `BTA_GATTC_NOTIF_EVT`), 삼성 `*#9900#` `dumpState_S938NKSSEDZL2_202612301919.zip`(51.1 MB) 및 `logFolder_S938NKSSEDZL2_202612301921.zip`(185.3 MB) 분석 완료 |
| ③ 펌웨어 파일 URL 확인 여부 | **독립 공개 다운로드 URL 미확인** | Logcat 2회 및 `dumpstate.txt`(282 MB) 전체 검색에서 `iffrc`, `ble.php`, `V4.1.50`, `V4.1.60` 관련 HTTPS URL·응답 본문 **0건**(위챗 자체 `libwechatxlog.so`/`mm_cronet` 사용으로 Android Logcat 비노출). 기존 문서(`docs/miniapp-protocol.md:627-632`)는 정적 URL이 아닌 `iffrc.com/ffkj/user/ble.php` (`fun=update`) 동적 POST JSON 응답 구조 기록 |
| ④ 제조사 펌웨어 원본(`V4.1.50`/`V4.1.60`) 확보 여부 | **미확보 (아래 3개 단계에서 차단)** | ① 공유 저장소 파일 미저장, ② Logcat·`dumpstate.txt`에 HTTP URL/응답 미노출, ③ 비루팅 삼성 One UI `*#9900#` SysDump에 ACL/ATT 계층 `btsnoop_hci.log` 미포함(`ATT = 0`) |
| ⑤ 확보된 파일 크기와 SHA-256 | **해당 없음 (제조사 배포 원본 미확보)** | 비교 기준인 기존 공개 Secured 캐시(`runtime-nokey.bin`, 73,872 B, 72p, `7008bd0d...93af`)만 별개 보관 유지 |
| ⑥ BLE 전송 이벤트 확인 여부 | **확인 완료 (2회 독립 실측 완전 일치)** | 두 번의 독립 OTA 모두 `MTU=247` → `FFF1`(`prop=0x1c`, `handle=0x5`) 알림 활성화 → **`21B`(Prepare 추정, 53–57 ms 응답) → `21B`(Start 추정, 88–113 ms 응답) → `10 × 1,032B`(`4×244B + 56B`) → `11 × 22B` → `21B`(Finish 추정, 78–80 ms 응답)** 총 **64 writes / 10,625 wire bytes / 3.70–3.72초**, 전원 `GATT_SUCCESS (0x00)` 후 `status=19` 연결 종료 및 **`TSL6-BOOT` 재연결** |
| ⑦ 기존 WebBLE와의 차이점 | **21B 첫 프레임 응답 유무 및 전송량 특이점 확인** | 2026-12-28 Chrome WebBLE는 `0x55`(21B) 6회 송신에 알림 증가 **0건**(2071–2158 ms 타임아웃)이었으나, 2026-12-30 위챗은 `21B` 송신 후 **53–57 ms 만에 1건 알림 수신** 및 후속 전송 진입. 단, 위챗 OTA 역시 총 10,625 B(10×1,032B + 11×22B)만 기록하고 **`TSL6-BOOT`로 복귀**(Runtime 미진입). 정확한 바이트 차이는 ATT 캡처 부재로 미확정 |
| ⑧ 사용자에게 필요한 다음 행동 한 가지 | **HCI 스누프 로그 끄기(및 필요 시 `adb bugreport` 1회 점검 또는 `v2.10.1` 재개 선택)** | 개발자 옵션 `Bluetooth HCI 스누프 로그`가 켜진 상태이므로 추가 `adb bugreport` 확인을 원하지 않으면 비활성화하고, `/sdcard/log/`의 SysDump 임시 파일(약 226 MB)을 정리한 뒤 보류 중인 `v2.10.1` 마무리로 복귀할지 결정 |

---

## 2. 공유 저장소 및 펌웨어 파일 저장 여부 확인

정상적으로 접근 가능한 Android 공유 저장소 및 위챗 사용자 영역만 점검했다(비공개 `/data/data` 우회 없음).

| 확인 경로 | 결과 | 비고 |
|---|---|---|
| `/sdcard/Download` | 신규/변경 펌웨어 파일 **없음** | OTA 시점 생성 파일 0건 |
| `/sdcard/Documents` | 신규/변경 펌웨어 파일 **없음** | OTA 시점 생성 파일 0건 |
| `/sdcard/Android/data/com.tencent.mm/MicroMsg/networkfiles` | **비어 있음** | 파일 0건 |
| `/sdcard/Android/data/com.tencent.mm/MicroMsg/wxafiles` | 펌웨어 후보 **없음** | OTA 시점 파일 0건 |
| `/sdcard/Android/data/com.tencent.mm/cache/wxacache/` | 19:05–19:07 생성 7개 파일(1.8–16.3 KB) 헤더 확인 | 매직 바이트 검사 결과 7개 전부 PNG(`89 50 4e 47`) 또는 JPEG(`ff d8 ff e0`) UI 이미지, 펌웨어 아님 |
| `/sdcard/log/bluetooth/` | **비어 있음 (`total 0`)** | `*#9900#` `Copy to sdcard` 이후에도 `.cfa`/`.log` 미생성 |

---

## 3. 삼성 SysDump ZIP 2종 분석 (`dumpState` & `logFolder`)

사용자가 `side_project/`로 복사한 ZIP 2종과 `adb pull`로 회수한 ZIP 2종은 SHA-256이 바이트 단위로 완전 일치함을 확인했다.

| 파일명 | 크기 | SHA-256 (앞 16자) | 항목 수 | 분석 결과 |
|---|---:|---|---:|---|
| `dumpState_S938NKSSEDZL2_202612301919.zip` | 51,154,528 B | `3f4e5453d20182c6...` | 417 | `dumpstate.txt`(282.4 MB) 포함. `persist.bluetooth.btsnooplogmode = full` 활성 확인. 그러나 `FS/data/misc/bluetooth/logs/` 미포함, `btsnoop\0` 매직 파일 **0건** |
| `logFolder_S938NKSSEDZL2_202612301921.zip` | 185,294,594 B | `5031aa45535fdb16...` | 2,114 | `adlg`, `err`, `sensordebug`, `GearLog` 등 시스템/웨어러블 로그. `btsnoop`/`.cfa`/WeChat/TSL6/펌웨어 후보 **0건** |

### `dumpstate.txt` 내부 압축 스누프 블록 3종 전수 파싱 결과
`dumpstate.txt`에 수록된 `BTSnooz v2`(리틀 엔디언 `<HHIB` 레코드 구조) 블록 3종을 100% 압축 해제·파싱한 결과, **모든 블록에서 BLE ACL / ATT(`L2CAP CID 0x0004`) 패킷이 0건**이었다.

| 블록명 | 압축 해제 크기 | 파싱 레코드 수 | 패킷 타입 분포 | ACL / ATT(`CID 0x0004`) |
|---|---:|---:|---|---:|
| `BTSNOOP_LOG_SUMMARY` | 309,540 B | 6,990 / 6,990 (100%) | `0x20`(HCI CMD) 1,527 · `0x10`(HCI EVT) 5,463 | **0 / 0** |
| `PickENH_LOG_SUMMARY` | 1,048,224 B | 3,730 / 3,730 (100%) | `0x11`(벤더 컨트롤러 디버그) 3,727 · `0x10` 3 | **0 / 0** |
| `QCENH_LOG_SUMMARY` | 1,048,246 B | 4,656 / 4,656 (100%) | `0x11`(Qualcomm 컨트롤러 디버그) 4,656 | **0 / 0** |

**차단 지점 결론 (관측 사실)**: 개발자 옵션 `Bluetooth HCI 스누프 로그`가 `full`로 설정된 상태였음에도, 비루팅 삼성 S25 Ultra(One UI / Android 17)의 `*#9900#` SysDump 경로는 `btsnoop_hci.log` 파일을 ZIP에 포함하지 않으며, `dumpstate.txt`의 요약 스누프 버퍼는 HCI CMD/EVT 및 컨트롤러 디버그 이벤트만 기록하고 **ACL/ATT 페이로드는 기록하지 않는다**.

---

## 4. 실제 위챗 OTA BLE GATT 통신 진단 (Run #1 & Run #2 비교)

두 번의 독립적인 위챗 OTA 실행(Run #1: `19:05:55`–`19:06:25`, Run #2: `19:18:22`–`19:18:34`)이 Android BLE 스택(`BtGatt.GattService`, `BluetoothGatt`, `btif_gatt_client`)에 **밀리초 단위까지 구조적으로 완전히 동일하게** 기록되었다.

### 4.1 단계별 타임라인 비교

| 단계 | Run #1 (`19:05:55` 기준) | Run #2 (`19:18:22` 기준) | 관측 상세 |
|---|---|---|---|
| GATT 연결 요청 | `19:05:55.024` (`+0 ms`) | `19:18:22.234` (`+0 ms`) | `clientConnect(com.tencent.mm)`, `transport=LE`, `isDirect=true`, `autoMtuEnabled=false` |
| GATT 연결 완료 | `19:05:55.631` (`+607 ms`) | `19:18:22.698` (`+464 ms`) | `status=0`, `connected=true`, 대상 `TSL6-BOOT` (`RE_MFN=2007` = WCH/CH32V20x) |
| Service Discovery 완료 | `19:05:56.710` (`+1,686 ms`) | `19:18:23.643` (`+1,409 ms`) | Service `0000fff0-...`, Char `0000fff1-...` (`prop=0x1c`, `handle=0x5`) |
| MTU 협상 | `19:05:56.724` → `.727` (`3 ms`) | `19:18:23.657` → `.658` (`1 ms`) | `configureMTU(247)` → `onConfigureMTU(247, status=0)` |
| Notification 등록 | `19:05:56.727` | `19:18:23.658` | `setCharacteristicNotification(fff1, enable=true)`, `handle=0x5` |
| 초기 상태 조회 (`6B`) | `19:05:56.795` (+1 notif `120 ms`), `.957` (+1 notif `50 ms`) | `19:18:23.672` (+1 notif `53 ms`) | `len=6` (`55 7F A0 00 00 CHK` 구조와 길이 일치) |
| **OTA 1단계 (`21B`, Prepare 추정)** | `19:06:05.142` → **+53 ms**에 `1×NOTIF` (`.195`) | `19:18:25.817` → **+57 ms**에 `1×NOTIF` (`.874`) | `len=21` (`GATT_SUCCESS`), 다음 쓰기까지 정확히 **60 ms** |
| **OTA 2단계 (`21B`, Start 추정)** | `19:06:05.202` → **+113 ms**에 `1×NOTIF` (`.315`) | `19:18:25.877` → **+88 ms**에 `1×NOTIF` (`.965`) | `len=21` (`GATT_SUCCESS`), 13 ms 뒤 첫 페이지 전송 시작 |
| **OTA 3단계 (대용량 페이지 10회)** | `19:06:05.328`–`07.215` (1.89 s) | `19:18:25.978`–`27.968` (1.99 s) | **10 × (`244 + 244 + 244 + 244 + 56 = 1,032 B`)** = 50 writes / 10,320 wire bytes. **매 페이지 직후 `5 × BTA_GATTC_NOTIF_EVT`** 수신 (총 50 알림) |
| **OTA 4단계 (단문 프레임 11회)** | `19:06:07.425`–`08.743` (1.32 s) | `19:18:28.197`–`29.395` (1.20 s) | **`11 × 22 B`** = 11 writes / 242 wire bytes. **매 22B 쓰기 직후 `5 × BTA_GATTC_NOTIF_EVT`** 수신 (총 55 알림) |
| **OTA 5단계 (`21B`, Finish 추정)** | `19:06:08.865` → **+80 ms**에 `1×NOTIF` (`.945`) | `19:18:29.519` → **+78 ms**에 `1×NOTIF` (`.597`) | `len=21` (`GATT_SUCCESS`). OTA 총 **64 writes / 10,625 B / 3,702–3,723 ms** |
| 모듈 연결 종료 | `19:06:09.147` (Finish +282 ms) | `19:18:29.787` (Finish +268 ms) | `status=19` (`Remote User Disconnected` — 모듈 재부팅) |
| 자동 재연결 결과 | `19:06:10.181`/`12.180`(`status=133`) → **`19:06:14.855` 연결** | `19:18:30.820` → **`19:18:33.377` 연결** | **두 회차 모두 재연결 후에도 `TSL6-BOOT` 광고 유지** (Runtime 전환 미확인). Run #1 재연결 후 `19:06:23.488`에 `len=201` 1회 + `6B` 4회 추가 관측 |

---

## 5. 기존 2026-12-28 Chrome WebBLE와의 비교 (사실 vs 추론 구분)

### 5.1 관측된 사실 (Observed Facts)
| 비교 항목 | 2026-12-28 Chrome WebBLE (2차 요약 기준) | 2026-12-30 WeChat TSL 미니프로그램 (Run #1 & #2 실측) |
|---|---|---|
| 초기 `6B` 상태 조회 (`A0` 추정) | 4/4 응답 성공 (`TSL6-BOOT`) | 전 회차 `6B` 쓰기 후 50–120 ms 내 알림 1건 수신 |
| MTU 및 청크 크기 | WebBLE 청크 20–180 B(브라우저/OS 의존) | `configureMTU(247)` 성공 → `244 B` 청크 (`4×244 + 56 = 1,032 B`) |
| `21B` 첫 OTA 프레임(`0x55` 추정) | 6회 송신(2071/2158 ms 타임아웃), **알림 증가 0건** | **1회 송신 후 53–57 ms 만에 `BTA_GATTC_NOTIF_EVT` 1건 수신**, 60 ms 만에 두 번째 `21B` 송신 진행 |
| 전체 OTA 데이터량 | 0 bytes (Prepare 단계 미통과) | **64 writes / 10,625 wire bytes** (`10 × 1,032 B` + `11 × 22 B` + `3 × 21 B`), 전원 `GATT_SUCCESS` |
| OTA 직후 모듈 상태 | 변화 없음 (`TSL6-BOOT`) | `status=19`로 재부팅되었으나 **두 회차 모두 `TSL6-BOOT`로 재연결** |

### 5.2 추론 및 미확정 사항 (Inferences — 단정 금지)
1. **왜 10 × 1,032 B + 11 × 22 B만 전송하고 `TSL6-BOOT`에 머물렀는가 (미확정)**:
   - 비교 기준인 공개 Secured 펌웨어(`runtime-nokey.bin`)는 72페이지 × 1,032 B = **74,304 wire bytes**(페이로드 73,728 B)인 반면, 이번 위챗 OTA 2회 모두 **10,625 wire bytes**(1,032 B 페이지 10개 + 22 B 단문 11개)만 전송하고 재부팅 후 다시 `TSL6-BOOT`로 복귀했다.
   - 이는 (가설 A) 제조사 서버(`fun=update`)가 정상 72페이지 런타임 대신 축약/필러(더미)/특정 응답을 내려주어 부트로더가 런타임으로 부팅하지 못했을 가능성, 또는 (가설 B) 10페이지 기록 후 11회 `22B` 별도 명령(각각 5건 알림 반환)을 수행하는 신규/분할 절차일 가능성을 시사한다.
   - ATT 페이로드 바이트가 확보되지 않았으므로 **어느 가설도 확정하지 않는다**.
2. **왜 위챗의 `21B` 프레임은 53–57 ms 만에 응답을 받았는데 WebBLE의 `0x55`는 0건이었는가 (미확정)**:
   - Logcat만으로는 ATT 쓰기 방식(`ATT_WRITE_REQ 0x12` vs `ATT_WRITE_CMD 0x52`), `21B` 내부의 `UID14` 바이트 배열 일치 여부, 또는 MTU 247 협상·초기 상태 조회 직후 타이밍 차이를 분리 판별할 수 없다.
   - 따라서 기존 결정(`ADR-002`, `ADR-008`, `ADR-009`, `ADR-010`)에 따라 **실제 OTA 프로토콜·Prepare 승인 조건·UID 검증식은 변경하지 않는다**.

---

## 6. 정리 및 권고

1. **보안/저장공간 정리**: S25 Ultra 개발자 옵션에서 `Bluetooth HCI 스누프 로그`가 `full`로 유지 중이므로, 추가 `adb bugreport` 점검 계획이 없다면 **비활성화**하고 휴대폰 `/sdcard/log/`의 SysDump 임시 파일(약 226 MB)을 정리한다.
2. **추가 ATT 확보 가능성(선택)**: 삼성 `*#9900#` SysDump는 `btsnoop_hci.log`를 누락했으나, Android 공식 `adb bugreport` 경로는 별도 프로파일을 사용한다. 원하면 USB 재연결 후 `adb bugreport` 1회로 `FS/data/misc/bluetooth/logs/btsnoop_hci.log` 포함 여부를 확인할 수 있다(비루팅 One UI에서도 제외될 수 있음).
3. **보류 작업(`v2.10.1`) 복귀**: v2.11 조사 결과를 기록 완료했으므로, 사용자 승인 시 보류 중인 `v2.10.1`(BLE 연결 상태·Bootloader 재시작 오류 수정)의 브라우저 시나리오 2 선택자 보정, 최종 보고서 작성 및 8080 로컬 서버 재기동으로 복귀할 수 있다.
