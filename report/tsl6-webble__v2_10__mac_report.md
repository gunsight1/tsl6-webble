# tsl6-webble/ · v2.10 통합 작업 및 맥 검증 보고서

- **대상 프로젝트**: `tsl6-webble/` (`gunsight1/tsl6-webble`, 브랜치 `main`, 기준 커밋 `efaf5b1cbf57c1312a31b0f886d9050cc332d0d2`)
- **실행 환경**: macOS Apple Silicon · Node `v26.13.0` · Google Chrome `159.0.8154.113`
- **최신 WORKLOG ID**: `WB-210-04` (2026-12-30 KST)
- **보류 프로젝트**: `tsl-korean-companion/` (APK 프로젝트 무변경·보류 유지)
- **제약 준수**: Prepare 승인 조건·UID·OTA 프로토콜·`platformChunk()`·Original build 인증 조건 무변경, 실물 BLE·차량 연결 0회, 펌웨어 기록 0회, 제조사 API 호출 0회, `public/` 바이너리 복사·심볼릭 링크 0건, `git commit`/`push`/배포 미수행

---

## 1. 핵심 결과 요약

| 항목 | 결과 | 근거 |
|---|---|---|
| Secured build `HTTP 404` 해결 | **해결 (`HTTP 200`)** | `scripts/dev-server.mjs`에 로컬 전용 `GET /runtime-nokey.bin` 캐시 검증 서빙 추가 (`127.0.0.1` 전용, `public/` 무복사) |
| 기존 캐시 자동 로딩 | **성공** | `runtime-nokey.bin` (73,872 B, 72 pages, Payload 73,728 B, SHA-256 `7008bd0d...93af`) 파일 선택창 없이 자동 로딩 확인 |
| 실제 Chrome `Load` 검증 | **PASS (2/2 해상도)** | macOS Chrome `159.0.8154.113` 데스크톱(1280×960)·모바일(393×852) 모두 `HTTP 200`, `fileChooserOpened: 0`, `File acquisition: loaded`, `Build identification: known`, `Device compatibility: unverified`, `external: 0`, `ble: 0` |
| H2 UI 브라우저 테스트 | **50/50 PASS** | `update-cut-write-steps-down`(Linux UA, 240→180 강등) + 신규 `update-cut-write-mac-fits`(macOS UA, 180 첫 시도 완료) |
| Prepare 경계 테스트 | **11/11 PASS** | `test/tsl6-webble__v2_9__prepare.mjs` 전원 통과 |
| 오프라인 로그 분석 CLI | **구현·4/4 PASS** | `scripts/tsl6-webble__v2_10__observe.mjs`, `test/tsl6-webble__v2_10__observe.mjs` (구형 `log` + 신형 `diagnostics`, 중복 제거, 모순 탐지, 미관측 `"unobserved"`, 비식별) |
| 2026-12-28 실측 자료 추가 확보 | **미확보** | 12/28 17:17~17:32 KST 원본 WebBLE JSON 및 Android Bluetooth/GATT/HCI(`btsnoop_hci.log`) 로컬 부재(2차 분석 문서만 존재, 12/29 위챗 오류와 분리) |
| 실제 기기 복구 완료 여부 | **미확정 (미완료)** | 12/28 알림 증가 0건 원인, 부트 `V1.0.00` 정상 승인, Secured 빌드 실기기 호환성(`unverified`) 모두 미확정 |

---

## 2. 구현 내용 및 변경 파일

### 2.1 로컬 Secured 캐시 자동 서빙 및 UI 상태 구분 (§2)
- `scripts/dev-server.mjs`:
  - `scripts/tsl6-webble__v2_8__verify_secured.mjs`의 `EXPECTED`와 `inspect`를 재사용해 `readVerifiedSecuredCache()` 구현.
  - `lstat()` + `O_NOFOLLOW`로 디렉터리·심볼릭 링크를 차단하고, 크기(73,872 B)·인덱스(0~71)·전체 SHA-256(`7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af`)을 검증한 **동일 바이트 버퍼**로 `HTTP 200` (`application/octet-stream`, `Cache-Control: no-store`) 응답.
  - 캐시 부재 시 `HTTP 404`, 손상·해시 불일치·절단·동명 타 파일·디렉터리·심볼릭 링크 시 `HTTP 422`(바이너리 본문 미전송).
  - 서버 시작 시 콘솔에 `TSL6 WebBLE v2.10`과 Secured 캐시 검증 결과를 출력(`scripts/start-local-mac.sh` 버전 표기 갱신 및 실행 확인).
