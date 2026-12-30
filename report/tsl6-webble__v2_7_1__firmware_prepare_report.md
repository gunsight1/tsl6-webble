# tsl6-webble/ · v2.7.1 펌웨어 파일 검증 및 정상 Prepare 응답 처리 보고서

- **대상 프로젝트**: `tsl6-webble/` (`~/side_project/tsl6-webble/`)
- **원격 저장소**: `https://github.com/gunsight1/tsl6-webble.git`
- **검토 기준 커밋**: `efaf5b1cbf57c1312a31b0f886d9050cc332d0d2` (`efaf5b1`)
- **작업 일시**: 2026-12-30
- **보류 프로젝트**: `tsl-korean-companion/` (APK 개발·설치·분석 미진행, 파일 무변경)
- **제약 준수**: 오프라인 전용 검증, 실차/실물 BLE 연결 0회, 제조사 API 호출 0회, 펌웨어 다운로드·쓰기 0회, `git commit`/`push`/`reset`/강제 체크아웃/배포 미수행, 바이너리·기기 식별정보 저장소 추가 없음

---

## 0. 핵심 요약

| 항목 | 결과 | 근거 요약 |
|---|---|---|
| 맥 로컬 기본 파일(`public/runtime-nokey.bin`) 로드 가능 여부 | **불가 (`HTTP 404`)** | 로컬 `public/`에는 추적 파일 `public/runtime.bin`(73,872 B, 참조 덤프) 1개만 존재. `runtime-nokey.bin`·`runtime-prompt.bin`·`runtime-prompt-v1.bin`은 추적·미추적 모두 부재. |
| 불완전·비정상 파일 거부 여부 | **거부 확인 (통과)** | 부분 JSON(1/72), 비정상 HEX(`ZZ`, 1p·72p 대조군), 홀수 길이(2,053/2,051자, 1p·72p 대조군), 중복·누락·역순 인덱스, 총 페이지 수 미선언 JSON 모두 거부 및 플래시/예약 차단 확인. |
| 기존 실기기 로그의 알림 수 증가 0건 설명 가능 여부 | **설명 불가 (미확정)** | 이번 수정은 파일 검증·404 UI·재시도 지연 진단·재연결 격리·로그 비식별화 개선이며, 단일 활성 세션에서 `WebLink`가 정상 알림을 누락시키는 결함은 재현되지 않음. |
| 실제 모듈에서 정상 Prepare 응답 수신 확인 여부 | **미확인 (오프라인만 수행)** | 모든 검증은 루프백 정적 서버, 가상 시계, 가짜 GATT 특성, 합성 데이터로만 수행. 실물 복구 완료로 판정할 수 없음. |

---

## 1. 작업 전 Git 감사 및 변경 파일 목록

### 1.1 Git 상태 감사 (`efaf5b1` 기준)
- 작업 경로 / Git 루트: `~/side_project/tsl6-webble`
- `HEAD`: `efaf5b1cbf57c1312a31b0f886d9050cc332d0d2`
- 원격: `origin https://github.com/gunsight1/tsl6-webble.git`
- 기존 로컬 미추적 파일(보존): `.DS_Store`, `prompt/tsl6-webble__v2_7_1__firmware_prepare_prompt.md` (기존 `docs/`에서 `prompt/`로 정리)
- `public/runtime.bin` 무변경 유지 확인.

### 1.2 수정 및 추가된 파일

