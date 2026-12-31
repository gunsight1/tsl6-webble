# tsl6-webble/ · v2.8 Secured 파일 확인, 정상 Prepare 검증, AI 인수인계 보고서

- **대상 저장소**: `gunsight1/tsl6-webble` (`tsl6-webble/`)
- **브랜치 / 기준 HEAD**: `main` @ `efaf5b1cbf57c1312a31b0f886d9050cc332d0d2` (`efaf5b1`)
- **최신 WORKLOG ID**: `WB-28-04` (2026-12-30 KST · macOS / Node `v26.13.0`)
- **보류 프로젝트**: `tsl-korean-companion/` (APK 개발·설치·분석 미진행)
- **범위 준수**: 실물 BLE 연결 0회, 실차 시험 0회, 제조사 API 호출 0회, 실제 펌웨어 바이트 기기 전송 0회, `git checkout`/`pull`/`reset`/`stash`/`commit`/`push`/배포 미수행, `public/` 바이너리 복사·심볼릭 링크 없음

---

## 0. 세 가지 핵심 질문에 대한 답변

| 질문 | 결과 | 근거 요약 |
|---|---|---|
| 1. 공개 Secured 파일을 맥에서 실제로 확보하고 앱의 파일 선택으로 동일한 빌드를 읽을 수 있는가? | **예 (확보·식별 확인; 호환성 미확인)** | `scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch` 및 `--check`로 `runtime-nokey.bin`(73,872 B, 72페이지, 인덱스 0~71, 전체 SHA-256 `7008bd0d...93af`)을 사용자 캐시(`~/.local/share/tsl6-webble/secured/<SHA-256>/runtime-nokey.bin`)에 확보·재검증. 로컬 기본 경로(`/runtime-nokey.bin`)는 계속 HTTP 404이며, 모의 DOM 파일 선택 경로(`firmware.js`)에서 원본 이름·변경된 이름 모두 `buildStatus: "known"`, `compatibilityStatus: "unverified"`로 식별됨(실제 브라우저 수동 클릭은 미실행). |
| 2. 불완전하거나 확인되지 않은 이미지, 과거 요청의 응답으로 전송이 시작되는 경로가 있는가? | **수정 전 존재 → 수정 후 차단 확인 (오프라인 검증)** | 수정 전 `cut71`(71페이지)·`bitflip`(1비트 변형)·5/5 합성 JSON이 `flashAllowed: true`였고, 파일 선택 시 `runtime.bin` 암호문 게이트 우회 경로 및 동일 연결에서 요청 A 타임아웃 후 요청 B에 A의 지연 알림이 섞이는 경로가 존재함. v2.8 수정 후 모든 비정상·미식별 입력과 과거 요청·분할 경계·재시도 쓰기 전 오염에서 `0x53` Start·`0x57` Page Write 각 **0건** 확인. |
| 3. 실제 부트 V1.0.00의 정상 Prepare 수신을 막는 앱 결함을 재현했는가? | **아니오 (미확정)** | 2026-12-28 실측(단일 연결 `0xA0` 4회 성공, `0x55` 6회 알림 증가 0건)을 유발하는 단일 세션 알림 누락 결함은 재현되지 않음. 실물 부트 V1.0.00 테스트는 미수행. |

---

## 1. 로컬 확보 및 로드 결과 (지시서 §1)

### 1.1 `SECURED_SHA` 대조 및 검증 도구 실행
- `public/lib/tsl6-flash.js`의 `SECURED_SHA`: `7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af` → 기준값과 **일치**.
- `node --version`: `v26.13.0`
- `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs`: **4/4 PASS** (오프라인, 외부 요청 차단 확인).
- `node scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch`: **성공** (`source: "public-https"`, `bytes: 73872`, `pages: 72`, `payloadBytes: 73728`, 전체 SHA-256 일치, `build: "secured"`, `compatibility: "unverified"`, `deviceIO: "none"`). 사용자 캐시 경로(`~/.local/share/tsl6-webble/secured/7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af/runtime-nokey.bin`)에 저장.
- `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check`: **성공** (`source: "cache"`, 오프라인 재검증 통과).
- 로컬 정적 서버(`scripts/dev-server.mjs`): `/runtime-nokey.bin`은 여전히 **HTTP 404** 유지(`public/`에 복사·심볼릭 링크하지 않음).
- 미확보 빌드: `V4.1.60`·`V4.1.50` 제조사 원본 및 `runtime-prompt.bin`/`runtime-prompt-v1.bin`은 로컬에 없음.

