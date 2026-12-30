# tsl6-webble/ 인수인계

**2026-12-30 20:15 KST · 최근 기록 WB-212-01 · 실기기 `TSL6-BOOT` 복구 완료 및 최종 회고 보고서 작성**

**현재 상태 요약**: `TSL6-BOOT`(Bootloader `V1.0.00`) 부트루프 상태였던 실기기가 **원인 확정(`raw bytes[4..17]` UID14) → `firmware.js` 수정 → `runtime-nokey.bin`(72p Secured 빌드) 플래싱 → 자동 런타임 전환(`TSL6`) → BLE 비밀번호(`1234`) 정상 연결**까지 완전히 복구되었다.

**다음 작업 한 가지(선택)**: 사용자가 원할 때 `resolveBootUid()`의 `V1.0.00` 자동 단위 테스트 추가, 임시 `Probe 0x55 (no flash)` 버튼 유지/정리 여부 결정, 그리고 미커밋 변경사항의 Git 커밋/정리를 진행하는 것이다.

## 지금 시작할 곳

1. [최종 복구 회고 보고서](../report/tsl6-webble__final_recovery_postmortem_20261230.md), [작업 기록](WORKLOG.md)(`WB-212-01`), [결정 기록](DECISIONS.md)(`ADR-015`)을 읽는다.
2. 현재 포트 8080 로컬 서버(`http://127.0.0.1:8080`)가 v2.10.1 + `V1.0.00` `raw bytes[4..17]` 수정본으로 가동 중이다.
3. 위챗 미니프로그램 OTA는 제조사 서버의 10페이지 더미 재전송 위험이 있으므로 다시 실행하지 않는다.

## 현재 상태

| 항목 | 근거와 판단 |
|---|---|
| 실기기 복구 (완료) | `Bootloader V1.0.00`(`boot[1]=0x10`)이 `V1.2.00` 치환 `uid14()`를 무응답으로 무시하고 `A0` 응답의 원본 `bytes[4..17]`을 요구함을 비파괴 `0x55` 프로브(`87–96 ms`, `payload=00`)로 실측 확정(`ADR-015`). `firmware.js` `resolveBootUid()` 적용 후 `runtime-nokey.bin`(72p) 72/72 플래싱 → 물리 분리 없이 자동 런타임 점프 → `1234` 인증·연결 성공. |
| 코드/회귀 상태 | `public/app/pages/firmware.js`(`resolveBootUid`, `Probe 0x55`), `public/app/ble.js`(`writeMode`), v2.7.1–v2.10.1 전체 미커밋 보존. 수정 후 `flash` 13/13, `v2_7_1` 10/10, `v2_8` 4/4, `v2_9__prepare` 11/11, `v2_10__cache` 5/5, `v2_10_1__ble_state` 5/5, 실제 Chrome `v2_10_1__browser_ble` 2/2 전원 PASS. |
| 로컬 서버 | `./scripts/start-local-mac.sh` 가동 중 (`http://127.0.0.1:8080/#me`, `/#firmware`, Secured 캐시 `HTTP 200` 73,872 B). |

## 문서 색인
- [최종 복구 회고 보고서](../report/tsl6-webble__final_recovery_postmortem_20261230.md), [AGENTS.md](../AGENTS.md), [WORKLOG.md](WORKLOG.md), [DECISIONS.md](DECISIONS.md), [v2.11.2 재평가 보고서](../report/tsl6-webble__v2_11_2__reassessment.md), [v2.10.1 BLE 연결 보고서](../report/tsl6-webble__v2_10_1__ble_connection_report.md).
