# TSL6 Prepare 무응답 원인 분석 및 펌웨어 전송 가능성 검증 (v2.6)

- **작업 대상 저장소**: `gunsight1/tsl6-webble`
- **기준 커밋 및 브랜치**: 원격 및 로컬 기준 `main` (`49bb4ee4ffbf13c0017ad96e011c065461aca783`)에서 `feature/prepare-diagnostics-v26` 브랜치를 분기해 구현·검증함 *(참고: 원격 `gunsight1/tsl6-webble` 및 현재 작업 환경에 별도 `v2.4` 브랜치·커밋이 존재하지 않아 최신 `main` `49bb4ee`를 기준으로 삼고, 기존 `main`과 `public/runtime.bin` 바이너리는 수정 없이 보존함)*.
- **작업 제한 준수**: 실차·실물 모듈 연결 및 펌웨어 기록 0회, 제조사 서버 API 호출 0회, UID 검증 생략 없음, 기존 바이너리 무변경, 실물 기기 무응답을 성공으로 간주하지 않음.

---

## 1. 기존 Prepare 처리 구조

기존 WebBLE (`49bb4ee`)의 부트 모드 Prepare(`0x55`) 송수신 파이프라인은 4개 파일에 걸쳐 직렬로 동작한다.

1. **부트 상태 수신 및 모듈 ID 추출 (`public/app/ble.js`, `public/lib/tsl6-settings.js`, `public/app/pages/firmware.js`)**:
   - 연결 직후 `readStatus()`가 `0xA0`를 전송하면, `LinkBase.onFrame()`이 `inBoot(payload)`(`payload.length >= 16 && !(payload[3] & 1)`)를 만족하는 응답을 `link.boot`에 저장하고 `"boot"` 이벤트를 발행한다.
   - `firmware.js`는 `decodeStatus(payload)`로 `payload[4..15]` 12바이트(`moduleId`, 24자리 HEX)만 추출해 `F.modId`에 채운다. 상태 응답이 18바이트여도 뒤의 2바이트(`payload[16..17]`)는 플래싱 인자 생성에 전달되지 않는다.
2. **Prepare 인자 및 프레임 인코딩 (`public/lib/tsl6-flash.js`, `public/app/ble.js`)**:
   - `uid14(F.modId)`는 12바이트 `raw`를 `raw[4..11] + raw[0..5]` 순서로 재배열해 14바이트 `UID14`를 만든다.
   - `bootArg(uid)`가 `[0x01, ...UID14]`(15바이트)를 생성하고, `encode(0x55, arg)`가 헤더(`55 7F`) + 명령(`55`) + 길이(`00 0F`) + 페이로드(15B) + 체크섬(1B) = **총 21바이트 프레임**을 생성한다.
3. **BLE 전송 및 응답 대기 (`public/app/ble.js`, `public/lib/tsl6-flash.js`)**:
   - `flashPages()`는 `link.request(0x55, arg, { timeout: 2000, tries: 3 })`을 호출한다.
   - `writeFrame()`은 `this.chunk`(`240` 또는 `20`) 단위로 `rawWrite()`(`FFF1`에 `write` 속성이 있으면 `writeValueWithResponse` 우선 호출)를 실행하고, 쓰기가 모두 완료된 시점부터 `Promise.race([got, sleep(2000)])`로 `0x55` 응답을 기다린다.
   - `WebLink`의 `characteristicvaluechanged` 이벤트는 수신 바이트를 `Decoder.feed()`에 넘기며, `55 7F` 동기화·길이·체크섬 검증을 통과한 프레임만 `onFrame()` → `waiters`로 전달한다.
4. **기존 실패 판정 (`public/lib/tsl6-flash.js:170`)**:
   - `if (r === null || (r.payload.length && r.payload[0] !== 0))` 단일 조건으로 분기해, 무응답(`r === null`)과 명시적 거부(`r.payload[0] !== 0`) 모두 `"0x55 prepare failed (reply ...). Wrong module ID, or not in boot mode"`를 던지고 즉시 중단한다(`0x53`·`0x57`·`0x45`는 실행되지 않음).

---

## 2. 기존 오류 발생 원인 (4대 가설 분석)

