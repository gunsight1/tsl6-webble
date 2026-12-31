# TSL6 WebBLE 진단·복구 분석 의사결정 기록 (ADR / DECISIONS)

본 문서는 `gunsight1/tsl6-webble` v1 ~ v2.6 분석 및 구현 과정에서 내려진 주요 기술적·안전성 의사결정과 그 근거를 기록한다.

---

## ADR-001: 원본 `main`(`49bb4ee`) 보존 및 별도 브랜치(`feature/prepare-diagnostics-v26`) 분기
- **상태**: 확정 (Adopted)
- **배경**: 작업 지시에서 기존 `v2.4` 수정본 기준 작업을 언급했으나, 원격 `gunsight1/tsl6-webble`과 현재 작업 환경에는 `main`(`49bb4ee`) 외 별도 `v2.4` 브랜치·커밋이 존재하지 않았다.
- **결정**: 원본 `main`(`49bb4ee`)과 `public/runtime.bin` 바이너리를 수정 없이 보존하고, `49bb4ee`에서 신규 브랜치 `feature/prepare-diagnostics-v26`를 분기해 v2.2·v2.3에서 확인된 진단 결함 개선과 v2.6 요구사항을 함께 구현한다.
- **영향**: macOS M1 로컬에 미푸시된 `v2.4` 변경본이 따로 존재하더라도 충돌 없이 diff 대조 및 선택적 병합이 가능하다.

---

## ADR-002: Prepare(`0x55`) 무응답을 처리 성공으로 간주하지 않음 (UID 검증·프로토콜 변경 보류)
- **상태**: 확정 (Adopted)
- **배경**: `Bootloader V1.0.00`(18B 상태 응답) 실측에서 `0x55` 6회 무응답(`reply none`)이 발생했다. 가설 A(처리 완료 후 응답 유실)와 가설 B(요청 미처리/무응답 드롭)가 모두 실측 로그와 양립한다.
- **결정**:
  1. 무응답 상태에서 `0x53`(Start)·`0x57`(Page Write)로 강행 전이하지 않는다.
  2. 위챗 미니프로그램 OTA 원본 코드 또는 Android `btsnoop_hci.log` 확보 전까지 `UID14` 생성식, `0x55` 명령 바이트, GATT 쓰기 방식(`writeValueWithResponse`) 등 실제 프로토콜 송신 바이트를 임의로 변경하지 않는다.
  3. 실물 기기 대상 펌웨어 쓰기 테스트나 UID 검증 생략은 수행하지 않는다.
- **근거**: `TEST-02` vs `TEST-03` 시뮬레이션에서 두 내부 상태가 웹앱 관측상 100% 동일함이 증명되었으므로, 근거 없는 프로토콜 변경은 기기 손상 위험만 높인다.

---

## ADR-003: 기존 `mock.js`(V1.2.00 / 16B) 보존 및 독립 `mock-boot-v100.js`(V1.0.00 / 18B) 분리 구현
- **상태**: 확정 (Adopted)
- **배경**: 기존 `public/app/mock.js`는 `Bootloader V1.2.00`(`00 12 10 00`)과 16바이트 상태 응답, 그리고 UID 불일치 시 명시적 `[0x01]` 응답만 모델링한다.
- **결정**: 기존 `mock.js`를 덮어쓰지 않고, 실제 Web Bluetooth(`navigator.bluetooth`, `WebLink`)와 완전히 분리된 독립 상태 머신 `public/app/mock-boot-v100.js`를 별도 모듈로 구현한다.
  - `moduleInternalState`(모듈 내부 Ground Truth)와 `webAppObservedState`(웹앱 관측 상태)를 분리 기록한다.
  - `public/mock-v26.html`에서 스크립트 로드 전 `navigator.bluetooth` 접근을 하드 차단한다.
- **제약**: Mock 통과(`8/8 PASS`)는 웹앱의 진단·오류 처리 검증일 뿐 실물 `V1.0.00` 부트로더 동작의 증거로 해석하지 않는다.