| 구분 | 파일 | 주요 변경 내용 |
|---|---|---|
| 수정 | `public/lib/tsl6-flash.js` | 엄격한 JSON/HEX 문자열 사전 검증(`parseHexPage`, `extractDeclaredTotal`, `parseImageWithMeta`), 인덱스 중복·누락·역순 검사, 5개 축 분리 상태 반환(`fileStatus`, `buildStatus`, `structureStatus`, `completenessStatus`, `compatibilityStatus: "unverified"`, `flashAllowed`), `LOCAL_FILE_MISSING`/`BUILD_HASH_MISMATCH` 오류 코드, `flashPages`의 `onPrepareOk` 콜백 및 마지막/첫 타임아웃 기준 지연 시간 분리·출처 불명확 경고 기록 |
| 수정 | `public/app/ble.js` | 세션 수명주기(`beginSession`/`endSession`), `request()` 타이머 해제, 재시도 중 수신 시 `txOriginAttribution`/`receivedDuringAttempt`/`receivedAtMs`/`priorTimedOutAttempts`/`replyMatchedAfterPriorTimeout`/`writeCompletedBeforeReply` 기록, 단일 요청 통합 지연 추적기(`lateDelayAfterFirstTimeoutMs` + `lateDelayAfterFinalTimeoutMs`), `WebLink` 재연결 시 기존 `characteristicvaluechanged` 리스너 해제(`_detachNotify`), `dropLink()`/`retire()` 시 `decoder.buf`·`_lateTrackers`·`waiters` 정리, 외부 내보내기용 `sanitizeDiagnosticsExport()` 추가 |
| 수정 | `public/app/pages/firmware.js` | `isFlashableImage()` 가드, `loadSeq` 경합·취소 처리 및 `disarm()` 타이머 정리, `HTTP 404` 기본 파일 부재 시 원인 명시 + `Choose local file` 유도(타 빌드 자동 대체·파일명 변경 로드 금지), 5개 축 상태 분리 표시, Prepare 확인 영역(`[data-id=fw-prepare-status]`)과 펌웨어 기록 영역(`[data-id=fw-msg]`) 분리, 유효 파일→오류/누락 파일 전환 시 이전 이미지·자동/복구 예약 완전 초기화 |
| 수정 | `public/app/pages/log.js` | `buildDiagnosticsExport()` 추가 및 진단 JSON 내보내기를 `sanitizeDiagnosticsExport()` 경유로 통일(기기 ID·MAC·VIN·비밀번호·원시 송수신 본문 제외, 미관측 항목 `"unobserved"` 표기) |
| 추가 | `test/tsl6-webble__v2_7_1__regression.mjs` | v2.7.1 오프라인 회귀 스위트 10개 시나리오 (`S1`, `S2.1`, `S2.2`, `S3.1`~`S3.7`) |
| 추가 | `report/tsl6-webble__v2_7_1__firmware_prepare_report.md` | 본 보고서 (`docs/` 설계 문서, `prompt/` 지시 프롬프트, `report/` 수행 결과로 분리) |

---

## 2. 로컬 펌웨어 로드 경로 확인 (요구사항 1)

### 2.1 맥 로컬 파일 존재 여부 및 `scripts/dev-server.mjs` 응답 대조
`public/` 디렉터리(추적·미추적 전체)와 루프백 정적 서버(`scripts/dev-server.mjs`, `127.0.0.1`) 응답 확인 결과:

| URL 경로 | 로컬 파일 존재 여부 | HTTP 상태 | 비고 |
|---|---|---|---|
| `/` | 존재 (`public/index.html`) | `200` | 웹앱 진입점 |
| `/app/pages/firmware.js` | 존재 (`public/app/pages/firmware.js`) | `200` | 펌웨어 페이지 스크립트 |
| `/runtime.bin` | **존재** (`public/runtime.bin`, 73,872 B) | `200` | 2026년 6월 제조사 참조 덤프(백도어 포함, 암호문 게이트 유지). **`V4.1.60`·`V4.1.50` 원본 아님** |
| `/runtime-nokey.bin` | **없음** | `404` | 기본 Secured build 참조 경로 (`SECURED_URL`) |
| `/runtime-prompt.bin` | **없음** | `404` | Prompt build 참조 경로 (`PROMPT_URL`) |
| `/runtime-prompt-v1.bin` | **없음** | `404` | Prompt build v1 참조 경로 (`PROMPT_V1_URL`) |

### 2.2 구현 및 보존 사항
- 기본 Secured build 로드 시 `HTTP 404`가 발생하면 `LOCAL_FILE_MISSING` 코드로 원인을 명시하고, 기존 파일 선택 UI를 여는 `Choose local file` 버튼을 활성화한다.
- 다른 빌드(`public/runtime.bin` 등)로 자동 대체하거나 파일명을 바꿔 불러오지 않는다.
- 기존 빌드별 **전체 SHA-256 대조**(`BUILD_HASH_MISMATCH` 시 거부)와 `runtime.bin` 암호문 게이트(`origPassOk`)를 그대로 유지했다.
- 화면과 검사 결과에서 **파일 확보 여부**, **빌드 식별 결과**, **파일 구조**, **전체 분량(완전성)**, **실제 기기 호환성(`unverified`)**, **Prepare 응답**, **펌웨어 기록**을 각각 분리 표시한다. 파일명이나 해시 접두사만으로 버전·호환성을 확정하지 않으며, 저장소 참조 덤프(`public/runtime.bin`)와 미확보 `V4.1.60`/`V4.1.50` 원본을 명확히 구분한다.

