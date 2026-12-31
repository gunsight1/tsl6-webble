# tsl6-webble/ 누적 작업 기록

오래된 순으로 추가한다. 이전 판단이 바뀌면 해당 기록 ID를 명시한 정정 항목을 추가한다. 실측, 기존 보고서, 이번 실행, 추정은 구별한다. 아래 초기 기록은 2026-12-30 KST에 기존 근거를 대조해 정리했다.

## WB-26-01 · 2026-12-28 · 실기기 관측

- 근거는 사용자가 제공한 Android Chrome WebBLE 로그와 v2.7.1 보고서 §7이다. 기기 식별자와 원시 패킷은 생략했다.
- TSL6-BOOT에서 상태 조회 4/4 성공, 본문 18B. Prepare는 240B·20B 설정에서 각 3회 무응답이었다. 각 세트의 브라우저 누적 알림은 각각 1과 4로 고정됐다.
- 후속 시작·페이지 전송은 로그에 없다. 수신 이전 어느 계층에서 멈췄는지, 모듈이 실제 처리했는지는 미확정이다.

## WB-26-02 · 2026-12-29 · 별도 네트워크 관측과 v2.6

- 사용자 관측상 다른 계정·회선에서도 위챗 OTA 요청이 시간 초과됐다. 계정 차단이나 WebBLE 무응답과의 인과관계는 확인되지 않았다.
- 포크의 v2.6 진단과 Mock은 응답 유실과 요청 미처리를 앱 측 기록만으로 구별하기 어렵다고 보고했다. 근거는 [v2.6 분석](TSL6_Prepare_Analysis_v2_6.md)과 [결정 기록](DECISIONS.md) ADR-002다.
- 정정할 사항은 구형 Mock의 16B를 원작자의 실제 응답 길이로 읽는 오류다. [프로토콜 문서](miniapp-protocol.md)의 2026-11-12 부트 상태 실측도 18B다.

## WB-27-01 · 2026-12-30 · 맥 로컬 v2.7.1 보고서 기준

- [보고서](../report/tsl6-webble__v2_7_1__firmware_prepare_report.md) 기준 HEAD는 `efaf5b1`이다. 개인 로컬 변경은 커밋·푸시하지 않았다.
- 변경은 `public/lib/tsl6-flash.js`, `public/app/ble.js`, `public/app/pages/firmware.js`, `public/app/pages/log.js`와 신규 `test/tsl6-webble__v2_7_1__regression.mjs`다. 로컬 404 처리, JSON 검사, 지연 진단, 재연결 정리, 진단 내보내기가 대상이다.
- 보고된 결과는 v2.7.1 10건과 v2.6 8건 통과다. 배포 바이너리 3종, 브라우저 UI 및 제조사 자료 의존 테스트는 미실행 항목이 있다. 이 기록은 맥을 재실행한 결과가 아니다.
- 확인할 사항은 합성 5/5 JSON의 `flashAllowed: true`가 실제 동작에 미치는 영향과 2,150ms 응답의 귀속 처리다. 실기기 무응답의 원인은 설명되지 않았다.

## WB-28-00 · 2026-12-30 · ChatGPT 작업 환경 · v2.8 사전 검증 완료

- [사전 검증 보고서](../report/tsl6-webble__v2_8__preflight.md)와 [작업 지시](../prompt/tsl6-webble__v2_8__firmware_prepare_prompt.md)를 작성했다. 공개 포크 `efaf5b1`과 공개 배포본을 비교했다.
- Node v24.24.0에서 검증 도구 테스트 4/4 통과. 공개 Secured 파일은 73,872B, 인덱스 0~71, 전체 SHA-256 일치. 임시 캐시 재사용과 오프라인 재검사를 확인했다.
- 공개 기준 코드에서 71페이지 절단본과 1비트 변형본 모두 `inspectImage` 문제 0건이었고, `fetchSecured`는 둘 다 거부했다. 맥 v2.7.1의 UI와 실물 동작은 미검증이다.
- 저장소·맥·모듈에는 적용하지 않았다. 다음 작업은 맥의 변경 상태 확인 후 두 파일 경로를 같은 입력으로 비교하는 것이다.

## WB-28-01 · 2026-12-30 12:31 KST · macOS / Antigravity · 시작
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, 원격 `origin`, 기존 미커밋 변경(`public/app/ble.js`, `public/app/pages/firmware.js`, `public/app/pages/log.js`, `public/lib/tsl6-flash.js`, 미추적 `test/tsl6-webble__v2_7_1__regression.mjs`, `report/tsl6-webble__v2_7_1__firmware_prepare_report.md`, `prompt/tsl6-webble__v2_7_1__firmware_prepare_prompt.md`) 보존 확인. 목표는 v2.8 키트 병합, 공개 Secured 파일 확보·검증, 미식별·변조 이미지 및 과거 요청 응답 차단 구현·검증, 문서 및 인계 ZIP 생성.
- 실행과 결과 — `tsl6-webble__v2_8__kit`의 신규 파일 4건(`report/tsl6-webble__v2_8__preflight.md`, `scripts/tsl6-webble__v2_8__verify_secured.mjs`, `test/tsl6-webble__v2_8__verify_secured.test.mjs`, `test/tsl6-webble__v2_8__image_paths.mjs`) 복사 및 `AGENTS.md`, `docs/WORKLOG.md`, `docs/HANDOFF.md` 병합. `public/lib/tsl6-flash.js`의 `SECURED_SHA`가 기준 해시 `7008bd0d...93af`와 일치함을 코드 확인. `prompt/tsl6-webble__v2_8__firmware_prepare_prompt.md` 기존 파일과 키트 사본 일치 확인.
- 남은 일 — 다음 한 가지는 공개 Secured 파일 검증 도구 실행(`node --test test/tsl6-webble__v2_8__verify_secured.test.mjs`, `--fetch`, `--check`, `image_paths.mjs`). 완료 기준은 Secured 파일 로컬 캐시 검증 및 현행 `inspectImage`/`fetchSecured` 동작 확인. 관련 이전 기록 `WB-28-00`.

## WB-28-02 · 2026-12-30 12:32 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`. §1 공개 Secured 파일 확보·검증 및 현행 v2.7.1 `inspectImage`/`fetchSecured` 대조.
- 실행과 결과 — `node --test test/tsl6-webble__v2_8__verify_secured.test.mjs` 4/4 통과; `node scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch` 성공(`public-https`, 73,872B, 72페이지, 전체 SHA-256 `7008bd0d...93af` 일치, 로컬 사용자 캐시 저장, `public/` 무복사); `--check` 오프라인 재검증 통과; `node test/tsl6-webble__v2_8__image_paths.mjs` 종료 코드 1로 현행 결함 재현(`cut71`·`bitflip`에서 `fetchSecured: rejected`였으나 `inspectImage`가 `buildStatus: "unknown"`임에도 `flashAllowed: true` 및 `pages`를 반환).
- 남은 일 — 다음 한 가지는 §2(미식별·변조·불완전 이미지의 파서/UI 차단 분리 및 전 경로 동일 가드) 및 §3(과거 요청 지연 응답의 후속 요청 오염 차단) 설계·구현. 완료 기준은 `image_paths.mjs` 통과 및 §2·§3 신규 대조군 통과. 이전 기록 `WB-28-01`.

