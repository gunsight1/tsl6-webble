# TSL6 v2.3 · 기존 실험 재현과 위챗 OTA 근거 확인

## 1. 새로 확인된 사실과 미확인 사항

- 기준 저장소 WebBLE 포크(`<webble-repo>`)는 커밋 `49bb4ee`(`49bb4ee4ffbf13c0017ad96e011c065461aca783`, 로컬 변경 없음)로 유지되어 있으며(배포 웹앱의 날짜 표기만으로 소스 일치를 가정하지 않음), v2.2 보고서와 오프라인 스크립트 2종을 외부 통신·실기기 호출 없음으로 검증해 재사용했고 위챗 원본·사용자 다운로드 원본·복구 검증 펌웨어는 미확보 상태임(`runtime.bin` 참조 샘플, 브라우저 로드 `runtime-nokey.bin`, 위챗 수신 파일은 각각 별도 구분).
- 실제 화면(`firmware.js`) 오프라인 검증에서 전체 페이지 수 정보가 없는 1페이지 JSON, 동일 길이(`2,052`자) 비정상 문자 포함 HEX, 1자 초과 홀수 길이(`2,053`자) HEX가 모두 `Image OK`로 표시되며 쓰기 버튼이 활성화됨을 새로 확인함(1자 부족 홀수 길이 `2,051`자만 파서가 끝 1자를 절단한 뒤 길이 불일치로 화면에서 거부).
- 무수정 `WebLink`(`ble.js`) 가짜 전송 실험에서 누적 알림 4건 이후 수신된 헤더 불일치·절단 알림이나 로그 억제 프레임은 개별 알림 로그가 생략되고 쓰기 호출 수·완료 시각도 기록되지 않아, 기존 로그만으로 쓰기 예외·알림 없음·미해석 알림을 완전히 식별할 수 없음을 확인함.
- 2026-12-28 세션 실기기 로그에서 연결 시점부터 두 시도의 첫 준비 요청까지 `288.549초`·`833.589초`, 직전 상태 응답부터는 `288.514초`·`185.298초`가 경과했고(전원 투입·부트 진입 시각 및 청크별 쓰기 완료 시각은 미확인), 상태 조회 4회 응답 뒤 준비 요청 6회(경고까지 경과 `2073/2069/2071ms`, `2137/2160/2158ms`) 동안 알림 카운터는 1·4에서 변하지 않았으며 후속 시작·페이지 기록·종료 로그는 0건임.
- 위챗의 `V4.1.60`→`V4.1.50` 버전 표기·성공 문구·재부팅 후 `TSL6-BOOT` 복귀와 WebBLE의 `Bootloader V1.0.00` 표기는 서로 별개이며, 위챗 OTA 원본과 당시 서버 응답이 없으므로 준비 단계 무응답의 원인(모듈 실제 수신 여부·응답 누락 위치 포함)은 **미확정**으로 유지함.

---

## 2. 위챗 원본 호출 근거 및 성공 표시의 의미

미확보

---

## 3. 오프라인 재현 결과 및 가상 전송 진단 로그 개선안

### 3.1 네 가지 사례 오프라인 재현 표

모든 사례는 원본 저장소 무수정 상태에서 외부 통신·실기기 호출 없이 합성 데이터와 가짜 전송 계층·최소 DOM 환경으로만 수행했다. `실행 성공`은 테스트 스크립트 실행 완료 여부, `제품 동작 판정`은 실제 소스의 결함 재현 여부, `수정 완료`는 원본 프로젝트 반영 여부를 각각 구분해 표기한다.