---

## 3. 불완전·비정상 파일 검증 수정 (요구사항 2)

> 참고: 아래 수정 전 재현은 공개 포크 `efaf5b1`의 `inspectImage()`에 합성 데이터를 입력해 확인한 파서 결함이며, 현재 실기기에서 실제로 잘못된 이미지가 쓰였다는 뜻은 아니다.

### 3.1 변경 전후 비교

| 시험 사례 | 변경 전 (`efaf5b1`) | 변경 후 (v2.7.1) | 전송/예약 영향 |
|---|---|---|---|
| `PageCount: 72`인데 0번 페이지만 제공한 JSON | `problems: []` (정상 판정) | `completenessStatus: "incomplete"`, `missing pages (71/72): 1-71`, `flashAllowed: false`, `pages: null` | 플래시·자동시작·복구예약 차단 |
| 0번 페이지 HEX 중간 `ZZ` (1페이지 JSON) | `problems: []` (`parseInt("ZZ",16)->NaN->0`) | 숫자 변환 전 문자열 검증에서 `invalid hex character` 예외 거부 | 차단 |
| 0번 페이지 HEX 중간 `ZZ` (정확한 72페이지 대조군) | `problems: []` (정상 판정) | `invalid hex character` 예외 거부 | 차단 |
| 정상 HEX + 1글자 추가 2,053자 (1페이지 JSON) | `problems: []` (끝 1글자 묵시적 절단) | `length 2053, expected 2052` 예외 거부 | 차단 |
| 정상 HEX + 1글자 추가 2,053자 (정확한 72페이지 대조군) | `problems: []` (정상 판정) | `length 2053, expected 2052` 예외 거부 | 차단 |
| 홀수 2,051자 / 비문자열(`12345`) / half-bad(`0g`) | 미검증 또는 `0` 치환 | 모두 변환 전 문자열 정규식·길이 검사로 거부 | 차단 |
| 인덱스 중복·역순·누락 (`[0,0]`, `[1,0]`, `[0,2]`) | 중복/누락 일부 미탐지 | `duplicate or conflicting page index`, `page index ... != expected`, `missing pages` 거부 | 차단 |
| 선언된 총 페이지 수 없는 JSON (1p 및 72p) | `problems: []` (정상 판정) | `completenessStatus: "unverified"`, `flashAllowed: false`, `pages: null` | 차단 |
| 72페이지가 아닌 정상 선언 JSON (`PageCount: 5`, 5/5) | 정상 처리 | `completenessStatus: "complete"`, `compatibilityStatus: "unverified"`, `flashAllowed: true` (72페이지 고정 가정 배제) | 파일 구조·완전성만 통과, 기기 호환성은 `unverified` 유지 |
| 정상 72/72 JSON 및 `public/runtime.bin` | 정상 처리 | `structureStatus: "ok"`, `compatibilityStatus: "unverified"` (`runtime.bin`은 `buildStatus: "known"`) | 기존 정상 회귀 유지 |
| 정상 파일 로드+예약 후 잘못된 파일 또는 404 빌드로 전환 | 이전 상태 잔존 위험 | `clearImage()` + `disarm()`으로 이전 이미지·자동/복구 예약 즉시 삭제, BLE 호출 0건 | 후속 전송 0건 |

---

## 4. 정상 Prepare 응답 처리 검증 및 수정 (요구사항 3)

### 4.1 수정 전 재현 결함과 변경 후 결과 비교 (진단 결과 vs 전송 결과 분리)