## WB-28-03 · 2026-12-30 12:38 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. §2 미식별·변조 이미지 차단(파서 vs 전송 허용 분리, 원본 암호문 게이트 전 경로 적용) 및 §3 과거 요청·분할 알림 경계 오염 차단 구현.
- 실행과 결과 — `public/lib/tsl6-flash.js`에 `parseAllowed`/`flashAllowed` 분리(`buildStatus === "known"` 필수), `ORIGINAL_SHA`/`requiresPassphrase`, `FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE` 추가; `public/app/pages/firmware.js`의 `isFlashableImage()`에 알려진 빌드·원본 암호문 검증 강제 및 `runFlash`/`startAuto`/`toggleRescue`/`runArmedFlash` 4개 경로 동일 가드 적용; `public/app/ble.js`의 `Decoder` 바이트별 도착 시각(`firstByteMs`) 및 `LinkBase._unresolvedTimeouts`로 과거 미해소 타임아웃 요청·알림 분할 경계 오염(`ambiguous_prior_request`)과 재시도 쓰기 완료 전 지연 누출(`prior_attempt_late_reply`)을 같은 요청 재시도 차수 불명확(`same_request_retry_attempt_ambiguous`)과 분리. 중간 검증 `node test/tsl6-webble__v2_8__image_paths.mjs` 통과, `node test/flash.mjs` 13/13 통과.
- 정정 사항 — `WB-27-01`에서 합성 5/5·72/72 미식별 JSON이 `flashAllowed: true`였던 판정을 v2.8 §2 기준에 따라 `parseAllowed: true, flashAllowed: false`(검사 결과만 표시, 플래시·예약 차단)로 정정.
- 남은 일 — 다음 한 가지는 `test/tsl6-webble__v2_8__regression.mjs` 작성 및 전체 오프라인 테스트 스위트 실행. 완료 기준은 v2.8·v2.7.1·v2.6·기존 스위트 전원 통과. 이전 기록 `WB-28-02`.

## WB-28-04 · 2026-12-30 12:44 KST · macOS / Antigravity · 완료·인계
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`, 커밋·푸시·배포·실기기 BLE 연결 없음. v2.8 구현 검증 완료, 보고서·ADR·인수인계 문서 갱신 및 별도 비식별 인계 ZIP 생성.
- 실행과 결과 — `test/tsl6-webble__v2_8__regression.mjs` 신규 추가(4/4 PASS), `test/tsl6-webble__v2_7_1__regression.mjs` 정합성 반영(10/10 PASS). 전체 실행: `verify_secured.test.mjs` 4/4 PASS, `verify_secured.mjs --check` OK, `image_paths.mjs` PASS(exit 0), `v2_8__regression.mjs` 4/4 PASS, `v2_7_1__regression.mjs` 10/10 PASS, `prepare-diagnostics-v26.mjs` 8/8 PASS, `flash.mjs` 13/13 PASS(배포 `.bin` 3종 skip), `scrl.mjs` 35/35 PASS, `verify-serve.mjs` PASS. 미실행: `h2-ui.mjs`(`playwright-core` 부재), `*-vendor.mjs`/`vendor-diff.mjs`(제조사 원본 부재), 실물 BLE. 문서 갱신: `docs/DECISIONS.md`(ADR-008, ADR-009 추가), `report/tsl6-webble__v2_8__firmware_prepare_report.md` 작성, `docs/HANDOFF.md` 갱신.
- 남은 일 — 다음 한 가지는 실제 브라우저에서 `./scripts/start-local-mac.sh`로 `http://127.0.0.1:8080/#firmware`를 열어 로컬 파일 선택 UI로 캐시된 `runtime-nokey.bin`을 로드하고(BLE 미연결), 404 안내·알려진 빌드 표시·호환성 `unverified` 표시를 육안 확인하는 것(실기기 무응답 원인 규명은 별도 위챗 OTA 원본 또는 `btsnoop_hci.log` 확보 필요). 관련 ADR `ADR-002`, `ADR-008`, `ADR-009`, 이전 기록 `WB-28-03`.

## WB-28-05 · 2026-12-30 14:51 KST · Linux / Codex · v2.9 시작
- 기준은 맥에서 보낸 WB-28-04 인계 ZIP, main 기준 efaf5b1이다. 이 작업은 사용자 맥과 분리된 복사본에서 진행한다.
- ZIP 무결성, 지시, 결정 및 최근 기록을 확인했다. 이전에 제출한 v2.8 보고서와 ZIP의 보고서는 바이트 단위로 일치한다.
- 다음 작업은 공개 기준 파일에 diff를 재적용해 소스와 대조하고, Chromium에서 연결 없이 파일 선택과 오류 상태를 재현하는 것이다.

## WB-29-01 · 2026-12-30 14:54 KST · Linux / Codex · v2.9 기준 재현 및 Chromium 확인
- 기준 efaf5b1 / WB-28-05. 인계 diff를 기준 사본에 적용해 추적 파일 6개의 바이트 일치를 확인했다. v2.8 CLI 4건과 회귀 4건, v2.7.1 10건, v2.6 8건, flash 13건, scrl 35건이 통과했다. 배포 파일 3건은 기존 skip이다.
- 임시 HOME에서 공개 Secured를 다시 검증했다. 로컬 정적 서버의 PORT=0 출력에 실제 배정 포트를 반영하고, test/tsl6-webble__v2_9__browser.mjs를 추가했다. Linux 헤드리스 Chromium에서 1280·393px 모두 HTTP 404 안내 → 파일 선택 → 알려진 빌드/호환 미확인 표시 확인. 변형본 2종 차단, 선택 중 BLE와 외부 요청은 0건이다.
- verify-serve는 처음에 기준 저장소의 숨김 디렉터리가 빠져 실패했다. 동일 커밋의 .claude/skills/verify-tsl6-app/scripts/serve.mjs를 복원하고 node test/verify-serve.mjs를 재실행하니 통과했다.
- 다음은 동일 세션에서 앞선 요청이 종료된 뒤 정상 응답을 받은 경우와, 전송·연결 경계에 도착하는 응답의 판정을 확인하는 것이다.

## WB-29-02 · 2026-12-30 14:58 KST · Linux / Codex · v2.9 응답 경계 수정과 회귀 검증
- 기준 efaf5b1 + WB-28-04. 이전 WB-29-01의 다음 과제를 진행했다. test/tsl6-webble__v2_9__prepare.mjs에서 동일 세션의 A 시간 초과 후 모의 장치가 B에만 회신해도 판정 보류됨을 확인했다. 알림 수가 증가하므로 실측 무응답과는 구분된다.
- node --test test/tsl6-webble__v2_9__prepare.mjs 기준 11건 중 수정 전 5건 실패, 수정 후 11건 통과. public/app/ble.js의 수신 바이트 순서·연결 세대, public/lib/tsl6-flash.js의 요청별 진단, public/app/pages/firmware.js의 상태 표시를 보강했다. 프로토콜, UID, 승인 조건을 완화하지 않았다.
- 도중에 UI 설명 변경으로 기존 v2.7.1 테스트가 오류 코드 누락을 감지했다. 기존 테스트를 유지하고 표시 문구에 코드를 복구했다. v2.8 인계의 오프라인 명령 9개와 v2.9 Chromium 양쪽 화면 검사를 재실행해 통과했다. 실기기 연결 0건이다.
- 다음은 인계용 패치 적용·역적용 검증, 기존 H2 스위트 확인과 문서 마감이다.

