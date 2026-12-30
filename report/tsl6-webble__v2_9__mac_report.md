# tsl6-webble/ · v2.9 맥 반영 및 오프라인·브라우저 검증 보고서

- **대상 프로젝트**: `tsl6-webble/` (`gunsight1/tsl6-webble`, 브랜치 `main`, 기준 커밋 `efaf5b1cbf57c1312a31b0f886d9050cc332d0d2`)
- **실행 환경**: macOS (Apple Silicon) · Node `v26.13.0` · Google Chrome `159.0.8154.113` (저장소 외부 임시 폴더 `playwright-core` 경유 헤드리스 자동 실행)
- **최신 WORKLOG ID**: `WB-29-06` (2026-12-30 KST)
- **보류 프로젝트**: `tsl-korean-companion/` (APK 개발·설치·분석 미진행)
- **제약 준수**: 기존 v2.8(`WB-28-04`) 미커밋 변경 보존, `git checkout`/`pull`/`stash`/`reset`/`commit`/`push`/배포 미수행, 실물 BLE·실차 연결 0회, 제조사 API 호출 0회, 펌웨어 기록 0회, `public/` 바이너리 복사·노출 없음

---

## 1. 인계 키트 무결성 및 패치 적용 결과

저장소 외부 디렉터리에 `tsl6-webble__v2_9__handoff_20261230.zip`을 해제해 검증하고 증분 패치를 적용했다.

- `shasum -a 256 -c SHA256SUMS`: **34/34 OK**
- `patch/tsl6-webble__v2_8_to_v2_9.patch` SHA-256: `37b962bfa52f17dd21dd5274bc3954a4c697ba916e52520c5250b416dd3745ca` (`MANIFEST.md` 일치)
- `git apply --check` → 성공, `git apply` → 충돌 없이 적용 완료.
- 적용 전 4개 파일과 적용 후 6개 파일 모두 `MANIFEST.md` 기준 SHA-256과 **바이트 단위 100% 일치**:

| 저장소 상대 경로 | 적용 후 SHA-256 (`MANIFEST.md` 대조) | 상태 |
|---|---|---|
| `public/app/ble.js` | `c7e476c812d13f3a48f40a26311ea799f1fb92158d9ae987b2d30d960cb70583` | 일치 |
| `public/app/pages/firmware.js` | `bb5a9ea8748b2262afe26d7b5a1e0dcfdbed5040355d4955494497ac2f9d759c` | 일치 |
| `public/lib/tsl6-flash.js` | `bacba26e6406f9d790b4c89f6d3345812eb6504ae20a94516fd993d618272509` | 일치 |
| `scripts/dev-server.mjs` | `677f5bf39f639ea95117711497c56d64bfe01482071a44cdc155240c40922fed` | 일치 |
| `test/tsl6-webble__v2_9__prepare.mjs` | `f0e1483c1e78427175319888c4e660cc23a36d3fdee1796f7739c6d065cab700` | 일치 (신규) |
| `test/tsl6-webble__v2_9__browser.mjs` | `fa797962be02f8464c50f34c319f0cfdf2f1aaa1bc30af1e9d520094c9683dad` | 일치 (신규) |

- 문서 병합: `AGENTS.md`(동일 확인), `docs/DECISIONS.md`(`ADR-010` 병합), `docs/WORKLOG.md`(`WB-28-05`~`WB-29-03` 병합 + 맥 기록 `WB-29-04`~`WB-29-06` 추가), `docs/HANDOFF.md`(맥 최신 상태 갱신), `prompt/tsl6-webble__v2_9__mac_prompt.md`, `report/tsl6-webble__v2_9__review.md` 배치 완료.

---

## 2. 맥 로컬 실행 결과 (오프라인 Node + 실제 macOS Chrome)

> 검증 유형 구분: 아래 표에서 Node CLI/단위 시험, 모의 DOM 시험, **프로그램 기반 실제 macOS Chrome(Playwright) 시험**, 미실행 항목을 구분해 기록한다. 실제 브라우저 수동 클릭 및 실물 BLE/차량 연결은 수행하지 않았다.

### 2.1 실행 완료 항목