---

## 2. 파일 선택부터 전송 직전까지 입력별 대조 결과 (지시서 §2)

### 2.1 수정 전후 `test/tsl6-webble__v2_8__image_paths.mjs` 대조
- **수정 전 (v2.7.1 상태, 종료 코드 1)**: `cut71`(72,846 B)과 `bitflip`(73,872 B)에서 `fetchSecured`는 거부했으나, `inspectImage`가 `buildStatus: "unknown"`임에도 `flashAllowed: true`를 반환함.
- **수정 후 (v2.8 상태, 종료 코드 0)**: `match`만 `flashAllowed: true`, `cut71`·`bitflip`은 파서(`returnedPages: 71/72`, `problems: 0`)와 전송 허용(`flashAllowed: false`)이 분리됨.

### 2.2 전체 입력 대조표 (모의 DOM + 가짜 링크, 손상 대조군은 RAM 전용)

| 입력 | 파일명 | `fetchSecured` | `inspectImage` 구조/완전성 | `buildStatus` / 식별 | `compatibilityStatus` | `flashAllowed` / UI 버튼(`flash`/`auto`/`rescue`) | 4개 실행 함수 직접 호출 시 BLE 호출 수 |
|---|---|---|---|---|---|---|---|
| 정상 Secured 파일 (73,872 B) | `runtime-nokey.bin` | 통과 | `ok` / `binary_checked` (72p) | `known` (`secured`) | `unverified` | `true` / 활성 (로드만으로 호출 0건) | (실제 파일 바이트 미전송; UI 활성만 검증, 로드 호출 **0**) |
| 이름 변경 Secured 파일 (73,872 B) | `renamed-backup-copy.bin` | — | `ok` / `binary_checked` (72p) | `known` (`secured`) | `unverified` | `true` / 활성 (로드만으로 호출 0건) | (로드 호출 **0**) |
| 마지막 페이지 제거 사본 (72,846 B, RAM) | `runtime-nokey.bin` | **거부** (`BUILD_HASH_MISMATCH`) | `ok` / `binary_checked` (71p) | `unknown` | `unverified` | **`false` / 전체 비활성** | **0건** (`runFlash`/`startAuto`/`toggleRescue`/`runArmedFlash`) |
| 1비트 변형 사본 (73,872 B, RAM) | `runtime-nokey.bin` | **거부** (`BUILD_HASH_MISMATCH`) | `ok` / `binary_checked` (72p) | `unknown` | `unverified` | **`false` / 전체 비활성** | **0건** |
| 5/5 합성 JSON (`PageCount: 5`) | `synthetic_5_of_5.json` | — | `ok` / `complete` (5/5) | `unknown` | `unverified` | **`false` / 전체 비활성** | **0건** |
| 잘못된 HEX (`ZZ`) JSON | `bad_zz.json` | — | **예외 거부** (`invalid hex character`) | 미식별 | `unverified` | **거부 / 전체 비활성** | **0건** |
| 원본 백도어(`public/runtime.bin`)를 동일 이름으로 전달 (암호문 미입력) | `runtime-nokey.bin` | **거부** (`BUILD_HASH_MISMATCH`) | `ok` / `binary_checked` (72p) | `known` (`original`, `requiresPassphrase: true`) | `unverified` | UI `passphraseVerified: false` → **전체 비활성** | **0건** (모든 경로에서 암호문 게이트 유지) |
| 파일 취소(`oncancel`) / 404 전환 / 비동기 완료 순서 역전(느린 정상 로드 45ms → 빠른 변형 로드 1ms) | 혼합 | 오류 | 이전 이미지·예약 즉시 초기화 (`loadSeq` 토큰 폐기) | — | `unverified` | **전체 비활성** (예약 미복원) | **0건** |