## WB-29-03 · 2026-12-30 15:03 KST · Linux / Codex · v2.9 Linux 검증 완료·맥 반영 대기
- 기준 efaf5b1 + WB-28-04, 앞 기록 WB-29-02. 인계 패치는 기존 4개 파일 변경과 새 시험 2개만 포함한다. git apply --check 후 임시 사본에 적용, 6개 결과의 바이트 일치, 임시 사본에서 역적용과 원상 복귀를 검증했다.
- node --test test/tsl6-webble__v2_9__prepare.mjs를 동일한 시험 파일로 다시 비교했다. v2.8에서 6/11, 패치 적용본에서 11/11 통과했다. node test/tsl6-webble__v2_9__browser.mjs를 패치 적용본에서 다시 실행해 두 화면 모두 통과했다. node test/h2-ui.mjs의 모의 UI 시험은 개발 중 49/49 통과했다.
- 보고서는 report/tsl6-webble__v2_9__review.md, 맥 인계 지시는 prompt/tsl6-webble__v2_9__mac_prompt.md에 있다. ADR-010을 유지한다. 실기기 승인, 펌웨어 호환성, 복구 여부 모두 미확인이다. 맥 원본·GitHub·실기기는 변경하지 않았다.
- 다음 한 가지는 맥에서 WB-28-04 이후 변경을 보존하며 증분 패치를 반영하고 비연결 검사를 재현하는 일이다. WB-29-04가 이미 쓰였으면 새 번호를 사용한다.

## WB-29-04 · 2026-12-30 16:04 KST · macOS / Antigravity · 시작·패치 반영
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, WB-28-04 미커밋 변경 보존. 저장소 외부에 v2.9 인계 ZIP을 해제해 `shasum -a 256 -c SHA256SUMS` 34/34 OK 및 적용 전 4개 파일(`ble.js`, `firmware.js`, `tsl6-flash.js`, `dev-server.mjs`) 해시 100% 일치 확인. 목표는 v2.9 패치 적용, 문서 병합, 전체 오프라인 회귀 및 실제 macOS Chrome 브라우저 검증, 보고서 및 차기 인계 ZIP 생성.
- 실행과 결과 — `git apply --check` 및 `git apply` 성공, 패치 적용 후 6개 파일 해시 검증 진행. `WORKLOG.md`(`WB-28-05`~`WB-29-03`), `DECISIONS.md`(`ADR-010`), `prompt/tsl6-webble__v2_9__mac_prompt.md`, `report/tsl6-webble__v2_9__review.md` 병합 완료. 커밋·푸시·배포·실기기 연결 없음.
- 남은 일 — 다음 한 가지는 기존 캐시 `--check` 및 v2.9 Prepare 포함 전체 Node 오프라인 회귀 실행. 완료 기준은 MANIFEST 기준 오프라인 시험 전원 통과. 관련 ADR `ADR-010`, 이전 기록 `WB-29-03`.

## WB-29-05 · 2026-12-30 16:06 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`. 패치 적용 후 6개 파일 SHA-256 검증 완료(`ble.js`, `firmware.js`, `tsl6-flash.js`, `dev-server.mjs`, `v2_9__prepare.mjs`, `v2_9__browser.mjs` 모두 MANIFEST 적용 후 해시와 바이트 일치). 오프라인 Node 회귀 10종 실행.
- 실행과 결과 — `v2_9__prepare.mjs` 11/11 PASS, `v2_8__verify_secured.test.mjs` 4/4 PASS, `verify_secured.mjs --check` OK(기존 로컬 캐시 검증), `image_paths.mjs` PASS, `v2_8__regression.mjs` 4/4 PASS, `v2_7_1__regression.mjs` 10/10 PASS, `prepare-diagnostics-v26.mjs` 8/8 PASS, `flash.mjs` 13/13 PASS(배포 `.bin` 3종 skip), `scrl.mjs` 35/35 PASS, `verify-serve.mjs` PASS.
- 남은 일 — 다음 한 가지는 저장소 외부 임시 폴더에 `playwright-core` 설치 후 실제 macOS Google Chrome으로 `test/tsl6-webble__v2_9__browser.mjs` 및 `test/h2-ui.mjs` 실행. 완료 기준은 데스크톱·모바일 너비 404/정상/변형 차단·BLE 0건 및 H2 UI 통과. 이전 기록 `WB-29-04`.

## WB-29-06 · 2026-12-30 16:12 KST · macOS / Antigravity · 완료·인계
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`, Google Chrome `159.0.8154.113`(저장소 외부 `/tmp` 임시 `playwright-core` 사용). 커밋·푸시·배포·실기기 BLE 연결·펌웨어 쓰기 없음. APK 보류 유지.
- 실행과 결과 — `test/tsl6-webble__v2_9__browser.mjs` **PASS**(데스크톱 1280×960·모바일 너비 393×852 모두 404 안내, 정상·이름변경 `known`, `compatibility: "unverified"`, 변형본 2종 차단, `external: 0`, `ble: 0`, 모의 부트 모드와 승인 상태 분리, 스크린샷 6장 확인). `test/h2-ui.mjs` **48/49 PASS, 1 FAIL**(`update-cut-write-steps-down`: macOS Chrome UA로 `platformChunk()`가 180을 반환해 `cut=200` 절단이 발생하지 않는 macOS-vs-Linux UA 차이; TSL6 시나리오 4종은 전원 PASS). `report/tsl6-webble__v2_9__mac_report.md` 작성, `docs/HANDOFF.md` 갱신, 차기 AI용 비식별 인계 ZIP(`tsl6-webble__v2_9__mac_handoff_20261230.zip`) 생성.
- 남은 일 — 다음 한 가지는 실기기 `0x55` 무응답(12/28 알림 증가 0건) 원인 판별을 위한 독립 근거(위챗 OTA 원본 또는 Android `btsnoop_hci.log`, 혹은 동일 부트 V1.0.00 정상 승인 비식별 기록) 확보 여부를 결정하고, 확보 전까지 프로토콜 변경·실차 펌웨어 쓰기를 보류하는 것. 관련 ADR `ADR-002`, `ADR-008`, `ADR-009`, `ADR-010`, 이전 기록 `WB-29-05`.

## WB-210-01 · 2026-12-30 18:40 KST · macOS / Antigravity · v2.10 시작
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`, Chrome `159.0.8154.113`, 기존 v2.8·v2.9 미커밋 변경 보존. 로컬 사용자 캐시(`verify_secured.mjs --check` OK, 73,872 B, 72p, `7008bd0d...93af`) 및 포트 8080 구버전 `dev-server.mjs`(PID 72837) 실행 확인. 목표는 로컬 `/runtime-nokey.bin` 캐시 검증 서빙(200/404/422), UI 상태 구분, 404 테스트 분리 및 `v2_10__cache.mjs` 추가, `h2-ui.mjs` 50/50, `v2_10__observe.mjs` 로그 분석기, 12/28 자료 감사, 전체 14종 회귀·Chrome 검증 및 인계 ZIP 생성.
- 실행과 결과 — `prompt/tsl6-webble__v2_10__mac_prompt.md` 저장 및 기존 문서(`AGENTS.md`, `HANDOFF.md`, `WORKLOG.md`, `DECISIONS.md`, `v2_9__mac_report.md`)·서버 스크립트 점검 완료.
- 남은 일 — 다음 한 가지는 `scripts/dev-server.mjs`의 로컬 캐시 검증 응답(200/404/422)과 `tsl6-flash.js`/`firmware.js` UI 상태 구분 구현. 완료 기준은 캐시 정상 200·부재 404·손상 422 구분 및 `public/` 무복사 유지. 이전 기록 `WB-29-06`.