| 구분 | 명령 | 결과 | 비고 |
|---|---|---|---|
| 캐시 검증 (오프라인) | `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check` | **OK** | 기존 맥 사용자 캐시(`7008bd0d...93af`, 73,872 B, 72p, `deviceIO: "none"`) |
| CLI 단위 테스트 | `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs` | **4/4 PASS** | 오프라인 |
| v2.9 Prepare 경계 시험 | `node --test test/tsl6-webble__v2_9__prepare.mjs` | **11/11 PASS** | 메모리 링크 전용, 후속 Start/Page 호출 0건 |
| 파서·해시 경로 대조 | `node test/tsl6-webble__v2_8__image_paths.mjs` | **PASS** (exit 0) | `match` 허용, `cut71`·`bitflip` `flashAllowed: false` |
| 모의 DOM + 가짜 GATT | `node test/tsl6-webble__v2_8__regression.mjs` | **4/4 PASS** | `V28-1`~`V28-4` |
| 모의 DOM + 가짜 GATT | `node test/tsl6-webble__v2_7_1__regression.mjs` | **10/10 PASS** | `S1`~`S3.7` |
| Mock 상태 머신 진단 | `node test/prepare-diagnostics-v26.mjs` | **8/8 PASS** | `TEST-01`~`TEST-08` |
| 기존 단위 테스트 | `node test/flash.mjs` | **13/13 PASS** (3 skip) | `public/` 배포 전용 `.bin` 3종 로컬 부재로 skip(통과 합산 제외) |
| 기존 단위 테스트 | `node test/scrl.mjs` | **35/35 PASS** | 보드·엔진·캡처 프로토콜 |
| 정적 서버 검증 | `node test/verify-serve.mjs` | **PASS** | `scripts/serve.mjs` 400 응답 및 유지 |
| **실제 macOS Chrome (Playwright)** | `CHROME=... PLAYWRIGHT_CORE=... node test/tsl6-webble__v2_9__browser.mjs` | **PASS (2/2 폭)** | Chrome `159.0.8154.113`, `desktop`(1280×960)·`mobile-width`(393×852) 모두 404 안내, 정상/이름변경 `known`, `compatibility: "unverified"`, 변형본 2종(`cut71`/`bitflip`) 차단, `external: 0`, `ble: 0`, 모의 부트 모드와 승인 상태 분리 확인 |
| **실제 macOS Chrome (Playwright)** | `CHROME=... PLAYWRIGHT_CORE=... node test/h2-ui.mjs` | **48/49 PASS, 1 FAIL** | 아래 §2.2 환경 차이 참조(TSL6 관련 4개 시나리오 전원 PASS) |

### 2.2 Linux 검증(`report/tsl6-webble__v2_9__review.md`)과의 차이 분석: `h2-ui.mjs` 1건 실패 원인
- Linux Chromium에서는 `test/h2-ui.mjs`가 49/49 통과했으나, macOS Google Chrome에서는 상위 저장소 기존 시나리오 **`update-cut-write-steps-down`** 1건이 `Timeout 30000ms exceeded`로 실패했다.
- **원인 확인 (코드 대조)**:
  - `public/app/ble.js`의 `platformChunk()`는 `Macintosh|Mac OS X` User-Agent에서 **180바이트**, Linux/Android에서 **240바이트**를 기본 청크로 반환한다.
  - `test/h2-ui.mjs`의 `update-cut-write-steps-down`은 `mock=h2&cut=200`(200바이트 초과 쓰기 절단)을 설정하면서 별도 `userAgent`를 지정하지 않아, Linux(240 > 200)에서는 절단이 발생해 `"The update stopped ... now writes 180 bytes"`를 출력하지만, macOS Chrome(180 ≤ 200)에서는 첫 시도에 절단 없이 즉시 업데이트가 완료되어 `"The update stopped"` 대기 조건이 타임아웃된다.
  - 이는 v2.7.1·v2.8·v2.9 변경과 무관한 상위 H2 보드 테스트의 macOS UA 전제 차이이며, 상위 테스트를 임의 수정하지 않고 차이로 기록한다. TSL6 관련 시나리오(`real-connect-path-tsl6`, `row-buttons-take-a-pointer-click`, `firmware-connect-takes-a-pointer-click`, `mock-tsl6-unchanged`)는 macOS Chrome에서도 모두 통과했다.