실측 환경(Galaxy S25 Ultra, Android Chrome, `TSL6-BOOT`, `Bootloader V1.0.00`, `Hardware Type 6`, `0xA0` 18바이트 정상 응답 4회, `0x55` 21바이트 요청 `240B`/`20B` 각 3회 총 6회 무응답, `runtime-nokey.bin` 72페이지 `Image OK`)을 기준으로 가설 A~D를 검토하면 다음과 같다.

| 가설 | 내용 | 현재 증거 기반 평가 |
|---|---|---|
| **가설 A** | 모듈 내부에서 Prepare 처리는 완료됐지만 BLE 응답이 유실되었을 가능성 | **배제 불가(검증 필요)**: 실기기 로그에서 `0x55` 시도 6회 동안 브라우저 Notification 카운터가 전혀 증가하지 않았으나, 앱 레벨 로그만으로는 모듈이 응답을 전송한 뒤 BLE 계층에서 유실되었는지 여부를 가설 B와 구분할 수 없다. |
| **가설 B** | 모듈이 Prepare 요청 자체를 처리하지 못했을 가능성 | **가장 유력한 축 중 하나(미확정)**: `0xA0` 4회는 25~63ms 내 안정 응답한 반면 `0x55`만 240B·20B 모두 6회 연속 무응답이었다. 부트로더가 ① `UID14` 불일치 시 거부 코드 대신 무응답 드롭(silent drop)을 수행하거나, ② 업데이트 허용 시간 창 만료 후 요청을 무시하거나, ③ `Write With Response` 경로의 OTA 제어 프레임을 처리하지 못했을 가능성이 모두 해당한다. |
| **가설 C** | 웹앱의 BLE 응답 처리 로직에 문제가 있을 가능성 | **직접 원인 가능성 낮음 / 진단 결함은 실존**: `Decoder`와 `onFrame`은 동일 세션의 24바이트 `0xA0` 알림을 4회 연속 정상 디코딩했다. 다만 기존 `ble.js`는 ① 누적 알림 4건 이후 개별 알림 로그를 생략(`rawCount <= 3`)하고, ② 쓰기 완료 시각·청크 분할·지연 응답·연결 끊김을 구분하지 않으며, ③ `tsl6-flash.js`가 무응답에도 `Wrong module ID, or not in boot mode`를 단정하는 **진단·오류 분류 결함**이 실존했다(이번 v2.6에서 수정). |
| **가설 D** | 부트로더 버전별 프로토콜 차이가 존재할 가능성 (`V1.0.00` vs `V1.2.00`) | **높은 주의 대상(미확정)**: 기존 WebBLE와 `public/app/mock.js`는 `Bootloader V1.2.00` + `16바이트` 부트 상태 응답만을 기준으로 구현되었고, `V1.0.00` + `18바이트` 부트 상태 응답에 대한 버전 분기나 검증 이력이 없다. |

---

## 3. 응답 유실과 요청 미처리의 구분 가능 여부

**결론: 현재 웹앱(클라이언트) 단의 BLE 응답 유무만으로는 "모듈이 Prepare를 처리했으나 BLE 응답이 유실된 경우(가설 A / `TEST-02`)"와 "모듈이 Prepare 요청을 처리하지 않은 경우(가설 B / `TEST-03`)"를 원리적으로 구분할 수 없다.**

- 독립 상태 머신 시뮬레이션(`TEST-02` vs `TEST-03`)으로 직접 확인한 결과:
  - **`TEST-02` (처리 완료 후 응답 유실)**: 모듈 내부 FSM은 `PREPARE_ACCEPTED`(`prepareProcessed=true`, `droppedReplyCount=3`)로 전이되었으나, 웹앱이 관측한 값은 `errorCode=PREPARE_TIMEOUT`, `attempts=3`, `rawNotifyDelta=0`, `decoderResult=none`, `lateResponse=false`였다.
  - **`TEST-03` (요청 미처리)**: 모듈 내부 FSM은 `BOOT_IDLE`(`prepareProcessed=false`)에 머물렀으나, 웹앱이 관측한 값은 `TEST-02`와 **모든 필드가 완전히 동일**했다.