---

## ADR-004: 하위 호환성을 유지한 10개 진단 지표 계측 및 6종 오류 코드 세분화
- **상태**: 확정 (Adopted)
- **배경**: 기존 `public/lib/tsl6-flash.js`는 무응답(`reply none`)과 명시적 거부(`reply 01`)에 동일한 `"Wrong module ID, or not in boot mode"` 문구를 출력했고, `public/app/ble.js`는 쓰기 완료 시각·청크 분할·지연 응답·연결 끊김·누적 4건 이후 미해석 알림을 구분하지 못했다.
- **결정**:
  1. `LinkBase`(`ble.js`)에 밀리초 단위 송신/쓰기완료/알림 시각, Raw Notification 개수, 청크 분할 수/길이, 대기 시간, Decoder 결과, Checksum 실패, 예상 외 응답, Timeout 이후 지연 응답(`_lateTrackers`), 연결 종료(`w.disconnected`) 계측을 추가한다.
  2. `tsl6-flash.js`에 6종 오류 코드(`PREPARE_TIMEOUT`, `PREPARE_REJECTED`, `PREPARE_INVALID_RESPONSE`, `PREPARE_LATE_RESPONSE`, `BLE_WRITE_FAILED`, `BLE_DISCONNECTED`)를 도입하되, `Error.code`와 `[CODE]` 접두사를 병기하고 기존 `test/flash.mjs`가 검사하는 메시지 패턴(`0x55 prepare failed (reply 01)`)과 반환 인터페이스를 100% 호환 유지한다.
- **검증**: `test/prepare-diagnostics-v26.mjs` (8/8 PASS) 및 기존 `test/flash.mjs` (13/13 PASS) 동시 통과.

---

## ADR-005: 기기 교체 시 이전 `F.modId` 잔류 방지 (`firmware.js`)
- **상태**: 확정 (Adopted)
- **배경**: v2.2·v2.3 오프라인 회귀 테스트에서 가상 기기 A 연결 후 기기 B로 교체할 때 상단 기기 표시와 입력창(`F.modId`)이 불일치하는 결함이 확인되었다(단, 2026-12-28 단일 연결 장애와는 무관).
- **결정**: `firmware.js`에서 `F.modIdLink`를 추적해 연결이 다른 링크로 교체되거나 비-재시작 연결 해제(`!F.armed`)가 발생하면 `F.modId`를 갱신·초기화하도록 수정한다.

---

## ADR-006: macOS M1 무의존성 로컬 서버 및 루프백 전용 바인딩
- **상태**: 확정 (Adopted)
- **배경**: macOS M1(Apple Silicon) 환경에서 별도 npm 패키지 설치 없이 로컬 웹앱과 Mock 전용 진단 페이지를 안전하게 실행해야 한다.
- **결정**: Node.js 표준 `http` 모듈만 사용하는 `scripts/dev-server.mjs`와 Homebrew Apple Silicon 경로(`/opt/homebrew/bin`)를 포함한 `scripts/start-local-mac.sh`를 추가하고, `127.0.0.1` 루프백에만 바인딩한다.

---

## ADR-007: 문서 통합(`docs/`) 및 공개 저장소 비식별 원칙
- **상태**: 확정 (Adopted)
- **배경**: v1~v2.6 분석 리포트와 핸드오프·의사결정 문서가 여러 위치에 흩어지면 추적과 인수인계가 어렵고, 공개 저장소에 개인 로컬 경로나 기기 고유 식별자가 노출될 위험이 있다.
- **결정**:
  1. 루트 `README.md`를 제외한 모든 분석·핸드오프·의사결정·프로토콜 문서를 `docs/` 폴더로 통합 관리한다.
  2. 공개 커밋·PR에 포함되는 모든 문서에서 개인 로컬 경로, 비밀번호, VIN, 실제 기기 고유 식별자를 제외·마스킹한다.