| 시나리오 | 변경 전 (`efaf5b1`) 진단 결과 | 변경 후 (v2.7.1) 진단 결과 | 전송 결과 (변경 후) |
|---|---|---|---|
| **기본 3회 Prepare (`2000ms×3+300ms`)**, 1회차 요청에만 `2,150ms` 뒤 응답 | 2회차 대기 중 도착한 응답을 2회차 정상 응답으로만 기록 (`lateResponse: false`, 출처 표기 없음) | `receivedDuringAttempt: 2`, `priorTimedOutAttempts: [1]`, `replyMatchedAfterPriorTimeout: true`, `txOriginAttribution: "ambiguous_after_retry"`, UI에 출처 미확정 경고 표시 | 기존 프로토콜 재시도 성공 조건 유지 (`0x55` 수신 시 정상 흐름 진행). 1회 대조군은 `PREPARE_LATE_RESPONSE` 실패 (`+150ms`), `0x53`/`0x57` **0건** |
| **기본 3회 Prepare**, 1회차 요청에만 `6,190ms` 뒤 응답 | 첫 타임아웃 기준 `lateDelayAfterTimeoutMs: 4190`만 보고(마지막 타임아웃 기준 누락) | `lateDelayAfterFinalTimeoutMs: 190`과 `lateDelayAfterFirstTimeoutMs: 4190` 모두 기록, `txOriginAttribution: "ambiguous_after_retry"` | `PREPARE_LATE_RESPONSE` 실패 유지(소급 성공 불가), `0x53` **0건**, `0x57` **0건** |
| **처리 후 응답 유실(`TEST-02`) vs 미처리(`TEST-03`)** | 둘 다 `PREPARE_TIMEOUT` | 둘 다 `PREPARE_TIMEOUT`, `txOriginAttribution: "unobserved"` (앱이 내부 처리 여부를 추정하지 않음) | 둘 다 중단, `0x53` **0건**, `0x57` **0건** |
| **실제 `WebLink` + 가짜 GATT (20B & 240B)** — 정상 / 쓰기 완료 전 조기 응답 / 2분할 알림 | 기존 테스트에 `WebLink` 이벤트 경로 미포함 | `rawNotifyDelta`(2분할 시 `2`), `writeCompletedBeforeReply`(조기 도착 시 `false`, 정상 시 `true`), `decoderResult: "matched"` 정확 기록; UI에서 `Prepare (0x55): OK`와 `Firmware write: Done` 분리 표시 | 기존 정상 순서 `[0x55, 0x53, 0x57, 0x57, 0x45]` 유지 |
| **실제 `WebLink` + 가짜 GATT** — 무응답 / 거절(`0x01`) / 체크섬 손상 / 연결 종료 / 종료 후 도착 알림 | 연결 종료 후 알림·세션 경계 미격리 | 각각 `PREPARE_TIMEOUT`, `PREPARE_REJECTED`, `PREPARE_INVALID_RESPONSE`, `BLE_DISCONNECTED` 분류; 연결 종료 후 도착 알림은 무시; UI에 `Prepare (0x55): FAILED (...) — firmware write not started` 표시 | 모든 실패 모드에서 `0x53` **0건**, `0x57` **0건** |
| **`WebLink` 재연결 (동일 특성 객체 반환)** | `attach()`가 `characteristicvaluechanged` 리스너를 중복 등록(`listeners.size === 2`, 1회 알림이 `rawCount += 2`); `dropLink()` 후 `decoder.buf`(2B)·`_lateTrackers`(1건) 잔존 | `_detachNotify()`로 기존 리스너 해제 후 1개만 유지(`listeners.size === 1`, `rawCount === 1`), `dropLink()`/`beginSession()`에서 `decoder.buf`·`_lateTrackers` 초기화, 이전 세션 지연 추적기 비발화 | 재연결 후 중복 계수 및 세션 간 오염 해소 |
| **`WebLink` 재연결 (새 특성 객체 반환) 및 `retire()`** | 이전 특성 리스너 미해제, `retire()` 시 `w.disconnected` 미설정 | 이전 특성 리스너 제거(`c1.listeners.size === 0`), 구 특성 알림 무시, `retire()` 시 대기 객체 `disconnected = true` 및 `null` 해소 | 세션 경계 완전 격리 |

### 4.2 외부 진단 JSON 내보내기 비식별화 (`buildDiagnosticsExport` / `sanitizeDiagnosticsExport`)
- 제외 항목: 기기 ID, 기기명/MAC, 모듈 ID, VIN, BLE 비밀번호, 원시 TX/RX payload hex(`replyPayloadHex`, `unexpectedPayloads`, `latePayloadHex`).
- 기존 로그에 없는 값은 `null` 대신 `"unobserved"`로 표기한다.
- 예시(합성 테스트 출력 구조, 민감정보 및 원시 본문 없음):

