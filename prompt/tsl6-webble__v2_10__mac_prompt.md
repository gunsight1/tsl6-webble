# tsl6-webble/ · v2.10 통합 작업 지시서

- **대상 프로젝트**: `tsl6-webble/` (`main` @ `efaf5b1`, v2.9 구현 완료, 최신 기록 `WB-29-06`)
- **환경**: macOS Apple Silicon · Node `v26.13.0` · Chrome `159.0.8154.113`
- **보류**: `tsl-korean-companion/` APK 프로젝트 계속 보류
- **금지 범위**: Prepare 승인 조건 완화·건너뛰기, 무응답 승인 처리, UID·OTA 프로토콜 변경, 바이너리 수정, Original build 인증 변경, 실물 BLE·실차 연결, 실제 펌웨어 기록, 제조사 API 호출, APK 변경, `git commit`/`push`/배포, 기존 미커밋 변경 삭제

## 핵심 과제

1. **작업 시작 및 상태 확인**: `AGENTS.md`, `docs/HANDOFF.md`, `docs/WORKLOG.md`, `docs/DECISIONS.md`, `report/tsl6-webble__v2_9__mac_report.md` 및 Git 상태 확인. `WB-210-01`부터 지속 기록.
2. **펌웨어 자동 로딩 HTTP 404 해결**:
   - `scripts/dev-server.mjs`에 로컬 전용 `GET /runtime-nokey.bin` 처리 추가(`127.0.0.1` 전용, `public/` 무복사·무심볼릭 링크, 외부 요청 0건, 타 빌드 대체 금지).
   - `scripts/tsl6-webble__v2_8__verify_secured.mjs`의 `inspect`·`EXPECTED` 재사용, 크기·인덱스·전체 SHA-256 검증 후 검증한 동일 바이트로 `HTTP 200` (`application/octet-stream`) 응답.
   - 캐시 없음 `HTTP 404`, 캐시 손상/해시 불일치/비정규 파일 `HTTP 422`(본문 미전송).
   - UI에서 정상 로딩(200), 캐시 없음(404), 캐시 손상(422) 명확 구분. `Device compatibility: unverified` 유지.
   - 서버 시작 시 콘솔에 버전 및 Secured 캐시 검증 결과 표시, `scripts/start-local-mac.sh`로 동작 확인.
3. **기존 404 관련 테스트 정비 및 신규 캐시 테스트**:
   - v2.7.1·v2.9의 404 전제 시험은 캐시 없는 임시 `HOME`으로 분리해 기존 검증 조건 유지.
   - `test/tsl6-webble__v2_10__cache.mjs` 추가(200/404/422, 해시 불일치, 71p 절단, 동명 타 파일, 디렉터리·심볼릭 링크, 정상→손상 재로딩 시 이전 상태 제거, 수동 파일 선택 유지, 외부 요청 0, BLE 호출 0).
4. **macOS H2 브라우저 테스트 수정 (`test/h2-ui.mjs`)**:
   - `update-cut-write-steps-down`에 Linux UA 명시(240B→절단→180B 강등→성공).
   - 신규 `update-cut-write-mac-fits` 추가(macOS UA, 180B 첫 시도 완료, 추가 강등 없음).
   - `platformChunk()` 무변경, 총 50/50 PASS 목표.
5. **기존 Prepare 로그 오프라인 분석 도구**:
   - `scripts/tsl6-webble__v2_10__observe.mjs`, `test/tsl6-webble__v2_10__observe.mjs` 구현.
   - 구형 `log` 배열 + 신형 `diagnostics`/`requests` 지원, 미관측 값은 `null`/`"unobserved"`, 중복 내보내기 합산 방지, 민감정보·원시 패킷·개인 경로 제외.
   - 2026-12-28 기준값(상태 조회 4회, Prepare 송신 6회, 응답 0회, 1세트 2073/2069/2071 중앙값 2071ms 누적알림 1, 2세트 2137/2160/2158 중앙값 2158ms 누적알림 4, 차이 87ms — 원인 비확정) 분석.
6. **기존 실측 자료 확보 여부 확인**: 2026-12-28 17:17~17:32 KST(실패 구간 17:21:52~59, 17:30:57~31:04) 대응 자료 탐색(12/29 위챗 오류와 분리, 미확보 시 추정 금지).
7. **전체 회귀 14종 + 실제 macOS Chrome Load 자동 로딩 검증(1280×960, 393×852) + 8080 구버전 서버 재기동**.
8. **산출물**: `report/tsl6-webble__v2_10__mac_report.md`, `prompt/tsl6-webble__v2_10__mac_prompt.md`, `tsl6-webble__v2_10__mac_handoff.zip` (비식별·바이너리/원시 로그 제외).