## WB-210-02 · 2026-12-30 18:45 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. §2 로컬 Secured 캐시 자동 서빙(`GET /runtime-nokey.bin`), §3 404 테스트 분리 및 `v2_10__cache.mjs` 추가, §4 `test/h2-ui.mjs` macOS/Linux UA 분리 구현.
- 실행과 결과 — `scripts/dev-server.mjs`에 `verify_secured.mjs`의 `EXPECTED`/`inspect`를 재사용한 `readVerifiedSecuredCache()` 추가(정규 파일·크기·인덱스·전체 SHA-256 검증 후 동일 바이트 200, 부재 404, 손상/비정규/심볼릭링크/디렉터리 422 본문 미전송, 시작 콘솔에 v2.10 및 캐시 검증 결과 표시, `public/` 무복사). `scripts/start-local-mac.sh` 버전 표기 갱신. `public/lib/tsl6-flash.js`(`LOCAL_CACHE_CORRUPT`)·`public/app/pages/firmware.js`(200/404/422 구분 표시) 보강. `test/tsl6-webble__v2_7_1__regression.mjs`·`test/tsl6-webble__v2_9__browser.mjs`의 404 시험을 빈 임시 `HOME`으로 분리. `test/tsl6-webble__v2_10__cache.mjs` 5/5 PASS, `test/tsl6-webble__v2_7_1__regression.mjs` 10/10 PASS. `test/h2-ui.mjs`에 `LINUX_UA`(240→180 강등) 및 신규 `update-cut-write-mac-fits`(`MAC_UA`, 180 첫 시도 완료) 추가.
- 남은 일 — 다음 한 가지는 §5 오프라인 Prepare 로그 분석기(`scripts/tsl6-webble__v2_10__observe.mjs`, `test/tsl6-webble__v2_10__observe.mjs`) 구현 및 §6 2026-12-28 17:17~17:32 KST 실측 자료 확보 여부 확인. 이전 기록 `WB-210-01`.

## WB-210-03 · 2026-12-30 18:50 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. §5 오프라인 Prepare 로그 분석 CLI·테스트 구현, §6 2026-12-28 17:17~17:32 KST 실측 자료 탐색, §7 Chrome 자동 로딩 검증 스크립트 준비.
- 실행과 결과 — `scripts/tsl6-webble__v2_10__observe.mjs` 및 `test/tsl6-webble__v2_10__observe.mjs` 구현(구형 `log` 배열 + 신형 `diagnostics`/`requests` 지원, 미관측 `"unobserved"` 유지, 중복 내보내기 합산 방지, 모순 탐지, 민감정보·원시 패킷·개인 경로 배제). §6 자료 감사: 2026-12-28 17:17~17:32 KST 원본 WebBLE JSON 및 Android Bluetooth/GATT/HCI(`btsnoop_hci.log`) 자료는 프로젝트 및 기존 증거 디렉터리에 미확보(2차 요약 문서만 존재, 2026-12-29 위챗 OTA 오류 기록은 별도 분리). `test/tsl6-webble__v2_10__browser_autoload.mjs` 작성.
- 남은 일 — 다음 한 가지는 전체 14종 회귀 스위트 + 실제 macOS Chrome 자동 로딩 검증(1280×960, 393×852) + `h2-ui.mjs` 50/50 검증 실행. 이전 기록 `WB-210-02`.

## WB-210-04 · 2026-12-30 18:55 KST · macOS / Antigravity · 완료·인계
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`, Chrome `159.0.8154.113`, 커밋·푸시·배포·실기기 BLE 연결·펌웨어 기록 없음. APK 보류 유지.
- 실행과 결과 — 오프라인 Node 12종 + 실제 macOS Chrome 3종(총 15종) 전원 통과: `verify_secured --check` OK, `verify_secured.test` 4/4, `image_paths` PASS, `v2_8__regression` 4/4, `v2_7_1__regression` 10/10, `v2_9__prepare` 11/11, `v2_10__cache` 5/5, `v2_10__observe` 4/4, `prepare-diagnostics-v26` 8/8, `flash` 13/13(3 skip), `scrl` 35/35, `verify-serve` PASS, `v2_9__browser` 2/2 폭 PASS, `v2_10__browser_autoload` 2/2 폭 PASS(1280×960·393×852 `HTTP 200`, 파일 선택창 0회, `Device compatibility: unverified`, 스크린샷 캡처), `h2-ui.mjs` **50/50 PASS**(macOS UA 환경 차이 해소). 포트 8080 구버전 `dev-server.mjs` 종료 후 `./scripts/start-local-mac.sh`로 v2.10 서버 재기동 완료(`http://127.0.0.1:8080/#firmware`). `docs/DECISIONS.md`(ADR-011), `report/tsl6-webble__v2_10__mac_report.md`, `docs/HANDOFF.md`, `tsl6-webble__v2_10__mac_handoff.zip` 생성 완료.
- 남은 일 — 다음 한 가지는 사용자가 로컬 Chrome(`http://127.0.0.1:8080/#firmware`)에서 `Secured build → Load` 자동 로딩을 확인한 뒤, 실기기 `0x55` 무응답(12/28 알림 증가 0건) 원인 규명을 위한 독립 근거(원본 WebBLE JSON, Android `btsnoop_hci.log`, 위챗 OTA 원본 또는 동일 부트 V1.0.00 정상 승인 비식별 기록) 확보 여부를 결정하는 것. 근거 확보 전까지 프로토콜 변경·실차 펌웨어 쓰기 보류. 관련 ADR `ADR-002`, `ADR-008`, `ADR-009`, `ADR-010`, `ADR-011`, 이전 기록 `WB-210-03`.