> 검증 구분: 위 UI 표는 Node 모의 DOM(`test/tsl6-webble__v2_8__regression.mjs`, `test/tsl6-webble__v2_7_1__regression.mjs`) 결과이며, 실제 Chromium/Playwright 브라우저는 `playwright-core` 미설치로 미실행이다.

---

## 3. 정상 Prepare 응답 귀속 및 과거 응답 분리 결과 (지시서 §3)

실제 `WebLink` + 가짜 GATT 특성 + 가상 시계 + 합성 이미지(`makeBin(2)` / `makeSyntheticFirmware72`)로 검증한 결과:

| 시나리오 | 진단 귀속(`txOriginAttribution`) 및 근거 필드 | Prepare 판정 | `0x53` Start 호출 | `0x57` Page 호출 |
|---|---|---|---:|---:|
| 정상 대조군 (20B/240B, 정상·조기·2분할 알림) | `single_attempt_same_request`, `contaminatedByPriorRequest: false` | **성공** (기존 `[0x55, 0x53, 0x57..., 0x45]` 유지) | 정상 진행 | 정상 진행 |
| 동일 요청 정상 재시도 (1회차 유실 → 2회차 쓰기 완료 후 응답 / 2,150ms 사례) | `same_request_retry_attempt_ambiguous`, `originProofLimit: "protocol_lacks_sequence_id"`, `receivedDuringAttempt: 2`, `priorTimedOutAttempts: [1]` | 기존 `tries: 3` 재시도 의미 유지 + 출처 차수 미확정 경고 (일괄 거부하지 않음) | 정상 진행 | 정상 진행 |
| **동일 연결 과거 요청 오염**: 요청 A 타임아웃 종료 → 별도 요청 B 대기 중 A의 지연 `55 00` 도착 | `ambiguous_prior_request`, `contaminatedByPriorRequest: true`, `priorTimedOutRequestIds: [1]`, `originProofLimit: "protocol_lacks_sequence_id"` | **중단** (`PREPARE_AMBIGUOUS_RESPONSE`) | **0** | **0** |
| **알림 분할 경계 오염**: 요청 B 시작 전 앞 3바이트 도착 → 요청 B 대기 중 뒤 바이트 도착 | `ambiguous_prior_request`, `framePredatedRequest: true` (`firstByteMs < startedAtMs`) | **중단** (`PREPARE_AMBIGUOUS_RESPONSE`) | **0** | **0** |
| **재시도 쓰기 완료 전 지연 누출**: 1회차 타임아웃 → 2회차 쓰기 미완료 중 1회차 지연 응답 도착 | `prior_attempt_late_reply`, `contaminatedByPriorAttempt: true`, `writeCompletedBeforeReply: false` | **중단** (`PREPARE_AMBIGUOUS_RESPONSE`) | **0** | **0** |
| 기본 3회 + 6,190ms 지연 응답 | `lateResponse: true`, `lateDelayAfterFinalTimeoutMs: 190`, `lateDelayAfterFirstTimeoutMs: 4190`, `txOriginAttribution: "ambiguous_after_retry"` | **중단** (`PREPARE_LATE_RESPONSE`, 소급 성공 없음) | **0** | **0** |
| 무응답(`TEST-02` vs `TEST-03`) / 거절(`0x01`) / 손상(체크섬) / 연결 종료 / 종료 후 알림 | `PREPARE_TIMEOUT`(`unobserved`) / `PREPARE_REJECTED` / `PREPARE_INVALID_RESPONSE` / `BLE_DISCONNECTED` | **중단** (내부 처리 여부 비추정) | **0** | **0** |
| 요청 A 타임아웃 후 **재연결**(`dropLink` → `reconnect`, 세션 2) | 구 특성 알림 무시(`rawCount: 0`), 신 세션 `_unresolvedTimeouts`·`decoder`·`_lateTrackers` 초기화, 요청 B `single_attempt_same_request` | **정상 성공** | 정상 진행 | 정상 진행 |