```json
{
  "schema": "tsl6-prepare-diagnostics-v2.7.1",
  "exportedAt": "2026-12-30T...",
  "rawNotificationCount": 2,
  "requests": [
    {
      "id": 1,
      "cmdHex": "0xA0",
      "frameLength": 6,
      "timeoutMs": 3000,
      "maxTries": 1,
      "outcome": "ok",
      "errorCode": "unobserved",
      "txOriginAttribution": "single_attempt_tx",
      "receivedDuringAttempt": 1,
      "lateResponse": false,
      "lateResponseMs": "unobserved",
      "lateDelayAfterFirstTimeoutMs": "unobserved",
      "lateDelayAfterFinalTimeoutMs": "unobserved",
      "attempts": [
        {
          "attempt": 1,
          "writeOk": true,
          "rawNotifyDelta": 1,
          "decoderResult": "matched",
          "writeCompletedBeforeReply": true,
          "replyPayloadLength": 76
        }
      ]
    }
  ]
}
```

---

## 5. 테스트 실행 결과 및 미실행 테스트

### 5.1 실행 통과한 오프라인 테스트 스위트

| 테스트 파일 | 결과 | 범위 |
|---|---|---|
| `node test/tsl6-webble__v2_7_1__regression.mjs` | **10/10 PASS** | `S1` 로컬 서버 200/404·SHA-256·`runtime.bin` 회귀; `S2.1` 독립 JSON/HEX 검증(1p·72p 대조군·비72·인덱스·미선언); `S2.2` `firmware.js` 404/정상/오류/정상→오류 전환 UI 차단; `S3.1` 기본 3회 2,150ms 재시도 출처 불명확 및 1회 대조군; `S3.2` 6,190ms 마지막/첫 타임아웃 지연 분리; `S3.3` `TEST-02` vs `TEST-03` 비추정; `S3.4` 실제 `WebLink` 20B/240B 정상·조기·분할·실패 4종·종료 후 알림; `S3.5` `WebLink` 재연결 동일/신규 특성 격리; `S3.6` 진단 JSON 비식별화; `S3.7` `firmware.js` UI Prepare vs 펌웨어 기록 분리 표시 |
| `node test/prepare-diagnostics-v26.mjs` | **8/8 PASS** | 기존 v2.6 진단 시나리오 `TEST-01`~`TEST-08` 및 오류 코드 6종·진단 필드 회귀 |
| `node test/flash.mjs` | **13/13 PASS** (3 skip) | `uid14`, 부트/재시작 인자, 이미지 검증, `flashPages` 정상/거부/청크 폴백, `reconnectFast`, 암호문 게이트, `public/runtime.bin` 검증 (배포 전용 `.bin` 3종 로컬 부재로 자동 skip) |
| `node test/scrl.mjs` | **35/35 PASS** | 기존 보드/엔진/캡처 프로토콜 회귀 |
| `node test/verify-serve.mjs` | **PASS** | `scripts/serve.mjs` 잘못된 경로 400 응답 및 지속 서비스 확인 |

### 5.2 실행하지 못한 테스트 및 사유

| 테스트 파일 / 항목 | 미실행 사유 |
|---|---|
| `test/h2-ui.mjs` | `playwright-core` 패키지가 로컬 환경에 설치되어 있지 않으며, 오프라인/무변경 제약으로 외부 패키지 설치를 수행하지 않음 |
| `test/gauge-vendor.mjs`, `test/live-vendor.mjs`, `test/rgb-vendor.mjs`, `test/status-vendor.mjs`, `test/tables-vendor.mjs`, `test/vendor-diff.mjs` | 제조사 위챗 미니프로그램 원본 소스 디렉터리가 로컬 환경에 부재 |
| `test/flash.mjs` 내 `runtime-nokey.bin`, `runtime-prompt.bin`, `runtime-prompt-v1.bin` 검사 (3건) | 배포 전용 빌드 바이너리가 Git 저장소 및 맥 로컬 `public/`에 존재하지 않아 테스트 스크립트가 자동 skip |