## WB-2101-01 · 2026-12-30 19:05 KST · macOS / Antigravity · v2.10.1 시작·원인 분석
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, v2.10 미커밋 변경 보존. 증상: `TSL6-BOOT` 연결 후 `Device > Restart module` 클릭 시 `"Connect to the module first."` 출력. 목표: 원본(`49bb4ee`) vs 로컬 BLE 연결 로직 함수별 대조, 연결 상태 모델 7종 도입, `me.js` 재시작·응답·진단 표시 수정, 단계별 연결 진단 로그 추가, Chrome+Mock 검증, 서버 재기동 및 보고서 작성.
- 실행과 결과 — `49bb4ee` 대비 대조 완료: `app.js`·`me.js`는 원본과 0줄 차이(동일), `ble.js`의 기기 검색·GATT 연결·서비스/특성 탐색·Notification 등록·`readStatus`·`inBoot` 판정 핵심 통신 로직은 원본과 동일(v2.7.1~v2.9는 재연결 리스너 정리·진단 계측·세션 경계만 추가). 문제의 1차 원인은 원본부터 존재하던 `me.js`의 UI 판정 결함 4건 확인: (1) `restart()`가 `!S.status`만으로 미연결 판정(`S.boot` 연결 시에도 `"Connect to the module first."` 출력), (2) `Module reply`가 `S.boot`를 무시해 `"No reply yet"` 출력, (3) `me.js`가 `boot`·`auth` 버스 이벤트를 구독하지 않음, (4) `WebLink.attach()` 실패 시 반열림 GATT 정리 및 단계별 연결 진단 상태(`connDiag`) 부재.
- 남은 일 — 다음 한 가지는 `ble.js`·`app.js`에 7종 연결 상태 모델 및 단계별 연결 진단 계측·정리 로직 구현, `me.js`의 Device 상태 표시 및 Bootloader 재시작 비활성화 수정. 이전 기록 `WB-210-04`.

## WB-2101-02 · 2026-12-30 19:14 KST · macOS / Antigravity · 중간
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. v2.10.1 BLE 연결 상태 모델 7종, 단계별 연결 진단, Device 화면 표시 및 Bootloader 재시작 오류 수정 구현.
- 실행과 결과 — `public/app/ble.js`에 `CONN_STATES` 7종, `createConnDiag()`/`sanitizeConnDiag()`, `isGattConnected()`/`isBleConnected()`, `recordConnStep()`(기기선택·GATT연결·서비스/특성탐색·Notification등록·상태조회·모드판정·연결종료·재연결), `WebLink.attach()` 실패 시 반열림 GATT 정리 및 오류 단계 기록 추가; `public/app/app.js`에 `getConnectionState()`·`isLinkConnected()`·`S.connState`/`S.connError` 상태 관리 및 `auth` 버스 이벤트 보강; `public/app/pages/me.js`에 `restart()` 실제 BLE 상태 기반 분기·Bootloader 시 비활성화+사유 표시, `Module reply`의 `S.boot`/`S.status` 구분, `Connection diagnostics` 11개 항목 카드, `boot`/`auth` 버스 구독 추가; `public/app/pages/log.js`·`public/app/mock.js` 연동.
- 남은 일 — 다음 한 가지는 `test/tsl6-webble__v2_10_1__ble_state.mjs`(10개 시나리오) 및 실제 macOS Chrome 검증 + 기존 전체 회귀 스위트 실행. 이전 기록 `WB-2101-01`.

## WB-2101-03 · 2026-12-30 19:13 KST · macOS / Antigravity · 중단(일시 보류)
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. v2.11 긴급 전환 요청에 따라 v2.10.1 작업을 현재 상태로 보존하고 일시 보류.
- 실행과 결과 — `test/tsl6-webble__v2_10_1__ble_state.mjs` 5/5 PASS 및 기존 Node 오프라인 스위트 전체(10종) PASS, 실제 macOS Chrome에서 `h2-ui.mjs` **50/50 PASS**, `v2_10__browser_autoload.mjs` 2/2 PASS, `v2_9__browser.mjs` 2/2 PASS, `v2_10_1__browser_ble.mjs` 시나리오 1 PASS(시나리오 2 다이얼로그 OK 버튼 선택자 `.dlg .btn.primary` 불일치는 재개 시 수정 예정). `report/tsl6-webble__v2_10_1__ble_connection_report.md` 작성 및 8080 서버 재기동은 v2.11 완료 후 재개 예정.
- 남은 일 — v2.11 긴급 작업 종료 후 `v2.10.1` 보고서 작성 및 서버 재기동으로 복귀. 이전 기록 `WB-2101-02`.

## WB-211-01 · 2026-12-30 19:14 KST · macOS / Antigravity · v2.11 시작 (ADB 미연결 / PC 자료 점검 완료)
- 기준과 범위 — 긴급 전환: 2026-12-30 위챗 TSL 미니프로그램 OTA가 다시 동작(펌웨어 다운로드 및 모듈 플래싱 진행)함에 따라 제조사 배포 원본(`V4.1.50` / `V4.1.60`) 확보 가능성 및 실제 OTA BLE 진단 확인. Logcat 초기화·위챗 종료·캐시 삭제·재부팅·OTA 중단·비공개 저장소/인증 우회 금지.
- 실행과 결과 — `adb devices -l` 확인 결과 현재 S25 Ultra **미연결**(`List of devices attached` 비어 있음). 기존 PC 관찰 도구(`tsl6-webble-v2_4-deliverables/v2_5_2_capture/capture_logcat_v2_5_2.mjs`, `parse_btsnoop.py`) 및 v2.5.2 실측 보고서(`tsl-korean-companion/TSL6_Observation_v2_5_2_Results.md`), 프로토콜 문서(`docs/miniapp-protocol.md:627-632`) 점검 완료. 기존 문서 기준 OTA는 정적 파일 URL이 아닌 `iffrc.com/ffkj/user/ble.php` (`fun=update`) 동적 JSON 응답 구조이며, 2026-12-29 v2.5.1 실측 당시 위챗 내 파일 저장/공유 메뉴 부재 및 Logcat 내 위챗 HTTPS 비노출(반면 Android BLE GATT 스택 이벤트는 Logcat에 밀리초 단위 기록됨) 확인. `report/tsl6-webble__v2_11__ota_acquisition_report.md` 1차 작성.
- 남은 일 — 다음 한 가지는 S25 Ultra에서 진행 중인 OTA 완료 직후(위챗 종료·재부팅·캐시 삭제 없이) PC에 USB 디버깅으로 연결해 Logcat 링버퍼 보존(비초기화), 사용자 접근 가능 공유 저장소 신규 파일 확인, BLE GATT 이벤트 추출을 즉시 수행하는 것. 이전 기록 `WB-2101-03`.