---

## ADR-008: 파서 수용과 전송 허용 분리, 전체 SHA-256 빌드 식별 필수 및 `public/` 무복사 원칙
- **상태**: 확정 (Adopted, 2026-12-30 · v2.8)
- **배경**: v2.7.1에서 구조·완전성만 통과한 미식별 합성 JSON(5/5)과 공개 기준의 71페이지 절단본·1비트 변형본이 `inspectImage`에서 `flashAllowed: true` 또는 문제 0건으로 통과할 수 있었고, 로컬 파일 선택 경로에서 원본 백도어 빌드(`runtime.bin`)의 암호문 게이트가 우회될 여지가 있었다.
- **결정**:
  1. `public/lib/tsl6-flash.js`의 `inspectImage()`에서 구조·완전성 파서 판정(`parseAllowed`, `pages`)과 실제 플래시 허용(`flashAllowed`)을 분리한다. `flashAllowed === true`는 `parseAllowed && buildStatus === "known"`(전체 SHA-256이 `KNOWN_IMAGES`와 일치)일 때만 부여한다.
  2. `public/app/pages/firmware.js`의 `isFlashableImage()`는 `flashAllowed === true`, `buildStatus === "known"`, `structureStatus === "ok"`, 그리고 `requiresPassphrase`인 원본 빌드의 `passphraseVerified === true`를 모든 경로(기본 버튼 `runFlash`, 자동 시작 `startAuto`, 복구 예약 `toggleRescue`, 예약 실행 `runArmedFlash`, 로컬 파일 선택 포함)에서 동일하게 강제한다.
  3. 확보한 공개 Secured 바이너리는 사용자 로컬 캐시(`~/.local/share/tsl6-webble/secured/<SHA-256>/runtime-nokey.bin`)에만 보관하고 `public/`에 복사·심볼릭 링크로 노출하지 않으며 외부 서버 자동 요청도 넣지 않는다.
  4. 전체 해시 일치는 빌드 식별 근거일 뿐 실기기 호환성·제조사 승인 근거가 아니므로 `compatibilityStatus`는 항상 `"unverified"`로 유지한다.
- **재검토 조건**: 사용자가 제조사 원본 `V4.1.60`/`V4.1.50` 등 신규 검증 빌드의 전체 SHA-256과 호환성 실측 근거를 확보해 `KNOWN_IMAGES`에 정식 등록하는 경우.

---

## ADR-009: 과거 요청·분할 알림 경계·재시도 쓰기 전 응답의 Prepare 오염 차단 (`PREPARE_AMBIGUOUS_RESPONSE`)
- **상태**: 확정 (Adopted, 2026-12-30 · v2.8 · ADR-002 확장)
- **배경**: TSL6 BLE 프로토콜의 `0x55` 프레임에는 요청 순번(sequence ID)이 없다. 동일 연결에서 요청 A가 타임아웃으로 종료된 뒤 별도 요청 B가 대기할 때 A의 지연 알림이 도착하거나, 요청 시작 전 수신된 분할 알림의 잔여 바이트가 새 요청 중에 완성되면 기존 `LinkBase.onFrame()`이 이를 요청 B의 정상 승인으로 오인해 `0x53`/`0x57`로 진행할 수 있었다.
- **결정**:
  1. `public/app/ble.js`의 `Decoder`는 각 바이트의 도착 시각을 추적해 프레임별 `firstByteMs`를 부여하고, `LinkBase`는 세션별 미해소 타임아웃(`_unresolvedTimeouts`)을 관리한다(`beginSession`/`endSession`에서 초기화).
  2. 동일 세션에 미해소 선행 타임아웃 요청이 있거나(`priorTimedOutRequestIds.length > 0`) 프레임 첫 바이트가 현재 요청 시작 이전(`framePredatedRequest`)이면 `ambiguous_prior_request`, 동일 요청 재시도 중 현재 시도 쓰기 완료 전에 도착하면 `prior_attempt_late_reply`로 분류하고 `flashPages()`에서 `PREPARE_AMBIGUOUS_RESPONSE`로 중단한다(`0x53`/`0x57` 각 0건).
  3. 선행 미해소 요청이 없는 깨끗한 세션에서 동일 논리 요청의 재시도 쓰기 완료 후 수신된 정상 응답은 기존 `tries: 3` 프로토콜 동작을 유지하되 `same_request_retry_attempt_ambiguous`와 `originProofLimit: "protocol_lacks_sequence_id"`를 명시적으로 기록한다.