| 사례 | 세부 시나리오 및 근거 스크립트 | 파서·로직 및 실제 화면 관측 요약 | 구조 검사 / 전체 분량 / 기기 호환성 | 실행 성공 | 제품 동작 판정 | 수정 완료 |
|---|---|---|---|---|---|---|
| **1. 무응답과 명시적 오류** | **(a) 무응답(시간 초과)** vs **(b) 명시적 거부 응답** (`run_ble_regression.mjs` 재사용·인용) | 무응답은 3회 재시도 후 `0x55 prepare failed (reply none). Wrong module ID, or not in boot mode`, 명시적 거부는 1회 후 `0x55 prepare failed (reply 01). Wrong module ID, or not in boot mode`를 출력함. 두 경우 모두 후속 시작·페이지 기록·종료 호출은 **모두 0회**이나, 무응답에도 ID 오류를 단정하는 동일 문구가 붙음 | 해당 없음 (전송 제어 계층) | 성공 | **결함 재현** (무응답·명시적 거부 원인 문구 혼용) | 미수정 |
| **2. 기기 교체** | 가상 기기 A 연결 후 가상 기기 B로 교체 (`run_ble_regression.mjs` 재사용·인용) | 실제 `app.js` + `firmware.js`에서 기기 B 연결 시 상단 연결 부제목(`.li-sub`)은 기기 B를 표시하나 입력창(`[data-id=fw-modid]`, `F.modId`)은 기기 A의 이전 ID를 그대로 유지함. **단, 2026-12-28 사용자 장애는 단일 연결 세션이므로 이 결함과 분리됨** | 해당 없음 (UI 세션 상태) | 성공 | **결함 재현** (기기 교체 시 이전 입력 잔류) | 미수정 |
| **3. 불완전한 JSON** | **(a) 전체 수 72 선언, 0번 페이지만 제공** (`run_archive_file_tests.mjs` 인용 + `run_v2_3_repro_and_diag.mjs` 실제 UI 신규 검증) | `parseImage`가 1페이지를 반환하고 `inspectImage` 문제 목록이 비어 있으며, 실제 `firmware.js` 화면(`[data-id=fw-image]`)이 `Image OK`를 표시하고 쓰기 버튼(`[data-id=fw-flash]`)이 활성화됨 | 구조 검사: 통과(오통과)<br>전체 분량: **불완전 (1/72)**<br>기기 호환성: **미확인** | 성공 | **결함 재현** (선언된 전체 수 미검증) | 미수정 |
| **3. 불완전한 JSON** | **(b) 전체 수 정보 없음, 0번 페이지만 제공** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | 전체 수 메타데이터가 전혀 없는 1페이지 JSON에서도 `parseImage`가 1페이지를 반환하고, 실제 `firmware.js` 화면이 `Image OK`를 표시하며 쓰기 버튼이 활성화됨 | 구조 검사: 통과(단일 페이지)<br>전체 분량: **완전성 미확인**<br>기기 호환성: **미확인** | 성공 | **결함 재현** (완전성 미확인 자료를 정상 표시) | 미수정 |
| **3. 불완전한 JSON** | **(c) 완전한 합성 대조군 (72/72)** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | `parseImage`가 72페이지를 반환하고 `inspectImage` 문제 없음, 실제 `firmware.js` 화면이 `Image OK` 표시 및 쓰기 버튼 활성화 | 구조 검사: 통과<br>전체 분량: **완전 (72/72)**<br>기기 호환성: **미확인** | 성공 | 정상 (대조군) | 해당 없음 |
| **4. 잘못된 HEX** | **(a) 정상 대조군 (`2,052`자)** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | 파서 반환: `1,026B` 정상 배열 / 실제 화면: `Image OK`, 쓰기 버튼 활성화 | 구조 검사: 통과<br>전체 분량: 완전성 미확인(1p 대조)<br>기기 호환성: **미확인** | 성공 | 정상 (대조군) | 해당 없음 |
| **4. 잘못된 HEX** | **(b) 동일 길이 비정상 문자 포함 (`2,052`자)** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | 파서 반환: 예외 없이 `1,026B` 반환(비정상 8글자 구간이 0값 4바이트로 침묵 치환) / 실제 화면: `Image OK`, 쓰기 버튼 활성화 | 구조 검사: 통과(오통과)<br>전체 분량: 완전성 미확인<br>기기 호환성: **미확인** | 성공 | **결함 재현** (파서·화면 모두 오통과) | 미수정 |
| **4. 잘못된 HEX** | **(c) 홀수 길이 (`2,051`자, 1자 부족)** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | 파서 반환: 예외 없이 끝 1자를 절단해 `1,025B` 반환 / 실제 화면: `REJECTED: page 0: 1025 bytes, expected 1026`, 쓰기 버튼 비활성화 | 구조 검사: 거부(페이지 길이 불일치)<br>전체 분량: 거부<br>기기 호환성: **미확인** | 성공 | **결함 재현** (파서 홀수 미검출; 화면은 길이 차이로 간접 차단) | 미수정 |
| **4. 잘못된 HEX** | **(d) 홀수 길이 (`2,053`자, 1자 초과)** (`run_v2_3_repro_and_diag.mjs` 신규 검증) | 파서 반환: 예외 없이 끝 1자를 절단해 `1,026B` 반환 / 실제 화면: `Image OK`, 쓰기 버튼 활성화 | 구조 검사: 통과(오통과)<br>전체 분량: 완전성 미확인<br>기기 호환성: **미확인** | 성공 | **결함 재현** (파서·화면 모두 오통과) | 미수정 |

- **무응답 문구 대안 (`<webble-repo>/public/lib/tsl6-flash.js`)**:
  - 무응답(`r === null`): `"준비 요청 응답 시간 초과(응답 없음). 연결 상태, BLE 쓰기 방식, 부트로더 호환성 또는 업데이트 허용 시간 창을 확인하세요."`
  - 명시적 거부 응답(`r !== null`이며 거부 코드 반환): `"부트로더가 준비 요청을 거부했습니다(거부 코드 수신). 모듈 ID 또는 부트 모드 상태를 확인하세요."`