## WB-211-02 · 2026-12-30 19:30 KST · macOS / Antigravity · v2.11 완료·차단 지점 보고
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, `v2.10.1` 미커밋 변경 보존. S25 Ultra(`SM-S938N`, 비루팅 One UI / Android 17) USB 디버깅 연결 후 Logcat 비초기화 보존(`-c` 금지), 공유 저장소 점검, 삼성 `*#9900#` SysDump ZIP 2종 분석 완료. 위챗 종료·캐시 삭제·재부팅·OTA 중단·비공개 저장소/인증 우회·APK 수정 없음.
- 실행과 결과 —
  1. 실제 위챗 OTA 2회 독립 실측 확보: **Run #1**(`19:05:55`–`19:06:25`, 72 writes / 116 `BTA_GATTC_NOTIF_EVT`) 및 **Run #2**(`19:18:22`–`19:18:34`, 66 writes / 110 `BTA_GATTC_NOTIF_EVT`).
  2. 두 회차 모두 완벽히 동일한 BLE GATT 시퀀스 확인: `MTU=247` → `FFF1`(`prop=0x1c`, `handle=0x5`) 알림 활성화 → `6B` 초기 조회 → **`21B`(Prepare 추정, 53–57 ms 만에 1×NOTIF) → 60 ms 뒤 `21B`(Start 추정, 88–113 ms 만에 1×NOTIF) → `10 × 1,032 B`(`4×244B + 56B`, 각 페이지 뒤 5×NOTIF) → `11 × 22 B`(각 22B 뒤 5×NOTIF) → `21B`(Finish 추정, 78–80 ms 만에 1×NOTIF)** 총 **64 writes / 10,625 wire bytes / 3.70–3.72 s** (`GATT_SUCCESS 0x00`), 이어 `status=19`로 재부팅 후 **두 회차 모두 `TSL6-BOOT`로 재연결**(Runtime 미전환).
  3. 펌웨어 원본(`V4.1.50`/`V4.1.60`) 확보 차단 지점 3건 확정: (a) 공유 저장소(`/sdcard/Download`, `/sdcard/Documents`, `com.tencent.mm` 사용자 영역)에 펌웨어 파일 0건(`wxacache` 7개 파일은 PNG/JPEG 이미지), (b) Logcat 및 `dumpstate.txt`(282 MB)에 HTTP URL/응답 0건(`iffrc`/`ble.php`/`V4.1.50`/`V4.1.60` 0건), (c) `dumpState_S938NKSSEDZL2_202612301919.zip`(51.1 MB) 및 `logFolder_S938NKSSEDZL2_202612301921.zip`(185.3 MB) 전수 검사 결과 `persist.bluetooth.btsnooplogmode=full` 활성에도 `btsnoop_hci.log` 미포함 및 `BTSNOOP_LOG_SUMMARY`(6,990건)/`PickENH`(3,730건)/`QCENH`(4,656건) 모두 **ACL/ATT(`CID 0x0004`) = 0건**.
  4. `report/tsl6-webble__v2_11__ota_acquisition_report.md` 최종본, `docs/DECISIONS.md`(`ADR-012`), `docs/HANDOFF.md` 갱신.
- 남은 일 — 다음 한 가지는 사용자가 휴대폰 개발자 옵션 `Bluetooth HCI 스누프 로그` 비활성화(또는 USB 재연결 후 공식 `adb bugreport` 1회 점검 선택)를 결정한 뒤, 보류 중인 `v2.10.1`(시나리오 2 선택자 보정·최종 보고서·8080 서버 재기동)으로 복귀하는 것. 관련 ADR `ADR-002`, `ADR-008`, `ADR-009`, `ADR-010`, `ADR-012`, 이전 기록 `WB-211-01`.

## WB-2111-01 · 2026-12-30 19:35 KST · macOS / Antigravity · v2.11.1 시작 (`adb bugreport` 추가 증거 확보 및 실측 재검토)
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, `v2.10.1` 복귀 보류 유지. 기존 Bluetooth HCI 스누프 설정을 유지한 상태에서 S25 Ultra USB 디버깅 재연결 확인, `adb bugreport` 1회 실행·무결성 검증·로컬 별도 보관, `btsnoop_hci.log`/`.last`/`.cfa`·Bluetooth logs 디렉터리·`BTSNOOP_LOG_SUMMARY`/`btsnooz` 점검, 기존 삼성 `*#9900#` SysDump와의 수록 항목 비교, OTA 2회 시간대 ACL/ATT 존재 여부 확인, 기존 실측 산출 근거(64 writes·10,625 B·10×1,032B/11×22B 구분·중복/재전송 가능성·`GATT_SUCCESS` 한계·`status=19` 해석 한계) 재검토 및 `report/tsl6-webble__v2_11_1__bugreport_analysis.md` 작성. 신규 OTA·차량 연결·펌웨어/프로토콜 수정 없음.
- 실행과 결과 — `adb devices -l` 연결 점검 및 로컬 보관 디렉터리 준비 착수.
- 남은 일 — 다음 한 가지는 USB 연결 확인 직후 `adb bugreport` 1회 실행 및 ZIP 무결성·수록 항목 비교 분석. 이전 기록 `WB-211-02`.

## WB-2111-02 · 2026-12-30 19:42 KST · macOS / Antigravity · v2.11.1 완료 (`adb bugreport` 비교·실측 재검토)
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, `v2.10.1` 복귀 보류 유지. 기존 HCI 스누프(`full`) 유지 상태에서 `SM-S938N` USB 재연결(OpenMTP 종료 후 인식) 및 공식 `adb bugreport` 1회 실행, ZIP 무결성 검증·로컬 별도 보관, 삼성 `*#9900#` SysDump 비교, OTA 2회 실측 산출 근거 및 해석 한계 재검토. 신규 OTA·차량 연결·펌웨어/프로토콜 수정 없음.
- 실행과 결과 —
  1. `adb bugreport` 1회 성공(`../tsl6-v2_11_1-bugreport/bugreport_20261230.zip`, `53,622,169 B`, SHA-256 `bcf09af342b1c884219dc39bbe5758fb954120d9c7bd5f7a97c28e00f874c38f`, `zipfile.testzip()` = OK, 447 entries).
  2. 지정 파일 점검: `btsnoop_hci.log`/`.last`/`.cfa` 0건, `FS/data/misc/bluetooth/logs/` 0건, `btsnoop\0` 매직 파일 0건. `persist.bluetooth.btsnooplogmode=full` 유지 확인. `BTSNOOP_LOG_SUMMARY`(`372,438 B`, 6,990건)는 `btsnooz` v2(리틀 엔디언 `<HHIB`) 100% 추출 가능했으나 `0x10`(HCI EVT 6,060) + `0x20`(HCI CMD 930)뿐이며 **ACL/ATT = 0건**(`PickENH` 3,849건·`QCENH` 5,028건도 ACL/ATT = 0건).
  3. SysDump 비교: `adb bugreport`(447개)와 삼성 `*#9900#` `dumpState`(417개)는 비-`/proc` 242개 항목이 메인 텍스트 파일명 1개만 제외하고 **100% 동일**(`FS/data/misc/` 28개 완전 동일). `19:37` `bugreport` 시점에는 메인 Logcat 링버퍼가 `19:05`/`19:18` 고빈도 `BtGatt` 구간을 이미 순환해 `onWriteCharacteristic=0`/`NOTIF_EVT=0`이었다.
  4. 실측 재검토: OTA 구간 `BTA_GATTC_API_WRITE_EVT=64`, `bta_gattc_write=64`, `onWriteCharacteristic=64`(단일 `1002/25655`)로 Android 스택 중복 집계·GATT 오류 재전송 없음(단, 앱 레벨 동일 블록 재전송 여부는 ATT 부재로 미확정), `10,625 B`는 GATT wire 합계(`3×21 + 10×1,032 + 11×22`), `108×NOTIF`(`1+1+50+55+1`) 교차 검증. **`GATT_SUCCESS`는 플래시 기록 성공 증거 아님** 및 **`status=19`(`HCI_ERR_PEER_USER`)는 원격 종료 요청 사실만 증명하며 재부팅 단정 불가**로 v2.11 표현을 엄밀 정정.
  5. `report/tsl6-webble__v2_11_1__bugreport_analysis.md`, `docs/DECISIONS.md`(`ADR-013`), `docs/HANDOFF.md` 갱신.
