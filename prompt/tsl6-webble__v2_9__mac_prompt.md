# tsl6-webble/ v2.9 맥 반영 및 인수인계

대상은 맥의 `~/side_project/tsl6-webble/`이며 APK는 보류한다. 전달받은 ZIP은 저장소 밖에 푼다. 이 작업은 로컬 코드 반영과 오프라인 검증까지다. 기기, 실차, 제조사 서비스, 비밀번호, 펌웨어 쓰기에는 접근하지 않는다.

1. 저장소의 AGENTS와 docs/HANDOFF, WORKLOG, DECISIONS를 읽고 ZIP의 START_HERE, 인계 기록과 보고서를 대조한다. `git status --short`, `git rev-parse HEAD`와 브랜치, 기존 변경과 미추적 파일을 확인한다. 기준은 `efaf5b1` 위에 WB-28-04의 미커밋 변경이 남은 상태다. 변경을 보존한다. checkout, pull, stash, reset, commit, push, 배포는 하지 않는다.
2. ZIP 안의 `patch/tsl6-webble__v2_8_to_v2_9.patch`를 가리키도록 PATCH 변수에 절대 경로를 둔다. ZIP 루트에서 `shasum -a 256 -c SHA256SUMS`로 무결성을 확인하고 MANIFEST의 적용 전 해시와 실제 파일을 대조한다. 프로젝트 루트에서 `git apply --check "$PATCH"`가 성공하면 `git apply "$PATCH"`를 실행한다. 검사 실패 시 `git apply --reverse --check "$PATCH"`로 이미 적용됐는지만 확인한다. 실제 역적용은 하지 않는다. 두 검사 모두 실패하면 기존 변경과 패치를 함수 단위로 비교하며 동일 내용은 건너뛴다. 겹치는 변경을 그대로 덮어쓰지 않는다. 공개 커밋 단독으로는 이 증분 패치를 적용할 수 없다. `snapshot/`은 비교와 선별 병합용이다.
3. 인계 묶음 `snapshot/docs/`의 신규 WORKLOG 항목과 ADR-010을 ID 기준으로 병합한다. 맥에서 남긴 이력은 보존한다. 새 기록은 WB-29-04부터 비어 있는 번호를 쓰고 같은 ID로 내용이 다르면 각각 보존하고 대응 관계를 기록한다. HANDOFF에는 실제 맥의 현재 상태와 다음 한 가지를 반영한다. `snapshot/report/`와 `snapshot/prompt/`의 새 v2.9 문서를 해당 폴더에 둔다. 시작과 변경, 검증, 종료 때마다 WORKLOG에 새 번호를 쓰고 HANDOFF 최신 ID를 맞춘다.
4. 기존 캐시에서 `node scripts/tsl6-webble__v2_8__verify_secured.mjs --check`를 실행한다. 파일이 없거나 다르면 해당 시험만 보류하고 미확인 파일로 대체하지 않는다. 다른 빌드나 외부 서비스에 접근하지 않는다.
5. `node --test test/tsl6-webble__v2_9__prepare.mjs`와 MANIFEST에 명시한 기존 회귀를 실행한다. 브라우저가 준비됐으면 아래처럼 환경을 지정한다. 경로는 실제 설치 위치를 확인해 사용한다. 테스트는 임시 루프백 서버를 자체 실행한다.

```sh
export CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# playwright-core가 프로젝트에 없고 별도 위치에 있다면 PLAYWRIGHT_CORE에 index.mjs 절대 경로를 지정한다.
node test/tsl6-webble__v2_9__browser.mjs
node test/h2-ui.mjs
```

6. playwright-core가 없다면 프로젝트 밖 임시 폴더에만 설치하거나 설치된 Playwright의 호환 경로를 이용한다. 패키지 설치가 불가능하면 실제 Chrome에서 로컬 서버의 `/#firmware`를 열어 BLE 연결 없이 기본 파일 누락과 로컬 파일 선택 표시만 확인한다. 브라우저 시험 미실행, 수동 확인, 프로그램을 통한 확인을 구분한다. 장치 연결이나 복구 예약, 전송은 실행하지 않는다.
7. 브라우저 두 폭에서 404 안내, 알려진 빌드 식별, 호환성 미확인, 손상본 거부, BLE 호출 0건을 대조한다. 기준 코드의 제어 흐름·UID·승인 검사를 유지한다. 회귀 결과 원문은 신원정보와 경로를 지우고 남긴다.
8. `report/tsl6-webble__v2_9__mac_report.md`에 실제 맥 환경과 결과, 차이, 미실행 원인을 쓰고 다음 AI를 위한 인계 ZIP을 새로 만든다. 변경 소스와 테스트, 최신 문서와 지시서를 포함한다. 펌웨어, 인증정보, 실제 기기 식별자, 원시 통신, 개인 경로는 제외한다. 다음 검토에는 재현 결과와 남은 의문을 분리해 전달한다. 실물 복구를 완료로 표기하지 않는다.
