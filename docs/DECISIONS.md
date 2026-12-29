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
