# tsl6-webble/ 인수인계

**2026-12-31 18:50 KST · 최근 기록 WB-213-01 · 시트 CAN `0x04F3` DLC=4 패치(`Prompt v1 + Seat 4B`) 실차 검증 완료**

**현재 상태 요약**: `Bootloader V1.0.00` 복구(`ADR-015`) 이후 차량 업데이트로 미동작하던 시트 이동 기능의 원인을 `Data debug mode` 실측(`0x04F3`, 500ms, `DLC = 4`, 카운터/체크섬 없음)과 `runtime-prompt-v1.bin` RISC-V 역어셈블(`0xEEBE` 함수: 이미 `data[0..3]` 4B를 채우지만 `0xEEC8`에서 `c.li a5, 3`으로 `DLC = 3` 전송)로 확정했다(`ADR-016`). `0xEEC8` 1바이트 패치(`8d -> 91`, `DLC 3 -> 4`) 빌드(`runtime-prompt-v1-seat4b.bin`, SHA-256 `a478f31a...51a5a8`)를 로컬 서버·UI에 등록하고 실차 플래싱 후 **시트 이동·BLE 버튼·리메이크 Android 앱 제어까지 실사용 검증을 완료**했다.

**다음 작업 한 가지**: `feature/boot-v10-recovery-and-ble-diagnostics` PR 병합 후 `tsl6-remake` 쪽 배터리 진단(`0xD0 01` START / `0xD0 02..04` POLL / `0xD2`) 프로토콜 정합화를 별도 리마스터 세션에서 이어간다.

## 지금 시작할 곳

1. [최종 복구 회고 보고서](../report/tsl6-webble__final_recovery_postmortem_20261230.md), [작업 기록](WORKLOG.md)(`WB-213-01`), [결정 기록](DECISIONS.md)(`ADR-015`, `ADR-016`)을 읽는다.
2. 로컬 서버(`./scripts/start-local-mac.sh`, `http://127.0.0.1:8080/#firmware`)는 사용자 캐시(`~/.local/share/tsl6-webble/`)에서 Secured / Prompt v1 / Prompt v1 + Seat 4B 빌드를 SHA-256 검증 후 `HTTP 200`으로 서빙한다(`public/`에 바이너리 복사 금지 유지).
3. 위챗 미니프로그램 OTA는 제조사 서버의 10페이지 더미 재전송 위험이 있으므로 다시 실행하지 않는다.

## 현재 상태

| 항목 | 근거와 판단 |
|---|---|
| 실기기 복구 및 시트 패치 (실사용 검증 완료) | `Bootloader V1.0.00`(`boot[1]=0x10`) `raw bytes[4..17]` `UID14` 실측 확정(`ADR-015`) + 차량 `0x04F3` `DLC=4` 실측 후 `Prompt build v1` `0xEEC8` 1바이트 패치(`8d -> 91`, SHA-256 `a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8`) 실차 플래싱 완료. 도어·크랙션·글로브박스·블루투스 버튼·시트 이동 실차 정상 동작 확인. |
| 코드/회귀 상태 | `public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `scripts/dev-server.mjs`에 `Prompt build v1 + Seat 4B fix (test)` 등록 및 전체 단위·캐시·V1.0.00 UID 회귀 테스트 통과. |
| 로컬 서버 | `./scripts/start-local-mac.sh` (`http://127.0.0.1:8080/#firmware`, `GET /runtime-nokey.bin`, `/runtime-prompt-v1.bin`, `/runtime-prompt-v1-seat4b.bin` 모두 로컬 캐시 무결성 검증 서빙). |

## 문서 색인
- [최종 복구 회고 보고서](../report/tsl6-webble__final_recovery_postmortem_20261230.md), [AGENTS.md](../AGENTS.md), [WORKLOG.md](WORKLOG.md), [DECISIONS.md](DECISIONS.md), [v2.11.2 재평가 보고서](../report/tsl6-webble__v2_11_2__reassessment.md), [v2.10.1 BLE 연결 보고서](../report/tsl6-webble__v2_10_1__ble_connection_report.md).