- `public/lib/tsl6-flash.js`: `fetchKnown()`에 `HTTP 422` → `LOCAL_CACHE_CORRUPT` 오류 코드 추가.
- `public/app/pages/firmware.js`: `loadBuild()`·`drawImage()`에서 정상 로딩(`HTTP 200`), 캐시 없음(`HTTP 404`), 캐시 손상(`HTTP 422`)을 명확히 구분 표시하며 `Device compatibility: unverified` 및 수동 파일 선택 UI를 유지. 정상 로딩 후 422/404 재로딩 시 이전 이미지와 예약을 즉시 제거.

### 2.2 기존 404 테스트 환경 분리 및 신규 캐시 스위트 (§3)
- `test/tsl6-webble__v2_7_1__regression.mjs`(`S1`) 및 `test/tsl6-webble__v2_9__browser.mjs`: 기존 404 검증 조건을 완화하지 않고, 서버 실행 시 캐시가 없는 임시 `HOME`을 주입해 404·수동 파일 선택 경로를 독립 유지.
- `test/tsl6-webble__v2_10__cache.mjs` (신규, **5/5 PASS**): `public/runtime-nokey.bin` 부재(파일·심볼릭 링크 모두 없음), 빈 `HOME` 404, 정상 캐시 200, 손상 캐시 5종(1비트 변형, 71p 절단, 동명 `runtime.bin`, 디렉터리, 심볼릭 링크) 422 본문 미전송, UI 200→422→404→수동 선택 전환 및 이전 상태/예약 제거, 외부 요청 0건·BLE 호출 0건 검증.
- `test/tsl6-webble__v2_10__browser_autoload.mjs` (신규, **2/2 해상도 PASS**): 실제 macOS Chrome에서 데스크톱(1280×960)·모바일(393×852) 양쪽 `Secured build → Load` 자동 로딩(`HTTP 200`, 파일 선택창 0회, `Device compatibility: unverified`, 스크린샷 캡처).

### 2.3 macOS H2 브라우저 테스트 수정 (§4)
- `public/app/ble.js`의 `platformChunk()`는 변경하지 않음.
- `test/h2-ui.mjs`:
  - `update-cut-write-steps-down`에 `LINUX_UA` 명시 → 초기 청크 `240` 확인 → `cut=200` 절단 발생 확인 → `180` 자동 강등 확인 → 재시도 성공 확인.
  - 신규 `update-cut-write-mac-fits`에 `MAC_UA` 명시 → 초기 청크 `180` 확인 → 첫 시도 완료 확인 → 추가 강등 없음(`180` 유지) 확인.
  - 결과: **50/50 PASS** (기존 49 + 신규 1).

### 2.4 오프라인 Prepare 로그 분석기 (§5)
- `scripts/tsl6-webble__v2_10__observe.mjs` (신규) 및 `test/tsl6-webble__v2_10__observe.mjs` (신규, **4/4 PASS**):
  - 구형 `log` 배열과 신형 `diagnostics`/`requests` 구조 모두 지원, 네트워크 호출 없음.
  - 세션 구분, 상태 조회 응답, Prepare 송신/응답, 시도별 경과 시간·세트별 중앙값·세트 간 차이(2026-12-28 기준 1세트 2073/2069/2071 중앙값 `2071ms` 누적 알림 `1/1/1`, 2세트 2137/2160/2158 중앙값 `2158ms` 누적 알림 `4/4/4`, 중앙값 차이 `87ms` — 전송 지연 검토 지표로 기록하되 원인으로 비확정), `rawNotifyBefore/After/Delta`, `writeOk`, `writeDurationMs`, `waitDurationMs`, `configuredChunk`, `chunkCount`, `decoderResult`, `lateResponse`, `disconnected`, 누락 필드 목록, 진단 모순 탐지 출력.
  - 미관측 값은 `"unobserved"`/`null` 유지(0으로 생성 금지), 짧은/긴 중복 내보내기 중복 합산 방지, 기기 ID·MAC·VIN·비밀번호·원시 패킷·개인 절대 경로 제외.

---

## 3. 2026-12-28 실측 자료 확보 여부 감사 (§6)

프로젝트(`tsl6-webble/`) 및 기존 TSL6 작업·증거 디렉터리를 읽기 전용으로 조사한 결과:

| 조사 대상 (`2026-12-28 17:17~17:32 KST`, 실패 구간 `17:21:52~59` / `17:30:57~31:04`) | 확보 여부 | 비고 |
|---|---|---|
| 원본 WebBLE JSON 내보내기 파일 | **미확보** | `docs/TSL6_Integrated_Evidence_v2_2.md`, `docs/TSL6_Evidence_v2_3.md`, `docs/TSL6_Prepare_Analysis_v2_6.md`에 2차 비식별 요약 수치(상태 4회, Prepare 6회, 2073/2069/2071ms·2137/2160/2158ms, 알림 1·4 고정)만 존재 |
| Android Bluetooth 진단 기록 / GATT 분석 원본 | **미확보** | 해당 날짜·세션의 원본 파일 부재 |
| Android HCI 캡처(`btsnoop_hci.log`) | **미확보** | 해당 날짜·세션의 HCI 캡처 부재 |
| 2026-12-29 위챗 OTA 네트워크 오류 기록 | **별도 분리** | 날짜(12/29)·앱(위챗 미니프로그램)·세션이 다르므로 12/28 Chrome WebBLE 기록과 혼용하지 않음 |