- **반면 이번 v2.6 진단 계측으로 명확히 구분 가능해진 항목**:
  - 쓰기 자체가 GATT에서 실패했는가 → `BLE_WRITE_FAILED`
  - 대기 중 BLE 연결이 끊어졌는가 → `BLE_DISCONNECTED`
  - 알림은 도착했으나 체크섬 오류·프레임 깨짐·예상치 못한 명령인가 → `PREPARE_INVALID_RESPONSE`
  - 타임아웃 직후 지연 응답이 도착했는가 → `PREPARE_LATE_RESPONSE`
  - 부트로더가 명시적 오류 코드를 반환했는가 → `PREPARE_REJECTED`
- **실물 기기에서 가설 A와 B를 구분하려면** 웹앱 외부의 추가 증거(Android `btsnoop_hci.log`의 L2CAP/ATT 패킷 대조, 또는 위챗 미니프로그램 OTA 원본 코드 확인)가 반드시 필요하다. **따라서 무응답을 "Prepare 처리 완료"로 간주하고 `0x53`·`0x57`을 강행해서는 안 된다.**

---

## 4. 부트로더 버전 차이에 따른 영향 (`V1.0.00` vs `V1.2.00`)

| 비교 항목 | 기존 WebBLE / 기존 `mock.js` 기준 (`V1.2.00`) | 실제 관측 기기 (`V1.0.00`) | 영향 분석 |
|---|---|---|---|
| **부트 상태 응답 헤더** | `00 12 10 00` (`V1.2.00`) | `00 10 10 00` (`V1.0.00`) | `inBoot()`는 `byte[3] bit 0 == 0`만 보므로 부트 모드 인식 자체는 동작하나, 버전별 프로토콜 분기가 전혀 없음 |
| **부트 상태 Payload 길이** | **16 bytes** (`4B header + 12B moduleId`) | **18 bytes** (`4B header + 12B moduleId + 2B tail`) | `decodeStatus()`는 18B에서 `uid14`(`bytes 4..17`)를 읽지만, `firmware.js`는 12B `moduleId`만 꺼내 `uid14()`로 다시 치환하므로 `bytes 16..17`이 무시됨 |
| **`UID14` 생성 규칙** | `V1.2.00` 실차 검증 식 `raw[4..11] + raw[0..5]` 고정 | `V1.0.00`의 실제 기대 배열 미확인 | `V1.0.00`이 `V1.2.00`과 다른 바이트 순서·길이·명령을 요구할 경우, `0x55`가 무응답 드롭될 수 있음 |
| **거부 시 응답 방식** | 기존 `mock.js`는 불일치 시 `[0x01]` 명시적 응답 가정 | 실측에서는 6회 모두 `reply none` | 기존 Mock이 `V1.0.00`의 무응답 동작과 18B 응답을 반영하지 못해 실기기 장애 시나리오를 사전에 재현하지 못했음 |
| **업데이트 대기 시간 창 / 쓰기 방식** | `V1.2.00` 기준 10초 부트 창 및 `writeValueWithResponse` | 실측 세션은 연결 후 288.5초·833.6초 경과, 위챗 쓰기 방식 미확인 | `V1.0.00`의 타임아웃 창·GATT 쓰기 타입 요구사항이 다를 경우 동일하게 무응답이 발생할 수 있음 |

---

## 5. 8개 시뮬레이션 결과 (`TEST-01` ~ `TEST-08`)

독립 상태 머신 Mock(`public/app/mock-boot-v100.js`, `Bootloader V1.0.00`, `18B` 상태 응답, `72페이지` 합성 이미지 `Image OK`)에서 `node test/prepare-diagnostics-v26.mjs`를 실행한 결과 **8/8 PASS**했다. *(주의: Mock 통과는 웹앱 진단·오류 분류 로직의 검증이며, 실물 `V1.0.00` 부트로더가 동일하게 동작한다는 근거가 아니다.)*