### 3.2 가상 전송 계층 진단 실험 및 최소 진단 로그 개선안

무수정 `WebLink`(`<webble-repo>/public/app/ble.js`)에 가짜 GATT 특성 객체를 연결해 4가지 전송 상황을 재현한 결과는 다음과 같다.

| 시나리오 | 가상 전송 조건 | 기존 `ble.js` 로그 관측 | 기존 로그만으로 식별 가능 여부 | 실행 성공 | 제품 동작 판정 | 수정 완료 |
|---|---|---|---|---|---|---|
| **쓰기 완료 + 정상 응답 (`DIAG-1`)** | 쓰기 Promise 성공, 유효 응답 알림 1건 수신 | 전송 로그, 초기 알림 크기 로그(누적 3건 이하만), 수신 로그 기록 | **부분 식별** (쓰기 완료 시각·호출 수 미기록) | 성공 | 정상(기본 로그) | 미수정 |
| **쓰기 예외 (`DIAG-2a` / `DIAG-2b`)** | `240B` 쓰기 예외 후 `20B` 강등(`2a`) / `20B`에서도 즉시 예외(`2b`) | `2a`는 `write failed ... 240 -> 20` 경고 후 재전송; `2b`는 전송 로그 직후 예외 종료(`no reply` 없음) | **부분 식별** (청크별 호출 수·실패 지점 미기록, `tx`가 쓰기 전 선기록됨) | 성공 | **결함 재현** (쓰기 호출·실패 계측 부족) | 미수정 |
| **쓰기 완료 + 실제 알림 없음 (`DIAG-3`)** | 누적 알림 4건 이후 쓰기 성공, 알림 0건 (`tries=3`) | 3회 모두 `no reply (try a/3; notifications so far: 4)` 출력 | **부분 식별** (`tries > 1`이면 누적치 정지로 추정 가능하나 `tries === 1`이면 경고 자체가 생략됨) | 성공 | **결함 재현** (단일 시도 무응답 및 쓰기 완료 구분 부재) | 미수정 |
| **쓰기 완료 + 알림 수신·미해석 (`DIAG-4a`/`4b`/`4c`)** | 누적 알림 4건 이후 (a) 체크섬 불량, (b) 헤더 불일치·절단, (c) 로그 억제·비일치 프레임 수신 | (a)는 체크섬 경고 출력; **(b)와 (c)는 누적 알림 4건 이상에서 `rawCount <= 3` 제한으로 개별 알림 로그가 전혀 남지 않고** `notifications so far` 숫자만 `5, 6, 7`로 증가해 서로 구분 불가 | **식별 불가** ((b)·(c) 무구분, `tries === 1`이면 알림 수신 사실 자체 누락) | 성공 | **결함 재현** (누적 4건 이후 미해석 알림 로그 누락) | 미수정 |

#### 최소 진단 로그 예시 (외부 관측 전용, 6개 항목만 기록 · 원본 미적용)

```text
# 쓰기 완료 + 정상 응답 (DIAG-1)
try=1 | t_ms=1 | writes=1 | last_write=ok | notify_delta=1 | parsed_replies=1

# 쓰기 예외 후 20B 강등·무응답 (DIAG-2a)
try=1 | t_ms=660 | writes=3 | last_write=ok | notify_delta=0 | parsed_replies=0

# 쓰기 예외 즉시 실패 (DIAG-2b)
try=1 | t_ms=0 | writes=1 | last_write=fail | notify_delta=0 | parsed_replies=0

# 쓰기 완료 + 실제 알림 없음 (DIAG-3)
try=1 | t_ms=47 | writes=1 | last_write=ok | notify_delta=0 | parsed_replies=0
try=2 | t_ms=93 | writes=1 | last_write=ok | notify_delta=0 | parsed_replies=0
try=3 | t_ms=139 | writes=1 | last_write=ok | notify_delta=0 | parsed_replies=0

# 쓰기 완료 + 알림 수신되었으나 미해석 (DIAG-4a / 4b / 4c 공통 식별)
try=1 | t_ms=45 | writes=1 | last_write=ok | notify_delta=1 | parsed_replies=0
try=2 | t_ms=93 | writes=1 | last_write=ok | notify_delta=1 | parsed_replies=0
try=3 | t_ms=138 | writes=1 | last_write=ok | notify_delta=1 | parsed_replies=0
```