- 남은 일 — 다음 한 가지는 S25 Ultra 개발자 옵션 `Bluetooth HCI 스누프 로그` 비활성화 후, 보류 중인 `v2.10.1`(시나리오 2 선택자 보정·최종 보고서·8080 서버 재기동) 복귀 여부를 확정하는 것. 관련 ADR `ADR-002`, `ADR-009`, `ADR-010`, `ADR-012`, `ADR-013`, 이전 기록 `WB-2111-01`.

## WB-2112-01 · 2026-12-30 19:45 KST · macOS / Antigravity · v2.11.2 시작 (더미 펌웨어 가설 재평가 및 v2.10.1 재개)
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. 원작자 `README.md`의 `Recover a module stuck in TSL6-BOOT`(일부 모듈 ID에 대해 제조사 서버가 `0x31` 필러 10페이지 더미 데이터를 반환하는 사례)와 v2.11/v2.11.1 실측(`10×1,032B` + `11×22B` + `TSL6-BOOT` 복귀)을 대조 재평가하고, 기존 보고서의 해석 정정(제조사 OTA 실패 vs WebBLE Prepare 무응답 분리, `GATT_SUCCESS`/`status=19`/전송량 vs 순수 펌웨어/비루팅 환경 과잉 일반화 정정)을 반영한 뒤, 보류 중이던 `v2.10.1` 미완료 항목(브라우저 테스트 선택자 보정·전체 회귀·Secured 자동 로딩 재확인·8080 서버 재기동)을 마무리하고 `report/tsl6-webble__v2_11_2__reassessment.md` 및 `tsl6-webble__v2_11_2__handoff.zip`을 생성한다. 추가 OTA·차량 연결·펌웨어/프로토콜/Prepare/UID 수정·APK 변경 없음.
- 실행과 결과 — `README.md`, `test/tsl6-webble__v2_10_1__browser_ble.mjs`, `public/app/ui.js` 점검 착수.
- 남은 일 — 다음 한 가지는 더미 펌웨어 가설 대조 완료 및 `v2_10_1__browser_ble.mjs` 시나리오 2 선택자 보정·실행. 이전 기록 `WB-2111-02`.

## WB-2112-02 · 2026-12-30 19:53 KST · macOS / Antigravity · v2.11.2 완료·인계 (재평가 정정 + v2.10.1 완료 + 17/17 회귀 통과)
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`, Node `v26.13.0`, Google Chrome `159.0.8154.113`, 기존 미커밋 변경 보존. 추가 OTA·차량 연결·펌웨어 기록/변경·Prepare 승인/UID 검증 변경·APK 수정·Git 커밋/푸시/배포 없음.
- 실행과 결과 —
  1. **더미 펌웨어 가설 재평가**: `README.md:130-141`(`Recover a module stuck in TSL6-BOOT`: 제조사 서버가 일부 모듈 ID에 `0x31` 10페이지 더미 반환)과 v2.11/v2.11.1 실측(`10 × 1,032 B` + `11 × 22 B` + `TSL6-BOOT` 복귀)을 대조. 지지 근거(10개 대용량 그룹 일치·72p 대비 1/7 규모·`TSL6-BOOT` 복귀 재현)와 미확정/반박 근거(페이로드 `0x31` 미관측·기존 문서에 없는 `11 × 22 B` 및 매 블록 `5×NOTIF`·`GATT_SUCCESS`≠플래시 성공·`status=19`≠확정 재부팅)를 분리하고 가설 확정 배제.
  2. **기존 보고서 해석 정정 (`ADR-014`)**: 제조사 OTA 실패 vs WebBLE Prepare 무응답 분리, `GATT_SUCCESS`/`status=19`/와이어 전송량 vs 순수 펌웨어 크기 구분, 그리고 이번 S25 Ultra 수집본의 ATT 부재를 모든 비루팅 환경의 불가로 일반화하지 않도록 정정.
  3. **보류된 `v2.10.1` 완료**: `test/tsl6-webble__v2_10_1__browser_ble.mjs` 시나리오 B 확인 버튼 선택자(`.dlg .dlg-btn.primary`) 보정 후 실제 Chrome **2/2 PASS**, 오프라인 `v2_10_1__ble_state.mjs` **5/5 PASS**.
  4. **전체 회귀 17/17 PASS**: Node 오프라인 13종 + 실제 Chrome 4종(`v2_10_1__browser_ble` 2/2, `v2_10__browser_autoload` 2/2 `HTTP 200`, `v2_9__browser` 2/2, `h2-ui` **50/50 PASS**, `v2_9__prepare` **11/11 PASS**, `v2_10__cache` 5/5, `v2_10__observe` 4/4 등) 전원 통과.
  5. **포트 8080 로컬 서버 수정본 재기동**: 구 프로세스 종료 후 `./scripts/start-local-mac.sh` 재기동(`GET /runtime-nokey.bin` `HTTP 200` 73,872 B SHA-256 일치, `GET /app/pages/me.js`·`ble.js` v2.10.1 수정본 서빙 확인).
  6. 산출물 생성: `report/tsl6-webble__v2_10_1__ble_connection_report.md`, `report/tsl6-webble__v2_11_2__reassessment.md`, `docs/DECISIONS.md`(`ADR-014`), `docs/HANDOFF.md`, `tsl6-webble__v2_11_2__handoff.zip`.
- 남은 일 — 다음 한 가지는 사용자가 로컬 웹앱(`http://127.0.0.1:8080/#me`, `/#firmware`)에서 수정된 Device 연결 진단·Bootloader 재시작 비활성화·Secured 자동 로딩을 확인하고, 미해결 문제 A(위챗 `10×1,032B + 11×22B` 페이로드) 및 B(WebBLE `0x55` 무응답) 규명을 위해 ATT 계층 캡처 가능 환경(외장 BLE 스니퍼 등) 확보 여부를 결정하는 것. 관련 ADR `ADR-002`, `ADR-008`, `ADR-009`, `ADR-010`, `ADR-011`, `ADR-012`, `ADR-013`, `ADR-014`, 이전 기록 `WB-2112-01`.

