# tsl6-webble/ · v2.10.1 BLE 연결 및 Bootloader 재시작 상태 판정 오류 수정 보고서

- **작성 시각**: 2026-12-30 19:50 KST (`WB-2112-02`, `WB-2101-01`~`03` 보류분 완료)
- **대상 프로젝트**: `tsl6-webble/` (`main`, HEAD `efaf5b1`, 기존 v2.7.1–v2.10 미커밋 변경 보존)
- **검증 환경**: macOS Apple Silicon · Node `v26.13.0` · Google Chrome `159.0.8154.113` (실기기 BLE/차량 연결 없음, Mock + Fake `navigator.bluetooth` 검증)

---

## 1. 원본(`49bb4ee`) 대조 및 원인 분석

원본(`49bb4ee`, 원작자 `n0k0m3/tsl6-webble` 기준)과 현재 로컬 수정본의 `ble.js`, `app.js`, `me.js`, `firmware.js`, `log.js`를 함수 단위로 대조한 결과:

1. **실제 BLE 통신 로직 결함·회귀 여부**: **없음**.
   - 기기 검색(`requestDevice`), GATT 연결(`gatt.connect()`), 서비스(`0000fff0-...`) 및 특성(`0000fff1-...`) 탐색, Notification 등록(`startNotifications()`), 초기 상태 조회(`readStatus` / `0xA0`), `inBoot()` 판정 핵심 통신 경로는 원본과 동일하다.
   - `app.js`와 `me.js`는 v2.10.1 수정 전까지 원본과 0줄 차이였다.
2. **발생 증상의 직접 원인 (원본부터 존재하던 UI 상태 판정 오류 4건)**:
   - **`me.js` `restart()` 조건 오류**: `if (!S.status) return toast("Connect to the module first.")`로만 판정했다. 그러나 `app.js`의 `boot` 이벤트는 `S.status = null; S.boot = p;`로 설정하므로, 실제 BLE가 `TSL6-BOOT`에 정상 연결된 상태(`connected = true, boot = true, status = null`)에서도 미연결 토스트를 잘못 출력했다.
   - **`me.js` `Module reply` 표시 누락**: `S.status`만 참조하고 `S.boot`를 무시하여, Bootloader 18바이트 응답이 정상 수신되었는데도 `"No reply yet"`으로 표시되었다.
   - **`me.js` 이벤트 구독 누락**: `status`/`state`/`h2`만 구독하고 `boot`/`auth` 버스 이벤트를 구독하지 않아 모드 전환·인증 상태 변경 시 Device 화면이 즉시 갱신되지 않았다.
   - **연결 단계별 진단 및 반열림 GATT 정리 부재**: `WebLink.attach()` 도중 Notification 등록 등이 실패했을 때 반열림 GATT 연결 정리와 실패 단계 기록(`connDiag`)이 없었다.

---

## 2. 수정 내용 (파일 및 핵심 함수)

| 파일 | 변경 함수 / 구성요소 | 수정 요약 |
|---|---|---|
| `public/app/ble.js` | `CONN_STATES`, `createConnDiag()`, `sanitizeConnDiag()`, `isGattConnected()`, `isBleConnected()`, `recordConnStep()`, `WebLink.connect()`/`attach()`/`close()` | 7종 연결 상태(`DISCONNECTED`, `CONNECTING`, `CONNECTED_WAITING_STATUS`, `CONNECTED_BOOTLOADER`, `CONNECTED_RUNTIME`, `AUTH_REQUIRED`, `CONNECTION_ERROR`) 도입, 단계별 성공/실패·소요 시간 기록(기기 선택·GATT 연결·서비스/특성 탐색·Notification 등록·상태 조회·모드 판정·종료·재연결), `attach()` 실패 시 반열림 GATT 정리 및 민감정보 제외 |
| `public/app/app.js` | `getConnectionState()`, `isLinkConnected()`, `connect()`, `disconnect()`, `status`/`boot`/`auth` 처리 | `S.status` 유무가 아닌 활성 링크·GATT 상태 기반 연결 판정, `S.connState`/`S.connError` 일관 관리, `auth` 버스 이벤트 보강 |
| `public/app/pages/me.js` | `restart()`, `Module reply`, `Connection diagnostics` 카드, `boot`/`auth` 구독 | `connected=true, boot=true, status=null` 상태에서 `"Connect to the module first."` 출력 제거 및 `Restart module` 비활성화 + 사유 표시(`Unsupported in Bootloader mode`), `Module reply`에 `S.boot`/`S.status` 구분 표시, 11개 진단 항목(BLE/GATT/Service/Char/Notification/Device Name/Mode/Bootloader Version/Last Reply/Length/Last Error) 실시간 표시 |
| `public/app/pages/log.js` | 외부 공유용 진단 내보내기 | 비식별 `connDiag` 요약 포함(기기 ID·MAC·VIN·비밀번호·원시 패킷 제외 유지) |
| `public/app/mock.js` | 모의 링크 `connDiag` 연동 | `?mock` / `?mock&boot` 환경에서 실제와 동일한 `connDiag` 상태·단계 반영 |
| `test/tsl6-webble__v2_10_1__ble_state.mjs` | 오프라인 5개 시나리오 | 미연결, `TSL6-BOOT`(connected=true, boot=true, status=null), 응답 대기/유실, `notify_start` 실패, Runtime 연결·재연결 세션 초기화 검증 |
| `test/tsl6-webble__v2_10_1__browser_ble.mjs` | 실제 Chrome 2개 시나리오 | Fake `navigator.bluetooth` 실 `WebLink` 경로 + `?mock#me` Runtime 인증 경로 검증 (시나리오 B 확인 버튼 선택자 `.dlg .dlg-btn.primary` 보정 완료) |

---

## 3. 검증 결과 및 로컬 서버

- **오프라인 상태 모델 테스트**: `node --test test/tsl6-webble__v2_10_1__ble_state.mjs` **5/5 PASS**
- **실제 macOS Chrome BLE/UI 테스트**: `node test/tsl6-webble__v2_10_1__browser_ble.mjs` **2/2 PASS**
  - 시나리오 1: 실제 `WebLink` + Fake `TSL6-BOOT` 연결 → `CONNECTED_BOOTLOADER`, `Module reply` 18바이트 정상 표시, `Restart module` 비활성화 + 사유 표시, 탭 전환 후 상태 유지, 연결 해제 시 초기화, `notify_start` 실패 시 `CONNECTION_ERROR` + `[notify_start]` 오류 표시 확인.
  - 시나리오 2: `?mock#me` Runtime 인증 → `CONNECTED_RUNTIME`, 76바이트 응답, `Restart module` 활성화 확인.
- **로컬 웹앱 접속 URL**: `http://127.0.0.1:8080/#me` (Device 진단), `http://127.0.0.1:8080/#firmware` (Secured 캐시 `HTTP 200` 자동 로딩 확인 완료).
- **실기기 추가 확인 항목**: 실제 차량/모듈 `TSL6-BOOT` 연결 시 Device 탭의 11개 연결 진단 항목과 `Bootloader status received` 표시, 그리고 `Restart module` 비활성화 동작을 눈으로 최종 확인(이번 차수에서는 실기기 BLE 연결·플래싱 미실행).
