# tsl6-webble/ · v2.11.1 `adb bugreport` 추가 증거 확보 및 실측 재검토 보고서

- **작성 시각**: 2026-12-30 19:42 KST (`WB-2111-02`)
- **대상 기기**: Samsung Galaxy S25 Ultra (`SM-S938N`, 비루팅 One UI / Android 17)
- **전제 조건 준수**: 기존 Bluetooth HCI 스누프 설정(`full`) 유지, 신규 OTA 실행·차량 연결·펌웨어 변경·프로토콜 수정·APK 수정·비공개 저장소/인증 우회 없음, 원본 진단 ZIP은 로컬 저장소 외부 폴더에만 보관, 보고서 내 기기 시리얼·MAC·VIN·토큰·쿠키·원시 패킷·개인 절대 경로 제외

---

## 1. 핵심 결론

**기존 삼성 `*#9900#` SysDump에서 확보하지 못했던 독립적인 BLE ACL/ATT 전송 근거는 공식 `adb bugreport`에서도 추가 확보되지 않았다.**

- `adb bugreport` 1회 실행(`bugreport_20261230.zip`, 53,622,169 B, CRC 무결성 `OK`)은 성공했으나, 비루팅 삼성 S25 Ultra(One UI / Android 17)에서 `adb bugreport`는 기존 `*#9900#` `dumpState`와 **비-`/proc` 242개 항목이 100% 동일한 `dumpstate` 출력**을 생성한다.
- `persist.bluetooth.btsnooplogmode = full` 설정이 유지된 상태였음에도 `btsnoop_hci.log`/`.last`/`.cfa` 및 `FS/data/misc/bluetooth/logs/` 디렉터리는 포함되지 않았고, `BTSNOOP_LOG_SUMMARY`(`btsnooz` v2)·`PickENH_LOG_SUMMARY`·`QCENH_LOG_SUMMARY` 전수 파싱 결과 **BLE ACL 및 ATT(`L2CAP CID 0x0004`) 레코드는 0건**이었다.
- 따라서 현재 비루팅 S25 Ultra의 정상 Android/Samsung 진단 경로만으로는 ATT 페이로드 바이트 수준의 추가 근거를 얻을 수 없음이 최종 확정되었다.

---

## 2. `adb bugreport` 실행·무결성 검증 및 로컬 별도 보관

| 항목 | 확인 결과 |
|---|---|
| ADB 연결 상태 | `adb devices -l` 온라인 확인 (`SM_S938N`, USB 디버깅) |
| HCI 스누프 설정 | `persist.bluetooth.btsnooplogmode = full` 유지 확인 (`bugreport` 내부 `dumpstate` 속성 기록) |
| 실행 명령 | `adb bugreport` 1회 실행 (소요 2분 18초, 정상 종료 코드 0) |
| 로컬 보관 위치 | 프로젝트 외부 전용 디렉터리 (`../tsl6-v2_11_1-bugreport/bugreport_20261230.zip`) |
| 파일 크기 | `53,622,169 bytes` (약 51.1 MiB) |
| SHA-256 | `bcf09af342b1c884219dc39bbe5758fb954120d9c7bd5f7a97c28e00f874c38f` |
| ZIP CRC 무결성 | Python `zipfile.testzip()` = `None` (**전 항목 447개 CRC 정상**) |

---

## 3. 지정 파일 및 Bluetooth 스누프 기록 존재 여부