---

## 4. 전체 테스트 실행 결과 (15종 전원 PASS)

| # | 명령 | 결과 | 구분 |
|---|---|---|---|
| 1 | `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check` | **OK** | 캐시 검증 (오프라인) |
| 2 | `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs` | **4/4 PASS** | CLI 단위 |
| 3 | `node test/tsl6-webble__v2_8__image_paths.mjs` | **PASS** | 파서·해시 경로 |
| 4 | `node test/tsl6-webble__v2_8__regression.mjs` | **4/4 PASS** | 모의 DOM + 가짜 GATT |
| 5 | `node test/tsl6-webble__v2_7_1__regression.mjs` | **10/10 PASS** | 모의 DOM + 가짜 GATT (빈 HOME 404 분리) |
| 6 | `node --test test/tsl6-webble__v2_9__prepare.mjs` | **11/11 PASS** | Prepare 경계 (메모리 링크) |
| 7 | `node --test test/tsl6-webble__v2_10__cache.mjs` | **5/5 PASS** | v2.10 캐시 200/404/422 + UI |
| 8 | `node --test test/tsl6-webble__v2_10__observe.mjs` | **4/4 PASS** | v2.10 로그 분석 CLI |
| 9 | `node test/prepare-diagnostics-v26.mjs` | **8/8 PASS** | Mock V1.0.00 진단 |
| 10 | `node test/flash.mjs` | **13/13 PASS** (3 skip) | 단위 (`public/` 배포 `.bin` 3종 skip) |
| 11 | `node test/scrl.mjs` | **35/35 PASS** | 보드·엔진·캡처 프로토콜 |
| 12 | `node test/verify-serve.mjs` | **PASS** | 정적 서버 400 처리 |
| 13 | `CHROME=... PLAYWRIGHT_CORE=... node test/tsl6-webble__v2_9__browser.mjs` | **PASS (2/2 폭)** | 실제 macOS Chrome `159.0.8154.113` (빈 HOME 404 + 수동 선택) |
| 14 | `CHROME=... PLAYWRIGHT_CORE=... node test/tsl6-webble__v2_10__browser_autoload.mjs` | **PASS (2/2 폭)** | 실제 macOS Chrome `159.0.8154.113` (자동 로딩 `HTTP 200`, 파일 선택창 0회, 1280×960·393×852) |
| 15 | `CHROME=... PLAYWRIGHT_CORE=... node test/h2-ui.mjs` | **50/50 PASS** | 실제 macOS Chrome `159.0.8154.113` |

### 미실행 항목 및 사유
- `test/flash.mjs` 내 배포 전용 바이너리 3건(`public/runtime-nokey.bin` 등): `public/` 무복사 원칙으로 로컬 부재 → skip.
- `test/*-vendor.mjs`·`test/vendor-diff.mjs` (6종): 제조사 위챗 미니프로그램 원본 소스 부재로 미실행.
- 실물 `TSL6-BOOT` V1.0.00 연결, 실차 시험, 펌웨어 기록: 범위 외(미실행).

---

## 5. 로컬 서버 재기동 및 남은 미확정 사항

- **포트 8080 재기동**: 기존 포트 8080 리스너가 본 프로젝트의 구버전 `scripts/dev-server.mjs`(PID 72837)임을 확인 후 종료하고, `./scripts/start-local-mac.sh`로 v2.10 서버를 재기동했다.
  - 접속 URL: `http://127.0.0.1:8080/#firmware`
  - 시작 콘솔 확인: `TSL6 WebBLE v2.10 local server listening on http://127.0.0.1:8080` 및 `Secured cache status: OK (72 pages, 73872 bytes, sha256 7008bd0d...93af, compatibility: unverified)`
- **실제 기기 복구에 남은 미확정 사항**:
  1. 2026-12-28 실측에서 `0x55` Prepare 6회 동안 브라우저 알림 증가가 0건이었던 근본 원인(모듈 미처리 vs 응답 유실 vs ATT/GATT 계층 차이).
  2. 실물 부트로더 `V1.0.00`에서의 정상 Prepare 승인 여부.
  3. 공개 Secured 빌드(`7008bd0d...93af`)의 사용자 모듈·차량 호환성(`Device compatibility: unverified`) 및 `V4.1.60`·`V4.1.50` 제조사 원본 미확보.