---

## 6. 남은 불확실성 (미해결 항목)

1. **실제 `TSL6-BOOT` 모듈(V1.0.00)이 2026-12-28 당시 `0x55` Prepare에 무응답했던 근본 원인 미확정**:
   - 모듈 내부에서 `0x55` 프레임을 처리하지 않았는지(미수신/파서 거부/조건 불충족), 처리 후 응답 알림을 송신하지 않았는지, 혹은 BLE 링크/OS GATT 계층에서 알림이 유실되었는지는 현재 자료(웹앱 로그 및 오프라인 모의실험)만으로 확정할 수 없다.
2. **실제 모듈용 유효 펌웨어 원본(`V4.1.60`/`V4.1.50` 또는 Secured build `runtime-nokey.bin`) 로컬 미확보**:
   - 로컬에는 참조 덤프 `public/runtime.bin`만 있으며, 해당 이미지가 사용자 실기기(`V1.0.00` 부트로더)와 호환되는지는 검증되지 않았다(`compatibilityStatus: "unverified"`).
3. **실물 BLE 기기에서의 v2.7.1 코드 미검증**:
   - 브라우저 실제 Web Bluetooth 스택(Android Chrome/macOS Chrome) 및 실물 `TSL6-BOOT` 모듈에 대한 연결·Prepare 응답 수신·플래싱 검증은 수행되지 않았다.

---

## 7. 필수 최종 질문에 대한 근거 기반 답변

### Q1. 기존 실기기 로그의 알림 수 증가 0건을 이번 결함으로 설명할 수 있는가?
**아니오. 설명할 수 없다 (미확정).**

- **근거 1 (기존 실기기 로그의 단일 세션 특성)**: 2026-12-28 실측 로그(v2.6 이전)에서는 **동일한 BLE 연결 세션** 안에서 `0xA0` 상태 조회가 4회 모두 정상 응답을 수신한 반면, `0x55` Prepare 요청은 240B·20B 설정 각 3회(총 6회) 모두 브라우저 누적 알림 수가 1과 4로 고정되어 알림 증가량이 0건이었다.
- **근거 2 (이번 수정 결함과의 비관련성)**: 이번에 발견·수정한 결함은 (a) 로컬 기본 파일 404 안내, (b) 불완전/비정상 JSON 파서 검증, (c) 다회 재시도 후 지연 응답의 출처 표기 및 마지막 타임아웃 기준 지연 시간 추가(진단 개선), (d) **재연결 시** `WebLink` 리스너 중복 등록 및 잔존 버퍼/지연 추적기 정리, (e) 외부 진단 로그 비식별화이다. 재연결 시 중복 리스너 결함은 알림이 2배로 계수되는 문제이지 단일 활성 세션에서 알림을 0건으로 떨어뜨리는 결함이 아니다.
- **근거 3 (실제 `WebLink` 이벤트 경로 확인)**: 실제 `WebLink`에 가짜 GATT 특성을 연결해 20B·240B 모두 정상 알림, 쓰기 API 완료 전 조기 도착 알림, 2분할 알림을 주입한 결과 모든 경우 `rawNotifyDelta`가 정상 증가하며 프레임을 수신·매칭했다.
- **결론**: 따라서 12월 28일 실기기 로그의 알림 수 증가 0건은 이번 웹앱 결함으로 설명되지 않으며, 실제 원인은 **미확정** 상태로 남는다.

### Q2. 실제 모듈에서 정상 Prepare 응답 수신을 확인했는가?
**아니오. 확인하지 못했다 (미확인).**

- **근거**: 이번 작업은 오프라인 환경에서 루프백 정적 서버, 가상 시계, 가짜 GATT 특성, `BootV100MockLink`, 합성 JSON/바이너리 데이터만 사용해 수행되었다. 실차·실물 `TSL6-BOOT` 모듈 연결, 제조사 API 호출, 펌웨어 다운로드·기록은 0회이며, 실제 하드웨어에서 정상 `0x55` Prepare 응답 수신이나 복구 통과를 입증하지 못했다. 따라서 이번 작업은 **파일 검증 강화, 재연결 격리 수정, Prepare 진단 개선 및 오프라인 회귀 검증 완료**로 보고하며, 실기기 복구 완료로 판정하지 않는다.