| ID | 시나리오 | 모듈 내부 상태 (Ground Truth) | 웹앱 관측 상태 (18B 상태 응답 · 72p 합성) | 기대 / 실제 | 판정 |
|---|---|---|---|---|---|
| **TEST-01** | 정상 Prepare 응답 | `FINISHED`, `prepProc=true`, `startOk=true`, `pages=72/72` | `chunks=1[21]`, `notifyDelta=1`, `decoder=matched`, `pagesReported=72` | `SUCCESS` / `SUCCESS` | **PASS** |
| **TEST-02** | Prepare 처리 완료 후 응답 유실 | **`PREPARE_ACCEPTED`**, `prepProc=true`, `dropped=3`, `pages=0` | `tries=3`, `chunks=1[21]`, `notifyDelta=0`, `decoder=none`, `late=false` | `PREPARE_TIMEOUT` / `PREPARE_TIMEOUT` | **PASS** |
| **TEST-03** | Prepare 요청 미처리 | **`BOOT_IDLE`**, `prepProc=false`, `dropped=0`, `pages=0` | `tries=3`, `chunks=1[21]`, `notifyDelta=0`, `decoder=none`, `late=false` | `PREPARE_TIMEOUT` / `PREPARE_TIMEOUT` | **PASS** |
| **TEST-04** | Prepare 응답 지연 | `PREPARE_ACCEPTED`, `prepProc=true`, `pages=0` | `tries=1`, `notifyDelta=0`(타임아웃 시점), **`late=true`** (`lateDelayAfterTimeoutMs > 0`) | `PREPARE_LATE_RESPONSE` / `PREPARE_LATE_RESPONSE` | **PASS** |
| **TEST-05** | 잘못된 UID 응답 *(+ 손상 응답 보조 검증)* | `BOOT_IDLE`, `prepProc=false`, `rejected=UID_MISMATCH`, `pages=0` | `tries=1`, `notifyDelta=1`, `decoder=matched` (`reply 01`); 체크섬 오류 보조 검증 시 `checksumFailed=true` → `PREPARE_INVALID_RESPONSE` | `PREPARE_REJECTED` / `PREPARE_REJECTED` *(보조 `PREPARE_INVALID_RESPONSE` PASS)* | **PASS** |
| **TEST-06** | Prepare 성공 후 Start 거절 | `PREPARE_ACCEPTED`, `prepProc=true`, `startOk=false`, `pages=0` | `0x55` 통과 후 `0x53`에서 `reply ff` 수신, `0x57` 0회 | `START_REJECTED` / `START_REJECTED` | **PASS** |
| **TEST-07** | BLE 패킷 분할(20B) 및 재조립 *(+ 쓰기 실패 보조 검증)* | `FINISHED`, `prepProc=true`, `pages=72/72` | 21B `0x55` 분할 `chunks=2[20,1]`, 7B 응답 `[3,4]` 분할 알림 `notifyDelta=2` 정상 재조립, 72p 완료; 쓰기 예외 보조 검증 시 `BLE_WRITE_FAILED` | `SUCCESS` / `SUCCESS` *(보조 `BLE_WRITE_FAILED` PASS)* | **PASS** |
| **TEST-08** | BLE 연결 종료 및 응답 유실 | `DISCONNECTED`, `prepProc=false`, `dropped=1`, `pages=0` | `tries=1`에서 연결 종료 즉시 감지, 추가 재시도 없이 중단 | `BLE_DISCONNECTED` / `BLE_DISCONNECTED` | **PASS** |

- **기존 회귀 테스트 검증**: `node test/flash.mjs` (**13/13 PASS**, `public/runtime.bin` 무변경), `node test/scrl.mjs` (**35/35 PASS**), `node test/verify-serve.mjs` (**PASS**).

---

## 6. 수정 파일 및 변경 코드 요약

브랜치 `feature/prepare-diagnostics-v26`에서 변경·추가된 파일은 다음과 같다(`public/runtime.bin` 및 기존 `main` 커밋 무변경).