- **재검토 조건**: 부트로더 프로토콜에 요청 상관 ID가 도입되거나, 실제 `V1.0.00` 부트로더의 `0x55` 처리 규칙이 위챗 OTA 원본 또는 `btsnoop_hci.log`로 확정되는 경우.

---

## ADR-010 · v2.9 · Prepare 응답의 수신 순서와 연결 경계

- **상태** 2026-12-30 검증용 사본에서 채택 및 맥 작업본 반영. ADR-002와 ADR-009를 보강한다.
- **근거** 같은 밀리초에 여러 이벤트가 들어오면 시각 비교만으로는 먼저 들어온 바이트를 판별하기 어렵다. 대기열에 있던 요청이 나중에 다른 연결에서 실행될 수도 있다. 합성 시험 11건 중 v2.8에서 5건을 재현했다.
- **결정** 디코더는 현재 연결에서 읽은 바이트 순서를 추적한다. Prepare의 응답 첫 바이트가 요청 시작 전이나 최종 조각 전달 전에 관측됐다면 승인으로 쓰지 않는다. 대기열 실행 전과 조각별 전후, 응답 처리 시점에 연결 세대를 대조한다. 시간 초과와 응답 귀속 불명은 화면에서 구분한다.
- **정상 대조군** 첫 시도에서 최종 조각을 전달하는 중에 통지 콜백이 먼저 오는 경우는 유지한다. 재시도 단계에서 정확한 송신 차수나 이전 요청과의 경계를 확정할 수 없는 경우는 기존 보수적 판정을 유지한다. 로컬 바이트 순서와 연결 세대는 장치가 보내는 요청 번호가 아니다.
- **재검토 조건** 동일한 부트 버전의 정상 거래를 입증하는 독립 근거로 구분할 수 있을 때 변경을 검토한다. 무응답, 동일 파일명, 해시 일치, 18바이트 길이만으로는 승인 조건을 바꾸지 않는다.

---

## ADR-011 · v2.10 · 로컬 캐시 검증 서빙(`GET /runtime-nokey.bin` 200/404/422) 및 H2 UA 테스트 분리

- **상태**: 확정 (Adopted, 2026-12-30 · v2.10 · ADR-008 확장)
- **배경**: `ADR-008`에 따라 `public/`에 배포 바이너리를 복사·노출하지 않으면서 로컬 Chrome에서 `Secured build → Load` 클릭 시 `HTTP 404`가 발생했고, 기존 `test/h2-ui.mjs`의 `update-cut-write-steps-down`은 Linux UA(`platformChunk()=240`)를 암묵 전제해 macOS Chrome(`180 <= cut=200`)에서 실패했다.
- **결정**:
  1. `scripts/dev-server.mjs`는 `127.0.0.1` 루프백 전용으로 `GET /runtime-nokey.bin` 요청 시 사용자 캐시 경로를 `lstat`+`O_NOFOLLOW`로 정규 파일 확인 후 `scripts/tsl6-webble__v2_8__verify_secured.mjs`의 `inspect()`·`EXPECTED`로 크기·인덱스·전체 SHA-256을 검증하고, 검증에 사용한 동일 바이트를 `HTTP 200`(`application/octet-stream`)으로 응답한다.
  2. 캐시 부재 시 `HTTP 404`, 캐시 손상·해시 불일치·디렉터리·심볼릭 링크 시 `HTTP 422`(본문 미전송)로 응답하며 타 빌드(`runtime.bin`)로 대체하거나 `public/`에 복사·외부 다운로드하지 않는다.
  3. `public/app/pages/firmware.js`와 `public/lib/tsl6-flash.js`는 정상 로딩(200), 캐시 없음(404), 캐시 손상(422)을 구분 표시하며, `Device compatibility: unverified`를 유지한다.
  4. `public/app/ble.js`의 `platformChunk()`는 변경하지 않고 `test/h2-ui.mjs`에서 Linux UA(`update-cut-write-steps-down`)와 macOS UA(`update-cut-write-mac-fits`)를 명시 분리해 50/50 통과를 유지한다.