| 점검 대상 | 존재 여부 | 상세 확인 결과 |
|---|---|---|
| `btsnoop_hci.log` | **없음 (0건)** | ZIP 전체 447개 항목 및 중첩 ZIP 전수 검색, `btsnoop\0` 매직 바이트 검색 모두 0건 |
| `btsnoop_hci.log.last` | **없음 (0건)** | 0건 |
| `btsnoop_hci.cfa` | **없음 (0건)** | 0건 |
| Bluetooth logs 디렉터리 | **없음 (0건)** | `FS/data/misc/bluetooth/logs/` 등 미포함 (`FS/data/misc/` 28개 항목은 `recovery`, `update_engine*`, `com.android.uwb`만 수록) |
| `BTSNOOP_LOG_SUMMARY` | **존재** | 메인 텍스트(`dumpstate-2026-12-30-19-37-35.txt`, 295.2 MB) 내 `--- BEGIN:BTSNOOP_LOG_SUMMARY (372438 bytes in) ---` 수록 |
| `btsnooz` 추출 가능 여부 | **추출 가능 (단, ACL/ATT 0건)** | `ver=2` 리틀 엔디언(`<HHIB`) 포맷으로 `372,438 B` / `6,990`개 레코드 100% 정상 파싱. 단, 패킷 유형이 `0x10`(HCI EVT 6,060건)과 `0x20`(HCI CMD 930건)뿐이며 **ACL = 0건, ATT(`CID 0x0004`) = 0건** |
| 추가 컨트롤러 스누프 블록 | **존재 (ACL/ATT 0건)** | `PickENH_LOG_SUMMARY`(1,048,417 B, 3,849건: `0x11` 3,846 + `0x10` 3) 및 `QCENH_LOG_SUMMARY`(1,048,525 B, 5,028건: `0x11` 5,028) 모두 벤더/Qualcomm 컨트롤러 디버그 이벤트이며 **ACL = 0건, ATT = 0건** |

---

## 4. 기존 삼성 SysDump vs 신규 `adb bugreport` 수록 항목 비교

| 비교 항목 | 삼성 `*#9900#` `dumpState_*.zip` (19:19) | 삼성 `*#9900#` `logFolder_*.zip` (19:21) | 공식 `adb bugreport` (19:37) |
|---|---|---|---|
| ZIP 크기 | 51,154,528 B | 185,294,594 B | 53,622,169 B |
| 전체 항목 수 | 417 | 2,114 | 447 |
| 비-`/proc` 항목 수 | **242** | 2,114 (`/data/log/` 별도 묶음) | **242** |
| 비-`/proc` 상호 차집합 | `dumpstate.txt` 1개만 파일명 차이 | `adlg`, `err`, `sensordebug`, `GearLog` 등 | `dumpstate-2026-12-30-19-37-35.txt` 1개만 파일명 차이 |
| `FS/data/misc/` 항목 | 28개 (`bluetooth/` 없음) | 없음 | **완전 동일한 28개** (`bluetooth/` 없음) |
| `proto/` 항목 | 11개 | 없음 | **완전 동일한 11개** |
| `/proc/<pid>` 스냅샷 | 175개 | 없음 | 205개 (수집 시각 차이로 인한 프로세스 목록 변동) |
| `btsnoop_hci.*` 파일 | 0건 | 0건 | 0건 |
| `BTSNOOP_LOG_SUMMARY` ACL/ATT | 6,990건 중 **0 / 0** (`0x10`/`0x20`만) | 해당 없음 | 6,990건 중 **0 / 0** (`0x10`/`0x20`만) |
| OTA 2회 구간 Logcat 보존 | Run #2(`19:18:22`–`34`) `onWriteCharacteristic` 66건·`NOTIF_EVT` 110건 보존 | 없음 | `19:37` 시점 링버퍼 순환으로 Run #1·#2의 `onWriteCharacteristic`·`NOTIF_EVT` 모두 **0건** (희소 시스템 `TSL6-BOOT` 로그만 Run #1 1건, Run #2 4건 잔존) |

### OTA 2회 시간대(`19:05:55`–`19:06:25`, `19:18:22`–`19:18:34`) BLE ACL/ATT 존재 여부
- `bugreport_20261230.zip` 내 **BLE ACL 및 ATT 진단 기록: 0건**.
- 결과적으로 v2.11에서 확보한 Run #1(`19:13` 비초기화 `adb logcat -d`) 및 Run #2(`19:19` `dumpstate.txt`)의 Android `BtGatt.GattService`/`btif_gatt_client` 기록이 여전히 유일한 실제 OTA BLE 기록이다.

---

## 5. 기존 실측 결과 엄밀 재검토 (v2.11 산출치 감사)