| 구분 | 파일 경로 | 주요 변경 내용 |
|---|---|---|
| **수정** | `public/app/ble.js` | `LinkBase`에 밀리초 단위 송신/쓰기완료/알림 시각, `rawNotifyBefore/After/Delta`, 청크 분할 횟수·길이(`chunkCount`, `chunkLengths`), 대기 시간(`waitDurationMs`), `decoderResult`, `checksumFailed`, `unexpectedResponse`, 타임아웃 후 지연 응답 추적(`_lateTrackers`, `"late-reply"` 이벤트), 연결 종료 구분(`w.disconnected`), `getDiagnostics()` 추가 |
| **수정** | `public/lib/tsl6-flash.js` | `FLASH_ERRORS` 6종(`PREPARE_TIMEOUT`, `PREPARE_REJECTED`, `PREPARE_INVALID_RESPONSE`, `PREPARE_LATE_RESPONSE`, `BLE_WRITE_FAILED`, `BLE_DISCONNECTED`) 및 `makeFlashError()` 추가; `flashPages()`의 Prepare 실패 분류 세분화 및 지연 응답 관측 유예(`lateGraceMs`) 지원(기존 정상 `0x55→0x53→0x57→0x45` 절차 및 검증 조건 유지) |
| **수정** | `public/app/pages/firmware.js` | Prepare 실패 시 구조화된 진단 요약 로그 출력 추가; 새 연결/연결 해제 시 이전 세션 `F.modId` 잔류 방지 |
| **수정** | `public/app/pages/log.js` | 캡처 JSON에 `diagnostics` 배열 포함 및 전용 **Download diagnostics JSON** 버튼 추가 |
| **추가** | `public/app/mock-boot-v100.js` | 실제 BLE와 완전 분리된 `Bootloader V1.0.00` + `18B` 상태 응답 독립 상태 머신 Mock(`BootV100MockLink`), 72페이지 합성 이미지 생성기, `TEST-01`~`TEST-08` 실행기 |
| **추가** | `public/mock-v26.html`, `public/app/mock-v26-page.js` | 실제 `navigator.bluetooth` 접근을 하드 차단하는 Mock 전용 테스트 페이지, 8개 시나리오 자동 실행 및 결과 테이블 출력, 진단 로그 JSON 다운로드 |
| **추가** | `scripts/dev-server.mjs`, `scripts/start-local-mac.sh` | macOS M1 기준(외부 의존성 없음, `127.0.0.1:8080` 바인딩) localhost 정적 웹서버 및 실행 스크립트 |
| **추가** | `test/prepare-diagnostics-v26.mjs` | Node.js 오프라인 자동 검증 스크립트(`TEST-01`~`TEST-08`, 6종 오류 코드, 10개 진단 필드 검증) |

---

## 7. 실제 로그와 Mock 결과 비교

| 관측 항목 | 실기기 관측 로그 (Galaxy S25 Ultra · `V1.0.00`) | Mock 시뮬레이션 대조 결과 (`TEST-02` / `TEST-03` vs `TEST-04`~`08`) | 시사점 |
|---|---|---|---|
| **상태 조회 (`0xA0`)** | 4회 모두 25~63ms 내 18B(`00 10 10 00 ...`) 응답 | 전 시나리오 18B(`00 10 10 00 ...`) 정상 응답 | `0xA0` 경로 및 18B 부트 모드 진입 판정은 동일 |
| **Prepare (`0x55`) 송신** | 21B 프레임, `240B` 3회·`20B` 3회 총 6회, 쓰기 예외 없음 | `TEST-02`·`03`에서 21B(`240B`: `[21]`, `20B`: `[20,1]`) 쓰기 성공 | `BLE_WRITE_FAILED`(`TEST-07` 보조) 패턴과는 불일치 |
| **Notification 변화** | 6회 모두 `notifications so far` 불변(`1`·`4` 고정) | `TEST-02`·`03`만 `rawNotifyDelta=0`, `decoder=none`으로 완전 일치 | `TEST-05`(`reply 01`·체크섬 오류) 및 `TEST-08`(연결 종료) 패턴과는 불일치 |
| **지연 응답 여부** | 기존 앱 로그에는 타임아웃 후 지연 응답 추적 기능 부재 | `TEST-04`는 `PREPARE_LATE_RESPONSE`로 별도 식별 | v2.6 진단 적용 시 지연 응답 여부(`>2000ms`)는 즉시 판별 가능 |
| **실기기와의 결정적 차이** | 실제 부트로더 내부 상태(`BOOT_IDLE` vs `PREPARE_ACCEPTED`) 관측 불가 | Mock은 `moduleInternalState`로 두 상태를 인위적으로 구분 가능 | 실기기 로그는 `TEST-02`·`TEST-03` 양쪽 모두와 호환되므로 단독 로그로 원인 확정 불가 |

---

## 8. 로컬 웹앱 실행 방법 (macOS M1 기준)