## WB-212-01 · 2026-12-30 20:15 KST · macOS / Antigravity · 실기기 복구 완료 및 최종 회고 보고서 작성
- 기준과 범위 — 브랜치 `main`, HEAD `efaf5b1`. 사용자 실기기(`TSL6-BOOT`, Bootloader `V1.0.00`)의 `0x55` Prepare 무응답 원인을 비파괴 단계별 소거 실험으로 규명·수정하고, 사용자 직접 실행으로 Secured 빌드(`runtime-nokey.bin`, 72p) 플래싱 및 런타임 복구 완료. 전체 시행착오와 최종 결과를 보고서로 정리.
- 실행과 결과 —
  1. 최신 Chrome 진단 로그 분석: `0xA0`(6B) → 5 ms 만에 24B 알림 1건(링크 MTU ≥ 27B 증명) 반면 `0x55`(21B)가 `configuredChunk=20`으로 `[20, 1]` 분할됨을 발견 → `Bytes per BLE write=180` 변경 테스트에서 `[21]` 단일 청크(`writeOk=true`, 37–57 ms)로도 `notifyDelta=0`임을 확인해 청크 분할 가설 100% 소거.
  2. `public/app/ble.js`(`writeMode`) 및 `public/app/pages/firmware.js`(`Probe 0x55 (no flash)`, `0x53`/`0x57`/`0x45` 미실행)로 3가지 조합 실측: **`raw bytes[4..17] + withResponse` → `REPLY 0x55 payload=00 (96 ms)`**, **`raw bytes[4..17] + withoutResponse` → `REPLY 0x55 payload=00 (87 ms)`**, `permuted uid14 + withoutResponse` → 무응답(1503 ms). **Bootloader `V1.0.00`(`boot[1]=0x10`)이 치환식 대신 `raw bytes[4..17]`을 요구하고 불일치 시 무응답으로 무시함**을 실기기에서 100% 확정.
  3. `public/app/pages/firmware.js`에 `resolveBootUid()` 적용(`boot[1] === 0x10` 시 `boot.slice(4, 18)` 사용, `V1.2.00` 기존 `uid14()` 유지). 7종 회귀 테스트(`flash`, `v2_7_1`, `v2_8`, `v2_9__prepare`, `v2_10__cache`, `v2_10_1__ble_state`, Chrome `v2_10_1__browser_ble`) 전원 PASS.
  4. **실기기 복구 성공**: 사용자가 로컬 웹앱(`http://127.0.0.1:8080/#firmware`)으로 `runtime-nokey.bin`(72p) 플래싱 완료 → 물리 분리 없이 자동 런타임 점프(`TSL6`) → BLE 비밀번호(`1234`) 인증 및 정상 연결 확인.
  5. 최종 회고 보고서 `report/tsl6-webble__final_recovery_postmortem_20261230.md`, `docs/DECISIONS.md`(`ADR-015`), `docs/HANDOFF.md` 갱신.
- 남은 일 — 실기기 복구 목표 달성 완료. 원하면 `resolveBootUid()` V1.0.00 단위 테스트 추가 및 임시 `Probe 0x55` 버튼 정리·커밋 여부를 사용자가 결정한다. 관련 ADR `ADR-014`, `ADR-015`, 이전 기록 `WB-2112-02`.

## WB-213-01 · 2026-12-31 18:50 KST · macOS / Antigravity · 시트 CAN `0x04F3` DLC=4 패치 실차 검증 완료 및 PR 준비
- 기준과 범위 — 브랜치 `feature/boot-v10-recovery-and-ble-diagnostics`, HEAD `f5c68ab`. 2020 Model 3 LR 차량 업데이트 이후 미동작하던 시트 이동 기능의 원인을 CAN 읽기 전용 캡처와 펌웨어 역어셈블로 규명하고, `Prompt build v1` 기반 1바이트 패치(`DLC 3 -> 4`)를 적용·실차 검증.
- 실행과 결과 —
  1. 실차 `Data debug mode` 캡처: `0x04F3`이 `500 ms` 주기로 `00 00 00 00` (`DLC = 4`, 카운터/체크섬 없음) 송출됨을 확인.
  2. `runtime-prompt-v1.bin` `0xEEBE`–`0xEF1E` RV32IMC 역어셈블: `frame.data[0..3]` 4바이트를 이미 기록하면서도 `0xEEC8`에서 `8d 47` (`c.li a5, 3`)으로 `DLC = 3` 전송 중임을 확인.
  3. 1바이트 패치(`0xEF40`: `8d -> 91`, `c.li a5, 4`)로 `runtime-prompt-v1-seat4b.bin`(73,872 B, 72p, SHA-256 `a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8`) 생성 후 `~/.local/share/tsl6-webble/prompt-v1-seat4b/`에 보관.
  4. `public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `scripts/dev-server.mjs`에 `Prompt build v1 + Seat 4B fix (test)` 등록(`GET /runtime-prompt-v1-seat4b.bin` `HTTP 200` 73,872 B, `test/flash.mjs` 13/13 PASS, `v2_10__cache.mjs` 5/5 PASS).
  5. **실차 검증 완료**: 로컬 웹앱(`http://127.0.0.1:8080/#firmware`)으로 플래싱 완료 후 실차 시트 이동, 블루투스 버튼, `tsl6-remake` Android 앱 제어까지 정상 동작 확인.
  6. `docs/HANDOFF.md`, `docs/DECISIONS.md`(`ADR-016`), `docs/WORKLOG.md` 갱신.
- 남은 일 — `tsl6-webble` 및 `tsl6-remake` BLE 수정본을 각각 커밋·푸시·PR 생성하고, 사용자가 병합 후 `tsl6-remake` 배터리 진단(`0xD0 01` START) 작업을 별도 브랜치에서 이어간다. 관련 ADR `ADR-015`, `ADR-016`, 이전 기록 `WB-212-01`.

## WB-213-02 · 2026-12-31 18:54 KST · macOS / Antigravity · 시트 4B 패치 펌웨어 명칭 `gunsight_v1` 통일
- 기준과 범위 — 브랜치 `feature/boot-v10-recovery-and-ble-diagnostics`, HEAD `4696399`. 시트 `0x04F3` DLC=4 패치 펌웨어(SHA-256 `a478f31a...51a5a8`)의 로컬 파일명·웹앱 표시명·로컬 서버 경로를 `gunsight_v1` / `gunsight_v1.bin`으로 통일.
- 실행과 결과 —
  1. 로컬 캐시 및 백업 파일명 통일: `~/.local/share/tsl6-webble/gunsight_v1/<sha>/gunsight_v1.bin`, `~/Downloads/gunsight_v1.bin` (SHA-256 동일).
  2. `public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `scripts/dev-server.mjs`의 빌드 ID·라벨·경로를 `gunsight_v1` / `/gunsight_v1.bin`으로 갱신.
  3. 로컬 테스트 및 HTTP 200 확인 후 기존 PR #2 브랜치에 커밋·푸시.
- 남은 일 — PR #2 병합. 관련 ADR `ADR-016`, 이전 기록 `WB-213-01`.

<!-- 새 항목 형식. 이전 항목을 수정하지 않는다.
## WB-28-02 · YYYY-MM-DD HH:mm KST · 실행자/환경 · 시작|중간|중단|인계|완료|정정
- 기준과 범위 — 브랜치, HEAD, 기존 변경, 이번 목표
- 실행과 결과 — 변경 파일, 정확한 명령, 성공/실패/미실행 수, 근거 경로, 판단이 바뀐 이유
- 남은 일 — 다음 한 가지와 완료 기준, 막힌 이유, 관련 ADR, 이전 기록 ID
-->