> 한계 명시: `id`·`sessionId`는 로컬 추적용 내부 번호일 뿐이며, TSL6 와이어 프레임에 요청 순번이 없으므로(`originProofLimit: "protocol_lacks_sequence_id"`) 원격 응답의 와이어 수준 출처를 내부 순번으로 입증했다고 주장하지 않는다.

---

## 4. 변경된 파일 및 주요 함수 목록 (재검증용 상대 경로)

| 구분 | 저장소 상대 경로 | 주요 변경 함수 / 항목 |
|---|---|---|
| 수정 | `public/lib/tsl6-flash.js` | `FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE`, `ORIGINAL_SHA`, `BUILD_IDS_BY_SHA`, `inspectImage()`(`parseAllowed`/`flashAllowed`/`buildId`/`requiresPassphrase` 분리), `flashPages()`(과거 요청·분할 경계·재시도 쓰기 전 오염 중단) |
| 수정 | `public/app/ble.js` | `Decoder.reset()`/`Decoder.feed()`(`bufTimes`, `firstByteMs`, `lastByteMs`), `LinkBase._unresolvedTimeouts`/`_recordUnresolvedTimeout()`/`_consumeUnresolvedTimeout()`, `LinkBase.onFrame()`, `LinkBase.request()`(4종 귀속 분류 및 `originProofLimit`), `sanitizeDiagnosticsExport()` |
| 수정 | `public/app/pages/firmware.js` | `isFlashableImage()`(`buildStatus === "known"`, `requiresPassphrase` 전 경로 검증), `accept()`, `loadBuild()`, `BUILDS.original.fetch()`, `runFlash()`, `startAuto()`, `toggleRescue()`, `runArmedFlash()`(export 및 동일 가드), `drawImage()` |
| 수정 | `public/app/pages/log.js` | `buildDiagnosticsExport()` (v2.7.1 변경 보존, `sanitizeDiagnosticsExport()` 경유로 v2.8 필드 자동 반영·비밀값/원시 본문 제외) |
| 신규 | `scripts/tsl6-webble__v2_8__verify_secured.mjs` | 공개 Secured 파일 검증·로컬 캐시 도구 (키트 병합) |
| 신규 | `test/tsl6-webble__v2_8__verify_secured.test.mjs` | 검증 도구 단위 테스트 4건 (키트 병합) |
| 신규 | `test/tsl6-webble__v2_8__image_paths.mjs` | `fetchSecured` vs `inspectImage` 대조 관찰 (키트 병합) |
| 신규 | `test/tsl6-webble__v2_8__regression.mjs` | v2.8 §2·§3 오프라인 회귀 스위트 4건 (`V28-1`~`V28-4`) |
| 수정 | `test/tsl6-webble__v2_7_1__regression.mjs` | v2.8 §2 미식별 빌드 차단 및 귀속 상태명 정합성 반영 (`10/10 PASS`) |
| 신규/갱신 | `AGENTS.md`, `docs/HANDOFF.md`, `docs/WORKLOG.md`, `docs/DECISIONS.md`, `report/tsl6-webble__v2_8__preflight.md`, `report/tsl6-webble__v2_8__firmware_prepare_report.md` | 인수인계 체계 병합, ADR-008/ADR-009 추가, `WB-28-01`~`WB-28-04` 기록 |

---

## 5. 실행한 테스트 명령과 결과 (미실행 구분)

### 5.1 실행 통과 (전체 9개 명령 / 합산 생략 제외)