### 8.1 localhost 웹서버 실행
```bash
# 1. 브랜치 확인 (gunsight1/tsl6-webble 저장소 루트에서 실행)
git checkout feature/prepare-diagnostics-v26

# 2. macOS M1 실행 스크립트 권한 부여 및 실행 (Node.js 18+ 필요, brew install node)
chmod +x scripts/start-local-mac.sh
./scripts/start-local-mac.sh
```
- 기본 포트 변경 시: `PORT=8090 ./scripts/start-local-mac.sh`
- 서버는 `127.0.0.1` 루프백에만 바인딩되며 외부 네트워크 요청을 수행하지 않는다.

### 8.2 접속 URL 및 자동 테스트 실행
- **Mock 전용 진단 페이지 (실제 Web Bluetooth 차단됨)**: `http://127.0.0.1:8080/mock-v26.html`
  - 페이지 열람 시 `TEST-01`~`TEST-08`이 자동 실행되며, **Download Diagnostics JSON** 버튼으로 진단 결과를 JSON으로 저장할 수 있다.
- **기존 웹앱 UI (진단 로그 강화 포함)**: `http://127.0.0.1:8080/#firmware` (`Device > Log and capture`에서 **Download diagnostics JSON** 지원)
- **CLI 자동 테스트 (macOS M1 터미널)**:
```bash
node test/prepare-diagnostics-v26.mjs
node test/flash.mjs
node test/scrl.mjs
```

---

## 9. 실물 기기에서 추가로 확인해야 하는 정보

실기기에 펌웨어를 기록하지 않는 범위에서 다음 정보가 확보되어야 원인을 좁힐 수 있다.

1. **위챗 미니프로그램 OTA 원본 코드** (`wxapkg-safe/` 내 OTA JS 및 BLE 전송 JS, 또는 통합 `app-service.js`):
   - `Bootloader V1.0.00`에서 실제 전송하는 Prepare(`0x55` 또는 대체 명령) 프레임 구조, `UID14` 생성식, GATT 쓰기 방식(`write` vs `writeWithoutResponse`), 연결 직후 송신 타이밍 확인.
2. **Android BLE HCI 패킷 캡처 (`btsnoop_hci.log`)**:
   - 위챗 미니프로그램이 `TSL6-BOOT`에 연결해 업데이트를 진행할 때와 WebBLE가 `0x55`를 보낼 때의 실제 ATT 오프코드(`0x12` Write Request vs `0x52` Write Command), ATT MTU, 청크별 응답/Notification 패킷 유무 대조.
3. **v2.6 진단 JSON (읽기·관찰 범위 내 기존 로그와 대조)**:
   - 향후 안전한 원인 확인 조건이 충족되었을 때, 타임아웃 이후 지연 응답(`PREPARE_LATE_RESPONSE`) 또는 깨진 알림(`PREPARE_INVALID_RESPONSE`) 유입 여부를 밀리초 타임스탬프로 확인.

---

## 10. 현재 증거로 판단할 수 없는 사항

1. **실물 `V1.0.00` 부트로더가 `0x55`를 수신·처리했는지 여부**: 현재 앱 로그(`notifications so far` 불변)만으로는 가설 A(처리 후 응답 유실)와 가설 B(미처리/무응답 드롭)를 구분할 수 없다.
2. **`V1.0.00` 부트로더의 정확한 Prepare 프로토콜 및 `UID14` 규칙**: `V1.0.00` 부트로더 바이너리나 위챗 OTA 원본 코드가 없으므로, `18B` 응답의 뒤 2바이트 용도와 `0x55` 기대 바이트 배치는 확정할 수 없다.
3. **연결 경과 시간(288.5초 / 833.6초) 및 GATT 쓰기 방식의 영향**: 부트로더 내부 타임아웃 창 존재 여부와 `Write With Response` vs `Write Without Response` 처리 차이는 위챗 원본 또는 HCI 캡처 없이 판정 불가하다.
4. **`runtime-nokey.bin`의 해당 하드웨어(Type 6, `V1.0.00` 부트로더) 정상 부팅 가능 여부**: `Image OK`는 파일 구조 검사일 뿐이며, Mock 72페이지 전송 성공 역시 실물 부트로더 및 하드웨어 호환성을 증명하지 않는다.
5. **위챗 미니프로그램 `100% 완료` 후 `TSL6-BOOT` 복귀의 실제 원인**: 당시 위챗이 제조사 서버로부터 수신한 원본 응답 데이터(유효 펌웨어인지, 비호환 버전인지, 채움 데이터인지)가 확보되지 않아 확정 불가하다.