위 6개 항목만으로 `last_write=fail`(쓰기 예외), `last_write=ok & notify_delta=0`(알림 없음), `last_write=ok & notify_delta>0 & parsed_replies=0`(알림 수신·미해석), `last_write=ok & parsed_replies>=1`(정상 해석) 네 상태가 중복 없이 분리된다.

### 3.3 재현 명령, 상대 경로, 스크립트 SHA-256 및 합성 파일 보존 위치

| 구분 | 상대 경로 | 실행 명령 및 상태 | SHA-256 |
|---|---|---|---|
| v2.2 BLE 회귀 스크립트 | `<offline-work-dir>/v2_2_offline_tests/run_ble_regression.mjs` | `node <offline-work-dir>/v2_2_offline_tests/run_ble_regression.mjs` *(v2.2 검증 결과 인용, 중복 실행 생략)* | `40883E3C9FCEFCD370D43673C1DAB9F023AC47C674D6310A2C915F73B7C61F6B` |
| v2.2 파일·보관 검증 스크립트 | `<offline-work-dir>/v2_2_offline_tests/run_archive_file_tests.mjs` | `node <offline-work-dir>/v2_2_offline_tests/run_archive_file_tests.mjs` *(v2.2 검증 결과 인용, 중복 실행 생략)* | `0310A1CD21EC3CB9116DA3B41C6CCCA6DCA4A16DC756AA57C003B45C588AF950` |
| v2.3 UI·진단 실험 스크립트 | `<offline-work-dir>/v2_3_offline_tests/run_v2_3_repro_and_diag.mjs` | `node <offline-work-dir>/v2_3_offline_tests/run_v2_3_repro_and_diag.mjs` *(신규 실행 완료)* | `68B089720B682788F54ADEFD1CD253CA45946A760C62448D8680A98277D580CE` |
| 보존된 합성 테스트 파일 (7종) | `<offline-work-dir>/v2_3_offline_tests/fixtures/` | `SYNTHETIC_complete_72p.json`, `SYNTHETIC_partial_p0_declared72.json`, `SYNTHETIC_partial_p0_no_total.json`, `SYNTHETIC_hex_control_2052.json`, `SYNTHETIC_hex_badchars_2052.json`, `SYNTHETIC_hex_odd_2051.json`, `SYNTHETIC_hex_odd_2053.json` | 별도 작업 폴더에 보존 완료 |

---

## 4. 즉시 수정 가능한 진단·파일 검증 문제와 복구에 필요한 추가 자료

### 4.1 프로토콜 변경 없이 지금 별도로 고칠 수 있는 문제

1. **준비 실패 오류 문구 분리 (`<webble-repo>/public/lib/tsl6-flash.js`)**: 무응답(`reply none`)과 명시적 거부 응답의 오류 메시지를 분리해, 무응답만으로 모듈 ID 오류를 단정하지 않도록 수정.
2. **기기 교체 시 이전 입력 정리 (`<webble-repo>/public/app/pages/firmware.js`)**: 연결 해제 또는 새 기기 부트 상태 수신 시 이전 세션의 `F.modId`를 초기화·갱신해 상단 기기 표시와 입력값 불일치 방지.
3. **JSON 완전성 및 HEX 파싱 엄격화 (`<webble-repo>/public/lib/tsl6-flash.js`, `firmware.js`)**:
   - 16진수 문자열의 홀수 길이와 비정상 문자를 파서 단계에서 즉시 거부(끝문자 절단 및 0값 침묵 치환 차단).
   - JSON에 전체 페이지 수 메타데이터가 있으면 실제 페이지 수와 일치하지 않을 때 거부하고, 전체 수 정보가 없으면 `Image OK` 대신 `완전성 미확인`으로 분리 표기하며, 모든 파일 검사 화면에서 `기기 호환성: 미확인`을 별도로 고정 표시.
4. **최소 6개 항목 진단 로깅 도입 (`<webble-repo>/public/app/ble.js`, `pages/log.js`)**: 시도 번호, 상대 시각, 쓰기 호출 수, 마지막 쓰기 성공·실패, 알림 수 변화, 해석된 응답 개수를 누적 알림 수와 무관하게 기록하고 민감정보를 제외한 내보내기 지원.

### 4.2 복구 자체에 필요한 추가 자료 한 가지

- **읽기 가능한 위챗 미니프로그램 OTA 원본 코드**(`wxapkg-safe/` 내 OTA 모듈·내 정보 페이지·BLE 통신 모듈 또는 통합 `app-service.js`): 이 자료가 확보되어야만 위챗의 준비 단계 전송 규칙, 서버 응답 해석 방식, 성공 표시 조건을 WebBLE와 직접 대조해 복구 가능 여부를 판단할 수 있다. 이 자료가 확보되기 전에는 동일한 정적 조사를 반복하거나 시험 삼아 실기기 재시도를 수행하지 않는다.