v2.11에서 보고한 수치와 해석을 원본/비식별 로그(`v2_11_logcat_sanitized.log` Run #1 및 `dumpState_*.zip` `dumpstate.txt` Run #2)로 항목별 재검증했다.

### 5.1 총 `64 writes` 산출 근거
- **산출 범위**: 두 회차 모두 초기/재연결 상태 조회(`len=6`) 및 Run #1 재연결 후 단발 `len=201`을 제외한 **순수 OTA 구간**(첫 `len=21` 쓰기부터 마지막 `len=21` 쓰기까지)의 `BtGatt.GattService: onWriteCharacteristic()` 콜백 건수이다.
  - Run #1 OTA 구간(`19:06:05.142`–`19:06:08.865`, 3,723 ms): **64건** (전체 구간 `19:05:54`–`19:06:26` 합계는 72건 = OTA 64 + `6B` 7 + `201B` 1)
  - Run #2 OTA 구간(`19:18:25.817`–`19:18:29.519`, 3,702 ms): **64건** (전체 구간 `19:18:21`–`19:18:35` 합계는 66건 = OTA 64 + `6B` 2)
- **구성 내역**: `1(첫 21B) + 1(둘째 21B) + 50(10그룹 × 5청크) + 11(22B) + 1(끝 21B) = 64 writes`.

### 5.2 총 `10,625 bytes` 산출 근거
- **산출식**: `onWriteCharacteristic(..., length=N)`에 기록된 GATT 특성 쓰기 바이트 길이의 단순 합계이다.
  - `3 × 21 = 63 bytes`
  - `10 × (4 × 244 + 56) = 10 × 1,032 = 10,320 bytes`
  - `11 × 22 = 242 bytes`
  - 합계: `63 + 10,320 + 242 = 10,625 bytes`
- **유의사항**: 이 값은 **GATT 특성 값(wire frame) 기준 합계**이며, ATT 헤더(3B)/L2CAP(4B) 오버헤드는 제외되고 TSL6 프레임 헤더·체크섬(6B)은 포함되어 있다. 따라서 순수 펌웨어 페이로드 바이트 수와 동일시하지 않는다.

### 5.3 `10개 1,032B 그룹`과 `11개 22B 쓰기`의 구분 근거
두 독립 회차의 64개 쓰기 길이 시퀀스는 인덱스 0~63 전체가 바이트 길이 기준으로 100% 동일하며, 패턴 경계가 명확히 분리된다.

| 인덱스 | 길이 패턴 | 횟수 | 송신/응답 리듬 (Run #1 / Run #2) | 구분 근거 |
|---|---|---:|---|---|
| `0` | `[21]` | 1회 | `1×NOTIF` (+53 / +57 ms), 다음 쓰기까지 60 ms | 단발 제어 프레임 (Prepare 추정, 페이로드 미확인) |
| `1` | `[21]` | 1회 | `1×NOTIF` (+113 / +88 ms), 다음 쓰기까지 126 / 101 ms | 단발 제어 프레임 (Start 추정, 페이로드 미확인) |
| `2..51` | `[244, 244, 244, 244, 56]` | **10회 연속** (50 writes) | 5청크 버스트 4–11 ms → 직후 **`5×NOTIF`** → 다음 그룹까지 179–270 ms | 매 그룹 합계 정확히 `1,032 B` (`6B 프레임 + 1,026B 페이지` 길이와 일치) |
| `52..62` | `[22]` | **11회 연속** (11 writes) | 단일 22B 쓰기 → 직후 **`5×NOTIF`** → 다음 쓰기까지 109–184 ms | 1,032B 버스트가 종료된 직후 22B 단문 쓰기 + 5×NOTIF 패턴으로 급전환 |
| `63` | `[21]` | 1회 | `1×NOTIF` (+80 / +78 ms) | 종료 제어 프레임 (Finish 추정, 페이로드 미확인) |

- **알림 합계 교차 검증**: 두 회차 모두 OTA 구간 `BTA_GATTC_NOTIF_EVT` 합계가 정확히 **`1 + 1 + (10 × 5) + (11 × 5) + 1 = 108건`**으로 일치한다.
- **미확정 사항**: `10 × 1,032B`와 `11 × 22B` 각각이 정확히 어떤 명령 코드(`0x57` 등)와 데이터를 담았는지, 그리고 왜 각 `1,032B` 그룹과 `22B` 쓰기 뒤에 모두 정확히 5건의 알림이 발생했는지는 ATT 페이로드가 없으므로 단정하지 않는다.

### 5.4 재전송 및 중복 집계 가능성 재검토
1. **Android 로깅 계층 중복 집계 가능성 — 배제(관측 사실)**:
   - 두 회차 OTA 구간 모두 하위 스택부터 상위 서비스까지 **1:1:1 완전 일치**한다:
     - `BTA_GATTC_API_WRITE_EVT` = **64건**
     - `bta_gattc_write (write status:0)` = **64건**
     - `BtGatt.GattService onWriteCharacteristic` = **64건** (단일 `UID/PID 1002/25655`)
   - 참고: 전체 창에서 `API_WRITE`가 `onWriteCharacteristic`보다 정확히 2건 많은 이유(Run #1: 74 vs 72, Run #2: 68 vs 66)는 초기 연결 및 재연결 시 `FFF1` CCCD(`0x2902`) 알림 활성화 디스크립터 쓰기 2건이 `onWriteCharacteristic`이 아닌 디스크립터 경로로 처리되기 때문이다.
2. **GATT 계층 오류 재전송 가능성 — 없음(관측 사실)**:
   - 64건 전원 `bta_gattc_write: write status:0` 및 `onWriteCharacteristic: status=GATT_SUCCESS (0x00)`이며 GATT 쓰기 실패/재시도 콜백이 0건이다.
3. **애플리케이션 계층 논리 재전송 가능성 — 배제 불가(미확정)**:
   - ATT 페이로드(페이지 인덱스·명령 코드)가 관측되지 않았으므로, 10개 1,032B 그룹 또는 11개 22B 쓰기 중에 위챗 앱이 동일 블록을 재전송한 항목이 포함되어 있는지는 Logcat만으로 배제할 수 없다.

### 5.5 `GATT_SUCCESS (0x00)`와 실제 펌웨어 기록 성공의 구분
- **`GATT_SUCCESS (0x00)`가 증명하는 것**: Android BLE 스택의 GATT 클라이언트 쓰기 호출이 링크/스택 수준에서 오류 없이 완료되었다는 사실만 증명한다(특히 `WRITE_TYPE_NO_RESPONSE`인 경우 로컬 HCI/컨트롤러 송신 큐 적재 완료 시점에도 `GATT_SUCCESS`가 반환되며, `WRITE_TYPE_DEFAULT`인 경우 ATT Write Response 수신을 의미한다).
- **`GATT_SUCCESS (0x00)`가 증명하지 못하는 것**:
  - 모듈 MCU가 수신 프레임을 정상 조립·체크섬 통과했는지 여부
  - 내부 플래시 소거·기록·검증에 성공했는지 여부
  - 전달된 데이터가 정상 런타임 펌웨어인지 여부
- 실제로 이번 두 회차 모두 64건 전원 `GATT_SUCCESS (0x00)`였으나, 연결 종료 후 재연결 시 모듈은 **런타임으로 전환되지 않고 `TSL6-BOOT`에 머물러 있었다**.

### 5.6 `status=19`를 재부팅으로 단정할 수 있는지 여부
- **결론: `status=19`만으로 재부팅을 단정할 수 없다.** (v2.11 보고서에서 "모듈 재부팅"으로 축약 표기한 표현을 본 보고서에서 엄밀히 정정한다.)
- **근거**:
  - Android `onClientConnectionState(status=19, connected=false)` 및 `ACTION_ACL_DISCONNECTED Reason: Remote User Disconnected(19)`의 코드 `19`(`0x13`)는 Bluetooth Core Spec의 `HCI_ERR_PEER_USER (Remote User Terminated Connection)`이다.
  - 이는 **원격 기기(`TSL6-BOOT`)가 마지막 `21B` 쓰기 후 약 268–282 ms 시점에 BLE 연결 종료(LL Terminate)를 능동 요청했다**는 사실만 증명한다.
  - 연결 종료의 내부 원인이 (a) 실제 MCU 소프트웨어 리셋/재부팅인지, (b) 부트로더가 런타임 점프를 시도했다가 이미지 불완전으로 다시 `TSL6-BOOT`로 복귀한 것인지, (c) 단순 BLE 세션 종료(리셋 없음)인지는 `status=19`와 `TSL6-BOOT` 재연결 사실만으로는 구분·단정할 수 없다. (Run #1에서 1초 간격 재연결 시도 2회 `status=133` 실패 후 5.7초 만에 연결되고, Run #2에서 3.6초 만에 연결된 정황은 리셋 또는 광고 재시작 지연과 양립 가능하나 확정 증거는 아니다.)

---

## 6. 기존 WebBLE vs 위챗 통신 차이 (확인된 사실 vs 미확정 사항)

### 6.1 확인된 사실 (Confirmed Facts)

| 항목 | 2026-12-28 Chrome WebBLE (2차 요약 기준) | 2026-12-30 위챗 TSL 미니프로그램 (Run #1·#2 실측) |
|---|---|---|
| 초기 `6B` 상태 조회 | 4/4 응답 수신 (`TSL6-BOOT`) | 전 회차 `6B` 쓰기 후 50–120 ms 내 알림 1건 수신 |
| GATT MTU 설정 | 브라우저/OS 기본 청크(20–180 B) | `configureMTU(247)` 성공 → `244 B` 청크 사용 |
| 첫 `21B` OTA 쓰기 후 알림 | 6회 송신(2071 / 2158 ms 타임아웃) 동안 **알림 증가 0건** | **1회 송신 후 53–57 ms 만에 `BTA_GATTC_NOTIF_EVT` 1건 수신**, 60 ms 뒤 두 번째 `21B` 송신 |
| 후속 대량 쓰기 진입 | 미진입 (0 bytes) | 64 writes / 10,625 wire bytes (`10×1,032B` + `11×22B` + `3×21B`), 전원 `GATT_SUCCESS` |
| OTA 직후 모듈 광고 상태 | `TSL6-BOOT` 유지 | `status=19` 종료 후 재연결 시 두 회차 모두 **`TSL6-BOOT` 유지** |

### 6.2 미확정 사항 (Unconfirmed / Open Items)
1. **위챗 `21B` 첫 프레임의 실제 바이트 내용 및 ATT 쓰기 방식**: `ATT_WRITE_REQ(0x12)`인지 `ATT_WRITE_CMD(0x52)`인지, 그리고 `UID14` 14바이트 구성이 `tsl6-webble`의 `uid14()` 식과 동일한지 미확인.
2. **2026-12-28 WebBLE 무응답의 단일 원인**: ATT 쓰기 타입 차이, `UID14` 차이, MTU 247/초기 타이밍 차이, 또는 당시 기기/브라우저 상태 중 어느 요인이 결정적이었는지 미확정.
3. **`10 × 1,032B` + `11 × 22B` 구조의 의미와 `TSL6-BOOT` 잔류 원인**: 제조사 서버가 72페이지 미만 축약/필러 이미지를 반환했는지, 신규 분할/검증 프로토콜인지, 또는 10페이지 기록 후 오류/검증 단계로 분기했는지 미확정.
4. **각 `1,032B` 및 `22B` 쓰기 직후 `5×NOTIF`의 페이로드 길이와 의미**: 각 알림이 몇 바이트이며 어떤 상태/에코/오류 코드를 담았는지 미확인.

---

## 7. 보관 현황 및 후속 권고

- **로컬 보관 원본 (저장소 외부, 비공개 유지)**:
  - `../tsl6-v2_11_1-bugreport/bugreport_20261230.zip` (`53,622,169 B`, SHA-256 `bcf09af3...4c38f`)
  - `../dumpState_S938NKSSEDZL2_202612301919.zip` (`51,154,528 B`)
  - `../logFolder_S938NKSSEDZL2_202612301921.zip` (`185,294,594 B`)
- **권고**:
  1. 비루팅 S25 Ultra의 정상 진단 경로(`*#9900#` SysDump 및 `adb bugreport` 모두)에서 ATT 계층 스누프가 추출되지 않음이 확정되었으므로, 휴대폰 개발자 옵션 **Bluetooth HCI 스누프 로그를 비활성화**한다.
  2. 독립적인 ATT 패킷 근거가 확보되기 전까지 `tsl6-webble/`의 OTA 프로토콜·Prepare 승인 조건·UID 검증식은 변경하지 않는다(`ADR-002`, `ADR-009`, `ADR-010`, `ADR-012`, `ADR-013`).
  3. 사용자 승인 시 보류 중인 **`v2.10.1`(BLE 연결 상태 및 Bootloader 재시작 UI 오류 수정) 마무리**로 복귀한다.