| 검증 유형 | 명령 | 결과 | 비고 |
|---|---|---|---|
| CLI 도구 단위 테스트 | `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs` | **4/4 PASS** | 오프라인 |
| 공개 Secured 확보 | `node scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch` | **OK** | 고정 HTTPS 1회, 73,872 B, SHA-256 일치 |
| 오프라인 캐시 재검증 | `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check` | **OK** | 네트워크 0회 |
| 파서·해시 경로 대조 | `node test/tsl6-webble__v2_8__image_paths.mjs` | **PASS** (exit 0) | `match` 허용, `cut71`/`bitflip` `flashAllowed: false` |
| 모의 DOM + 가짜 GATT 회귀 | `node test/tsl6-webble__v2_8__regression.mjs` | **4/4 PASS** | `V28-1`~`V28-4`, `NETWORK_DISABLED` |
| 모의 DOM + 가짜 GATT 회귀 | `node test/tsl6-webble__v2_7_1__regression.mjs` | **10/10 PASS** | `S1`~`S3.7` |
| Mock 상태 머신 진단 | `node test/prepare-diagnostics-v26.mjs` | **8/8 PASS** | `TEST-01`~`TEST-08` |
| 단위 테스트 | `node test/flash.mjs` | **13/13 PASS** (3 skip) | `public/` 배포 전용 `.bin` 3종 미존재로 skip(통과 합산 제외) |
| 단위 테스트 | `node test/scrl.mjs` | **35/35 PASS** | 기존 보드/엔진/캡처 프로토콜 |
| 정적 서버 검증 | `node test/verify-serve.mjs` | **PASS** | `scripts/serve.mjs` 400 응답 및 유지 |

### 5.2 미실행 테스트 및 사유
- `test/h2-ui.mjs`: `playwright-core` 미설치(오프라인 제약으로 외부 패키지 미설치) → **실제 브라우저 UI 검증 미실행**.
- `test/gauge-vendor.mjs`, `test/live-vendor.mjs`, `test/rgb-vendor.mjs`, `test/status-vendor.mjs`, `test/tables-vendor.mjs`, `test/vendor-diff.mjs`: 제조사 위챗 미니프로그램 원본 소스 부재로 미실행.
- `test/flash.mjs` 내 `public/runtime-nokey.bin`, `public/runtime-prompt.bin`, `public/runtime-prompt-v1.bin` 3건: `public/` 무복사 원칙 및 로컬 부재로 자동 skip.
- 실물 `TSL6-BOOT` V1.0.00 / 실차 Web Bluetooth 시험: 범위 외(미실행).

---

## 6. 미확정 사항 및 최종 필수 답변

### 남은 미확정 사항
1. 2026-12-28 실측에서 부트 `V1.0.00`(18B 상태 응답)이 `0x55` 6회 동안 알림을 전혀 보내지 않은 원인(모듈 미처리 vs 응답 유실 vs ATT/GATT 계층 차이).
2. 공개 Secured 빌드(`7008bd0d...93af`)가 사용자 기기의 부트로더 `V1.0.00` 및 차량 하드웨어와 실제로 호환되는지 여부(`compatibilityStatus: "unverified"`).
3. 실제 브라우저(macOS/Android Chrome) UI에서의 수동 파일 선택·표시 확인(모의 DOM만 통과).

### 최종 질문 1: 12월 28일 실측 알림 수 증가 0건을 이번 작업으로 설명했는가?
**아니오 (설명하지 못함 / 미확정).**
- 12월 28일 실측은 단일 BLE 연결에서 상태 조회(`0xA0`) 4회가 정상 응답(18B)했고 `0x55` Prepare 6회(240B·20B)에서 브라우저 누적 알림이 1과 4로 고정(알림 증가 0건)된 현상이다.
- v2.8에서 수정한 항목은 (a) 미식별·변조·원본 백도어 이미지의 전송/예약 차단, (b) 과거 요청 타임아웃·분할 경계·재시도 쓰기 전 응답의 오염 차단이다. 이는 **잘못된 이미지 전송 및 지연 알림 오인 방지**이며, 단일 활성 세션에서 알림 자체가 0건이었던 실측 원인과는 별개다.

### 최종 질문 2: 실제 모듈에서 정상 Prepare 응답 수신이 입증됐는가?
**아니오 (미입증).**
- 이번 검증은 오프라인 도구, 모의 DOM, 가짜 GATT 특성, 가상 시계, 합성 데이터로만 수행했다. 실물 부트 `V1.0.00` 모듈 연결·Prepare 수신·펌웨어 기록은 0회이며, 실물 복구 성공이나 실패 원인을 확정할 수 없다.