### 2.3 비식별 실행 원문 요약 (신원·개인 경로 제거)

```text
# test/tsl6-webble__v2_9__browser.mjs (macOS Chrome 159.0.8154.113)
{"label":"desktop","hash":"firmware","chromium":"159.0.8154.113","missing404":true,"known":true,"compatibility":"unverified","damagedBlocked":2,"renamedKnown":true,"external":0,"ble":0}
desktop: mock boot status distinct from approval, flash disabled
{"label":"mobile-width","hash":"flash","chromium":"159.0.8154.113","missing404":true,"known":true,"compatibility":"unverified","damagedBlocked":2,"renamedKnown":true,"external":0,"ble":0}
mobile-width: mock boot status distinct from approval, flash disabled

# node --test test/tsl6-webble__v2_9__prepare.mjs
tests 11 | pass 11 | fail 0 | skipped 0

# test/h2-ui.mjs (macOS Chrome 159.0.8154.113)
48 ok, 1 FAIL (update-cut-write-steps-down: macOS UA platformChunk=180 <= cut=200)
```

### 2.4 미실행 항목 및 사유
- `test/flash.mjs` 내 배포 전용 바이너리 3건(`public/runtime-nokey.bin`, `public/runtime-prompt.bin`, `public/runtime-prompt-v1.bin`): `public/` 무복사 원칙으로 로컬 부재 → 자동 skip.
- `test/gauge-vendor.mjs`, `test/live-vendor.mjs`, `test/rgb-vendor.mjs`, `test/status-vendor.mjs`, `test/tables-vendor.mjs`, `test/vendor-diff.mjs` (6종): 제조사 위챗 미니프로그램 원본 소스 부재로 미실행.
- 사용자 수동 브라우저 클릭, Android 실물 Chrome, 실물 `TSL6-BOOT` V1.0.00 연결, 실차 펌웨어 기록: 이번 차수 범위 외(미실행).

---

## 3. 재현 확인 결과와 남은 의문 (분리 정리)

### 확인·재현된 사실
1. 맥 환경에 v2.9 증분 패치가 충돌 없이 적용되었고, 적용 후 6개 파일이 Linux 검증본과 바이트 단위로 일치한다.
2. Node `v26.13.0`에서 v2.9 Prepare 경계 시험 11/11 및 기존 오프라인 회귀(`v2.8`·`v2.7.1`·`v2.6`·`flash`·`scrl`·`verify-serve`)가 모두 통과했다.
3. 실제 macOS Google Chrome(`159.0.8154.113`)의 데스크톱(1280×960)·모바일 너비(393×852) 양쪽에서 기본 파일 HTTP 404 안내, 캐시된 `runtime-nokey.bin` 로드 및 이름 변경 파일 `known` 식별, `compatibility: "unverified"` 표기, 71페이지 절단본·1비트 변형본 차단, 외부 요청 0건, Web Bluetooth 호출 0건, 모의 부트 모드와 Prepare 승인 상태 분리를 확인했다.

### 남은 의문 (미확정 — 실물 복구 완료 아님)
1. **12월 28일 실기기 Prepare 6회 무응답(알림 증가 0건)의 근본 원인**: 부트로더 `V1.0.00`이 요청을 미처리했는지, 처리 후 응답이 유실됐는지, GATT 쓰기/MTU/ATT 오프코드 차이가 있는지는 여전히 **미확정**이다.
2. **실물 부트 `V1.0.00`에서의 정상 Prepare 승인 및 런타임 호환성**: 공개 Secured 빌드(`7008bd0d...93af`)가 사용자 모듈의 부트 `V1.0.00` 및 차량 하드웨어와 호환되는지는 **미확인**(`compatibility: "unverified"`)이며, `V4.1.60`·`V4.1.50` 제조사 원본도 미확보 상태다.
3. **다음 판단에 필요한 독립 근거**: 동일한 부트 `V1.0.00`에서의 정상 승인 비식별 기록, 또는 위챗 OTA 원본 / Android `btsnoop_hci.log` 양측(앱 로그 + 전송 계층) 대조 자료가 필요하다. 근거 없이 승인 조건이나 프로토콜을 완화하지 않는다.
