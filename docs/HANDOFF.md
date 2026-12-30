# TSL6 WebBLE v2.6 핸드오프 문서 (HANDOFF)

- **작성일**: 2026-12-29
- **대상 저장소**: `gunsight1/tsl6-webble`
- **작업 브랜치**: `feature/prepare-diagnostics-v26` (기준 커밋: `main` @ `49bb4ee`)
- **문서 위치**: `docs/` 폴더에 전체 분석·검증·의사결정 문서를 통합 보관함

---

## 1. 내일(macOS M1) Pull 후 바로 확인하는 순서

```bash
# 1. 최신 원격 브랜치 가져오기 및 체크아웃
git fetch origin
git checkout feature/prepare-diagnostics-v26
git pull origin feature/prepare-diagnostics-v26

# 2. 오프라인 자동 테스트 검증 (Node.js 18+ 필요)
node test/prepare-diagnostics-v26.mjs
node test/flash.mjs
node test/scrl.mjs
node test/verify-serve.mjs

# 3. macOS M1 로컬 웹서버 실행 (http://127.0.0.1:8080)
chmod +x scripts/start-local-mac.sh
./scripts/start-local-mac.sh
```

서버 실행 후 브라우저에서 다음 두 URL을 열어 결과를 확인한다.
1. **Mock 전용 진단 페이지 (실제 Web Bluetooth 하드 차단)**: `http://127.0.0.1:8080/mock-v26.html`
   - 페이지 로드 시 `TEST-01`~`TEST-08`(V1.0.00 / 18B 상태 응답 / 72페이지 합성 데이터)이 자동 실행된다.
   - 모듈 내부 상태(Ground Truth)와 웹앱 관측 상태·진단 지표를 나란히 확인하고 **Download Diagnostics JSON**으로 저장할 수 있다.
2. **기존 웹앱 UI (진단 계측 강화 포함)**: `http://127.0.0.1:8080/#firmware`
   - `Device > Log and capture` 화면에서 **Download diagnostics JSON** 버튼이 추가되어 있다.

---

## 2. `docs/` 통합 문서 색인

| 파일명 | 역할 및 요약 |
|---|---|
| `docs/HANDOFF.md` | 현재 문서 — 브랜치 인수인계, macOS M1 실행/검증 절차, 다음 작업 체크리스트 |
| `docs/DECISIONS.md` | v1 → v2.6 주요 기술·진단·안전 의사결정 기록 (ADR) |
| `docs/TSL6_Prepare_Analysis_v2_6.md` | v2.6 최종 보고서 (Prepare 구조, 4대 가설, 응답 유실 vs 미처리, V1.0.00 vs V1.2.00, 8개 시뮬레이션 결과, 실측 비교, 판단 불가 범위) |
| `docs/TSL6_Evidence_v2_3.md` | v2.3 오프라인 재현(불완전 JSON·잘못된/홀수 HEX 실제 UI 검증, 무수정 WebLink 진단 실험) 및 위챗 원본 미확보 판정 |
| `docs/TSL6_Integrated_Evidence_v2_2.md` | v2.2 통합 검증(v1 주장 `유지/수정/보류` 재평가, 4계층 펌웨어 보관 설계, 오프라인 회귀 결과) |
| `docs/TSL6_BLE_OTA_Compatibility_Analysis_v1.md` | v1 초기 분석(한글판 Android 앱 vs WebBLE BLE/OTA 계층 대조) |
| `docs/miniapp-protocol.md` | 원작자 저장소 기존 프로토콜 분석 문서(보존) |

---

## 3. 현재까지 구현·검증 완료된 범위

1. **실제 웹앱 BLE 진단 계측 강화 (`public/app/ble.js`, `public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `public/app/pages/log.js`)**:
   - 10개 진단 항목 수집: BLE 송신 시각(ms), Write 완료 시각(ms), Notification 수신 시각(ms), Raw Notification 개수 및 증감, 청크 분할 횟수·길이, 응답 대기 시간, Decoder 처리 결과, Checksum 실패 여부, 예상치 못한 응답 여부, Timeout 이후 지연 응답 여부.
   - 6종 오류 코드 세분화: `PREPARE_TIMEOUT`, `PREPARE_REJECTED`, `PREPARE_INVALID_RESPONSE`, `PREPARE_LATE_RESPONSE`, `BLE_WRITE_FAILED`, `BLE_DISCONNECTED`.
   - 기존 정상 `0x55 → 0x53 → 0x57 → 0x45` 업데이트 절차, UID 검증, `public/runtime.bin` 바이너리는 무변경 유지.
   - 기기 교체 시 이전 세션의 `F.modId` 잔류 버그 수정.
2. **독립 V1.0.00·18B 상태 머신 Mock (`public/app/mock-boot-v100.js`, `test/prepare-diagnostics-v26.mjs`)**:
   - 기존 `public/app/mock.js`(V1.2.00 / 16B)를 보존하고 별도 파일로 추가.
   - 72페이지 합성 이미지로 `TEST-01`~`TEST-08` **8/8 PASS** 검증.
   - 기존 단위 테스트 `test/flash.mjs` (13/13), `test/scrl.mjs` (35/35), `test/verify-serve.mjs` (PASS) 회귀 없음 확인.
3. **macOS M1 로컬 실행 환경 (`scripts/start-local-mac.sh`, `scripts/dev-server.mjs`, `public/mock-v26.html`, `public/app/mock-v26-page.js`)**:
   - 외부 npm 의존성 없이 `127.0.0.1:8080` 루프백 전용 정적 서버 제공.
   - `mock-v26.html`에서 `navigator.bluetooth` 접근을 하드 차단.

---

## 4. 미확정 사항 및 다음 단계 작업 지침

- **실물 기기에서 아직 확정되지 않은 핵심 문제**:
  - `TEST-02`(Prepare 처리 완료 후 응답 유실)와 `TEST-03`(Prepare 요청 미처리)은 클라이언트 웹앱 관측 지표가 100% 동일하므로, 기존 앱 로그만으로는 둘을 구분할 수 없다.
  - `Bootloader V1.0.00`(18B 응답)이 `V1.2.00`(16B 응답)과 동일한 `0x55`/`UID14` 규칙·쓰기 방식을 쓰는지 아직 미확정이다.
- **다음에 확보해야 할 근거 자료 (실차 쓰기 재시도 금지)**:
  1. 위챗 미니프로그램 OTA 원본 코드(`wxapkg-safe/` 내 OTA JS·BLE JS 또는 통합 `app-service.js`)
  2. Android BLE HCI 패킷 캡처(`btsnoop_hci.log`) — 위챗 연결 시와 WebBLE 연결 시의 ATT 오프코드(`Write Request` vs `Write Command`), MTU, Notification 유무 대조
- **주의 사항**:
  - 원격 `gunsight1/tsl6-webble`에 별도 `v2.4` 브랜치가 없었으므로 `main`(`49bb4ee`)에서 분기했다. 로컬 macOS M1에 푸시되지 않은 `v2.4` 수정본이 별도로 있다면, 이 PR을 머지하거나 `feature/prepare-diagnostics-v26`를 pull 받은 뒤 차이점만 선별 병합한다.
  - 실물 기기 대상 펌웨어 기록, UID 검증 생략, 무응답의 성공 간주는 근거 확보 전까지 절대 수행하지 않는다.