- **재검토 조건**: 로컬 배포 방식이나 지원 빌드 매니페스트가 확장되거나, 실제 기기 호환성이 독립 근거로 확인되는 경우.

---

## ADR-012 · v2.11 · 위챗 OTA 실측 BLE 시퀀스 기록 및 비루팅 SysDump 한계·프로토콜 동결 유지

- **상태**: 확정 (Adopted, 2026-12-30 · v2.11 · ADR-002/009/010 보완)
- **배경**: 2026-12-30 위챗 `TSL模块` 미니프로그램 OTA 2회 독립 실측(Run #1 `19:05:55`–`19:06:25`, Run #2 `19:18:22`–`19:18:34`) 및 삼성 S25 Ultra(`SM-S938N`, 비루팅 One UI / Android 17) `*#9900#` SysDump ZIP 2종을 분석했다.
- **관측 사실**:
  1. 두 회차 모두 `MTU=247`·`FFF1` 알림 활성화 후 `21B`(53–57 ms 내 1×NOTIF) → `+60 ms` `21B`(88–113 ms 내 1×NOTIF) → `10 × 1,032 B`(각 5×NOTIF) → `11 × 22 B`(각 5×NOTIF) → `21B`(78–80 ms 내 1×NOTIF) 총 64 writes / 10,625 wire bytes 후 `status=19` 재부팅 및 `TSL6-BOOT` 재연결(Runtime 미전환)이 재현되었다.
  2. 공유 저장소에 펌웨어 파일이 남지 않았고, Logcat·`dumpstate.txt`에 위챗 HTTPS URL·응답 본문이 노출되지 않았으며, `persist.bluetooth.btsnooplogmode=full` 활성 상태에서도 `*#9900#` SysDump는 `btsnoop_hci.log`를 포함하지 않았고 `BTSNOOP_LOG_SUMMARY`/`PickENH`/`QCENH` 모두 ACL/ATT(`CID 0x0004`) 레코드가 0건이었다.
- **결정**:
  1. 비공개 앱 저장소(`/data/data`)·OS 제한·인증·암호화 우회 없이 확보 가능한 범위만 증거로 채택하며, 제조사 배포 원본(`V4.1.50`/`V4.1.60`)은 미확보로 유지한다.
  2. 위챗의 `21B` 첫 프레임 53–57 ms 응답과 WebBLE의 2026-12-28 알림 증가 0건 간 차이는 ATT 페이로드(쓰기 타입 `0x12`/`0x52`, `UID14` 바이트 등)가 미관측이므로 추론으로 단정하지 않으며, `tsl6-webble/`의 OTA 프로토콜·Prepare 승인 조건·UID 검증식은 동결 유지한다.
  3. 10 × 1,032 B + 11 × 22 B(10,625 B) 전송 후 `TSL6-BOOT` 복귀 현상 역시 ATT 페이로드 또는 독립 펌웨어 파일이 확보되기 전까지 원인 미확정으로 분류한다.
- **재검토 조건**: 합법적·정상 진단 경로(예: `adb bugreport` 또는 별도 BLE 패킷 캡처)로 ATT 계층 기록이나 제조사 배포 원본이 확보되는 경우.

---

## ADR-013 · v2.11.1 · 비루팅 S25 Ultra `adb bugreport` ATT 부재 확정 및 실측 해석 기준 엄격화

- **상태**: 확정 (Adopted, 2026-12-30 · v2.11.1 · ADR-012 보완)
- **배경**: `ADR-012` 재검토 조건에 따라 기존 HCI 스누프(`full`) 설정을 유지한 채 공식 `adb bugreport` 1회를 실행해 삼성 `*#9900#` SysDump와 비교하고, v2.11 실측 산출치와 해석을 감사했다.
- **관측 사실**:
  1. 공식 `adb bugreport`(`bugreport_20261230.zip`, CRC OK)는 삼성 `*#9900#` `dumpState`와 비-`/proc` 242개 항목이 메인 텍스트 파일명만 제외하고 100% 동일하며, `btsnoop_hci.log`/`.last`/`.cfa` 및 `FS/data/misc/bluetooth/logs/`가 모두 부재하고 `BTSNOOP_LOG_SUMMARY`(6,990건)·`PickENH`·`QCENH` 모두 ACL/ATT(`CID 0x0004`) = 0건이다.
  2. 두 회차 OTA 구간은 `BTA_GATTC_API_WRITE_EVT=64`, `bta_gattc_write=64`, `onWriteCharacteristic=64`, `BTA_GATTC_NOTIF_EVT=108`로 Android 스택 중복 집계 및 GATT 오류 재전송이 없다(앱 레벨 논리 재전송 여부는 ATT 부재로 미확정).
- **결정**:
  1. 비루팅 S25 Ultra의 정상 진단 경로(`*#9900#` SysDump 및 `adb bugreport`)로는 ATT 계층 BLE 패킷을 확보할 수 없음을 확정하고, 더 이상의 동일 기기 `bugreport`/SysDump 반복 수집을 중단한다.
  2. `GATT_SUCCESS (0x00)`는 Android GATT 쓰기 완료 상태일 뿐 MCU 플래시 기록 성공의 증거로 사용하지 않는다.
  3. `status=19`(`HCI_ERR_PEER_USER`, `Remote User Disconnected`)는 원격 기기의 연결 종료 요청 사실만 기록하며, 별도 증거 없이 "재부팅"으로 단정하지 않는다.
  4. 독립적인 BLE 패킷 근거(예: 별도 BLE 스니퍼 또는 ATT 스누프를 지원하는 환경)가 확보되기 전까지 OTA 프로토콜·Prepare 승인 조건·UID 검증식 동결을 유지한다.
- **재검토 조건**: 비루팅 S25 Ultra 진단 경로 외의 독립적·합법적 BLE 패킷 캡처 환경(예: 외장 BLE 스니퍼 등)에서 ATT 계층 기록이 확보되는 경우.

---

## ADR-014 · v2.11.2 · 더미 펌웨어 가설 재평가, 기존 보고서 해석 정정 및 v2.10.1 마무리

- **상태**: 확정 (Adopted, 2026-12-30 · v2.11.2 · ADR-012/013 정정 및 보완)
- **배경**: 원작자 `README.md`의 `Recover a module stuck in TSL6-BOOT` 절에 기록된 "일부 모듈 ID에 대한 제조사 서버의 `0x31` 필러 10페이지 더미 반환" 사례와 v2.11/v2.11.1 실측(`10 × 1,032 B` + `11 × 22 B` + `TSL6-BOOT` 복귀)을 재대조하고, 기존 보고서의 과잉 일반화를 바로잡으며 보류 중이던 `v2.10.1` BLE 연결 상태 수정 작업을 마무리했다.
- **결정**:
  1. **더미 펌웨어 가설의 지위**: 두 차례 위챗 OTA에서 관측된 `10 × 1,032 B` 대용량 그룹 수와 `TSL6-BOOT` 복귀 증상은 `README.md`의 10페이지 더미 사례와 높은 정합성을 보이나, 실제 페이로드 바이트(`0x31` 채움 여부)와 기존 문서에 없는 `11 × 22 B` 쓰기(및 매 블록 `5×NOTIF`)의 의미가 미확인이므로 **유력 가설로만 분류하고 확정하지 않는다**.
  2. **문제 분리**: 제조사 위챗 OTA 완료 후 `TSL6-BOOT` 잔류(서버 응답/이미지 계층 문제 가능성)와 2026-12-28 Chrome WebBLE의 `0x55` Prepare 무응답(클라이언트·BLE 전송·인증 계층 문제 가능성)은 **서로 독립적인 문제로 분리**해 추적한다.
  3. **해석 기준 정정 (`ADR-012`/`ADR-013` 보정)**:
     - `GATT_SUCCESS (0x00)`는 실제 펌웨어 플래시 기록 성공이 아니다.
     - `status=19`(`HCI_ERR_PEER_USER`)는 원격 종료 요청 사실만 증명하며 재부팅의 확정 증거로 사용하지 않는다.
     - BLE 와이어 전송량(10,625 B, 페이지당 1,032 B)과 순수 펌웨어 페이로드 크기(페이지당 1,024 B; 공개 72p 기준 페이로드 73,728 B / `.bin` 73,872 B / 와이어 74,304 B)를 엄격히 구분한다.
     - **과잉 일반화 정정**: 이번 S25 Ultra 수집본(`*#9900#` SysDump 및 `adb bugreport`)에 ATT 기록이 없었다는 사실은 **해당 기기·OS 빌드·수집본에 한정된 결과**이며, 모든 비루팅 환경에서 ATT 확보가 불가능하다는 일반화로 확대하지 않는다.
  4. **v2.10.1 마무리 및 프로토콜 동결 유지**: `ble.js`/`app.js`/`me.js`의 7종 연결 상태 모델·Bootloader 재시작 비활성화·Device 진단 표시를 최종 검증하고 포트 8080 서버를 수정본으로 재기동하되, OTA 프로토콜·Prepare 승인 조건·UID 검증식은 변경하지 않는다.
- **재검토 조건**: 실제 서버 응답(`fun=update`) 또는 ATT 계층 패킷 캡처로 `10 × 1,032 B` 및 `11 × 22 B` 페이로드가 직접 확인되거나, WebBLE `0x55` 무응답 원인이 독립 증거로 규명되는 경우.

---

## ADR-015 · 실기기 확정 · Bootloader `V1.0.00` 원본 `bytes[4..17]` `UID14` 적용 및 Secured 빌드 실기기 복구 완료

- **상태**: 확정 (Adopted, 2026-12-30 · 실기기 검증 완료 · `ADR-002`/`010`/`014` 재검토 조건 충족)
- **배경**: 2026-12-30 사용자 실기기(`TSL6-BOOT`, Bootloader `V1.0.00`, `boot[1] = 0x10`)에서 청크 분할 소거(`[21]` 단일 청크 무응답) 및 비파괴 `0x55` 프로브 실측을 수행했다.
- **실측 근거**:
  1. `raw bytes[4..17]` + `withResponse`: `REPLY 0x55 payload=00` (`96 ms`, `notifyDelta=1`, `chunks=1[21]`).
  2. `raw bytes[4..17]` + `withoutResponse`: `REPLY 0x55 payload=00` (`87 ms`, `notifyDelta=1`, `chunks=1[21]`).
  3. `permuted uid14 (id[4:12]+id[0:6])` + `withResponse` / `withoutResponse`: 모두 무응답 (`notifyDelta=0`).
  4. `raw bytes[4..17]` 적용 후 `runtime-nokey.bin`(72p Secured 빌드) 72/72 플래싱 → 자동 런타임 전환 → BLE 비밀번호(`1234`) 인증 및 정상 연결까지 실기기에서 최종 성공.
- **결정**:
  1. `public/app/pages/firmware.js`의 `resolveBootUid()`에서 `boot.length >= 18 && boot[1] === 0x10`(Bootloader `V1.0.00`)인 경우 `boot.slice(4, 18)`(원본 `bytes[4..17]`)을 `UID14`로 사용한다.
  2. `public/lib/tsl6-flash.js`의 `uid14()` 치환식(`id[4:12] + id[0:6]`) 및 Prepare 승인·무결성 검증 로직은 Bootloader `V1.2.00` 하위 호환과 안전성을 위해 변경하지 않는다.
  3. `runtime-nokey.bin`은 대상 Bootloader `V1.0.00` 실기기 1대에서 플래싱·부팅·BLE 인증까지 실측 성공했으나, 타 하드웨어 리비전 일반 보증은 아니므로 UI의 일반 호환성 보수 표시는 유지한다.
- **재검토 조건**: 다른 Bootloader 버전(`V1.1.00` 등)의 `UID14` 규칙이 추가 확인되거나, 임시 `Probe 0x55` UI 및 V1.0.00 전용 단위 테스트를 정식 릴리스 형태로 정리할 때.

---

## ADR-016 · 실차 확정 · 시트 제어 CAN `0x04F3` `DLC=4` 1바이트 패치 (`Prompt v1 + Seat 4B`)

- **상태**: 확정 (Adopted, 2026-12-31 · 실차 검증 완료)
- **배경**: 2020년식 Model 3 Long Range 차량 정식 업데이트 이후 June 2026 기반 `V1.0.00` 런타임(`Secured` / `Prompt build v1`)에서 도어·크랙션·글로브박스는 정상이었으나 시트 이동만 무반응이었다.
- **실측 및 역어셈블 근거**:
  1. 실차 `Data debug mode`(`0xC0`) 읽기 전용 캡처: 차량 CAN 버스에서 `0x04F3`이 `500 ms` 주기로 **`00 00 00 00` (`DLC = 4`)** 송출됨을 확인(36프레임 연속 동일 → 롤링 카운터/체크섬 없음).
  2. `runtime-prompt-v1.bin` RISC-V(RV32IMC) 역어셈블(`0xEEBE`–`0xEF1E`): 시트 송신 함수는 이미 `frame.data[0..3]` 4바이트(`7(sp)`–`10(sp)`)를 모두 채우고 있었으나, `0xEEC8`(Page 59, 파일 오프셋 `0xEF40`)에서 `8d 47`(`c.li a5, 3`)으로 **`DLC = 3`**만 설정하고 있었다.
  3. 원본(`runtime.bin`) vs `Secured`(`runtime-nokey.bin`) 3바이트 diff 대조로 이미지 레벨 트레일러 CRC/서명이 없음을 확인.
- **결정**:
  1. `runtime-prompt-v1.bin` 기반 `0xEEC8` 1바이트 패치(`8d 47` → `91 47`, `c.li a5, 4`, `DLC = 4`) 빌드(`runtime-prompt-v1-seat4b.bin`, `73,872 B`, `72p`, SHA-256 `a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8`)를 사용자 로컬 캐시(`~/.local/share/tsl6-webble/prompt-v1-seat4b/<sha>/`)에 보관하고, `public/lib/tsl6-flash.js`·`public/app/pages/firmware.js`·`scripts/dev-server.mjs`에 SHA-256 검증 빌드로 등록한다(`public/`에 바이너리 미복사 유지).
  2. 실차 플래싱 후 시트 이동 정상 동작 및 리메이크 Android 앱(`tsl6-remake`) 연동 제어까지 실사용 검증을 완료했다.
- **재검토 조건**: 향후 테슬라 차량 업데이트로 `0x04F3` ID·DLC·비트 레이아웃이 추가 변경되는 경우.
