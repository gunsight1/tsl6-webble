# TSL6 BLE 통신 및 펌웨어 복구 호환성 분석 리포트 (v1.0)

- **문서명**: `TSL6_BLE_OTA_Compatibility_Analysis_v1.md`
- **작성일**: 2026-12-28
- **분석 범위**: 로컬 한글화 Android 앱(`gunsight1/tsl-korean-companion`), Web Bluetooth 복구 프로젝트(`gunsight1/tsl6-webble`, `n0k0m3/tsl6-webble`), 저장소 내 참조 펌웨어(`public/runtime.bin`) 정적 분석 및 실기기 장애 로그 대조
- **보안 및 안전 준수 사항**:
  - 기존 소스코드 수정 없음 (Read-only 분석)
  - 실기기 BLE 명령 전송 및 제조사 서버(`iffrc.com`) 네트워크 요청 미수행
  - 모듈 ID 검증·비밀번호 인증 우회 방안 배제 (정상 프로토콜 호환성 규명에 집중)
  - 문서 내 모든 비밀번호(`"****"`), VIN(`"[MASKED_VIN]"`), 기기 고유 식별자(`"[MASKED_MODULE_ID]"`, `"[MASKED_MAC]"`) 마스킹 적용

---

## 1. Executive Summary

### 1.1 핵심 결론 요약

1. **[확인된 사실] 두 가지 장애 현상(위챗 무한 부트루프 vs WebBLE `0x55` 무응답)은 서로 다른 계층의 원인에서 기인한다.**
   - **위챗 미니프로그램 100% 완료 후 `TSL6-BOOT` 재진입 현상**: 위챗 미니프로그램과 부트로더(`V1.0.00`) 간의 **BLE 전송 및 부트로더 인증/플래싱 프로토콜 자체는 정상 동작**하고 있다. 그러나 제조사 서버(`iffrc.com/ffkj/user/ble.php`, `fun=update`)가 특정 모듈 ID 또는 다운그레이드 요청에 대해 `success: true`와 함께 유효한 런타임 코드가 아닌 더미 데이터(예: `0x31` 채움 페이지, `tsl6-webble/README.md:136-138`) 또는 현재 하드웨어와 비호환되는 이미지를 내려보내어, 기록 완료 및 재부팅 직후 앱 슬롯 실행이 실패하고 다시 부트로더(`TSL6-BOOT`)로 폴백하는 전형적인 증상과 일치한다(`[추론]`).
   - **WebBLE `0x55 prepare failed (reply none)` 현상**: BLE 물리 연결, 서비스/특성(`FFF0`/`FFF1`) 탐색, Notification 수신(`0xA0` 4회 요청 모두 25~63ms 내 18바이트 정상 응답), 프레임 헤더(`55 7F`) 및 체크섬 연산은 모두 정상이다(`[확인된 사실]`). 실패 지점은 오직 **`0x55` 업데이트 준비 명령에 대한 부트로더의 무응답(Silent Drop)**이다.

2. **[확인된 사실] WebBLE의 플래싱 코드는 부트로더 `V1.2.00`(`00 12 10 00`) 단일 버전만을 기준으로 작성되었으며, 장애 기기의 부트로더 `V1.0.00`(`00 10 10 00`)에 대한 분기 처리가 전혀 없다.**
   - WebBLE(`public/lib/tsl6-flash.js:42-51`, `tools/tsl6_ble_flash.py:4-12`)는 `0xA0` 18바이트 응답 중 뒤의 2바이트(`payload[16..17]`)를 버리고 앞의 12바이트(`payload[4..15]`)만 추출한 뒤, 항상 `V1.2.00` 전용 치환 공식(`UID14 = raw[4:12] + raw[0:6]`)을 적용해 `0x55`(`01 + UID14`)를 전송한다.
   - 저장소 내 `public/runtime.bin`(WCH `CH32V20x` RISC-V 바이너리)의 공유 OTA 핸들러(`0x9bc8`~`0x9d70`) 및 `UID14` 생성·비교 루틴(`0x929c`, `0x92d4`)을 역어셈블리한 결과, **`0x55` 핸들러(`0x9ca6`~`0x9cba`)는 수신된 14바이트 `UID14`가 기대값과 1바이트라도 불일치하면 거부 응답(`0x01` 등)을 보내지 않고 즉시 조용히 리턴(`reply none`)**함이 기계어 수준에서 확인되었다(`[확인된 사실]`).
   - 따라서 부트로더 `V1.0.00`이 ① `0xA0`의 `payload[4..17]`(14바이트)에 이미 재배열된 `UID14`를 담아 응답하여 WebBLE가 이를 **이중 치환(Double-Permutation)**하고 있거나, ② `V1.2.00`과 다른 `UID14` 배열/명령 시퀀스를 요구하여 `0x55`를 무응답 드롭하고 있을 가능성이 가장 높다(`[추론]`). 또한 WebBLE 테스트 스위트(`test/status-vendor.mjs:151, 154`)에서 원본 위챗 미니프로그램의 OTA 모듈(`AD777A77BD32C12FCB1112700B513A93.js`)만 스텁(stub)으로 대체되어 차분 검증이 누락된 상태임이 확인되었다(`[확인된 사실]`).

3. **[확인된 사실] 로컬 한글화 Android 앱(`tsl-korean-companion`)에는 OTA 관련 코드가 전혀 없으며, 현재 상태 그대로는 `TSL6-BOOT` 모듈과 통신할 수 없다.**
   - `MainActivity.kt:790`(`if (frame.type != 0xA0 || frame.payload.size < 35) return`)에서 35바이트 미만의 `0xA0` 응답을 즉시 폐기하므로 부트로더의 18바이트 응답을 인식하지 못한다.
   - `BleLink.kt:178-205`에 **MTU 기반 패킷 분할(Chunking)과 요청-응답 타임아웃/재시도 구조가 없어** 1,026바이트 페이지(`0x57`, 총 1,032바이트 프레임) 전송이 불가능하다.
   - 또한 GATT 쓰기 시 한글화 Android 앱은 `WRITE_TYPE_NO_RESPONSE`(`BleLink.kt:183-187`)를, WebBLE는 `writeValueWithResponse`(`public/app/ble.js:233`)를 우선 선택하는 정반대의 동작 차이를 보인다.

4. **권장 후속 조치 요약**:
   - 실기기에 펌웨어를 기록하지 않고도 **① 보유 중인 WebBLE 로그 전문의 `0xA0` 18바이트(`bytes 4..5` vs `bytes 16..17` 일치 여부) 확인** 및 **② 원본 미니프로그램 언팩 소스의 OTA JS 모듈(또는 위챗 연결 시 Android `btsnoop_hci.log`) 대조**만으로 부트로더 `V1.0.00`의 정확한 `0x55`/`0x53` 프로토콜 규격을 100% 확정할 수 있다.
   - 프로토콜 확정 후에는 로컬 Python 진단 스크립트(`tools/tsl6_ble_flash.py` 기반 읽기 전용 검증)로 사전 확인한 뒤, **기존 WebBLE 프로젝트(`gunsight1/tsl6-webble`)에 `Bootloader V1.0.00` 호환 분기 및 진단 로깅을 추가하여 복구하는 방안**이 가장 안전하고 효율적이다.

---

## 2. 분석 대상 및 소스코드 버전

분석에 사용된 3개 저장소의 브랜치, 커밋 해시, 최종 수정일 및 로컬 워킹 트리 상태는 다음과 같다(`[확인된 사실]`).

| 구분 | 저장소명 / URL | 분석 경로 | 브랜치 | HEAD 커밋 해시 | 최종 커밋 일시 | 비고 및 워킹 트리 상태 |
|---|---|---|---|---|---|---|
| **A** | **TSL 한글화 Android 앱**<br>`https://github.com/gunsight1/tsl-korean-companion` | 로컬 워크스페이스 우선 분석<br>(`<local-workspace>`) | `main` | `dffc500b6ab77ab42566f995b4782342ace9dfc3`<br>(`dffc500`) | `2026-08-06 22:29:33 +0900` | `app/` 하위 앱 소스는 `HEAD`와 100% 동일(`git status app/` 변경 없음). 루트에 Windows 빌드 보조 문서/스크립트(`DEVELOPMENT.md`, `scripts/`, `README.md`, `gradle.properties`, 최종 수정 `2026-09-24`)만 로컬 변경 존재 |
| **B** | **WebBLE 펌웨어 복구 프로젝트 (포크)**<br>`https://github.com/gunsight1/tsl6-webble` | 공개 저장소 클론 분석 (격리 스크래치 경로) | `main` | `49bb4ee4ffbf13c0017ad96e011c065461aca783`<br>(`49bb4ee`) | `2026-12-21 11:17:15 -0500`<br>(`2026-12-22 01:17:15 +0900`) | C 저장소 `main`과 커밋 해시 및 전체 파일 트리가 바이트 단위로 100% 동일함. `public/app/pages/me.js:11`의 `APP_BUILD` 상수는 `"2026-11-18"`로 실기기 테스트 환경 표시값과 일치 |
| **C** | **WebBLE 원작자 저장소**<br>`https://github.com/n0k0m3/tsl6-webble` | 공개 저장소 클론 분석 (격리 스크래치 경로) | `main`<br>*(참조: `feat/h2-torque-ack`)* | `49bb4ee4ffbf13c0017ad96e011c065461aca783`<br>(`49bb4ee`) | `2026-12-21 11:17:15 -0500` | 최초 부트 복구 커밋 `8b78fa8`(`2026-11-13`)부터 `49bb4ee`(`2026-12-21`)까지의 이력 포함. 별도 브랜치 `feat/h2-torque-ack`(`95219a1`)는 ESP32 H2 보드 전용 변경으로 TSL6 부트로더와 무관함 확인 |

> [!NOTE]
> **웹앱 빌드 날짜(`2026-11-18`)와 최신 커밋(`2026-12-21`)의 관계 (`[확인된 사실]`)**
> 사용자 복구 시도 환경(https://tsl6-app.surge.sh/#flash)에 표시된 `웹앱 빌드 2026-11-18`은 `public/app/pages/me.js:11`에 선언된 `export const APP_BUILD = "2026-11-18";` 상수다. 커밋 이력 조회 결과 `0a33ccc` 커밋에서 `"2026-11-18"`로 설정된 이후 `HEAD`(`49bb4ee`)까지 TSL6 플래싱 로직(`public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `public/app/ble.js`)에는 단 한 줄의 변경도 없었다(이후 커밋은 모두 H2 BLE 보드 및 테스트 스크립트 변경). 따라서 공개 저장소 `49bb4ee`의 TSL6 플래싱 코드는 실기기 복구 시도에 사용된 배포본과 동일하게 분석할 수 있다.

---

## 3. 프로젝트 아키텍처

### 3.1 한글화 Android 앱 (`tsl-korean-companion`) 전체 구조

#### 디렉토리 트리 요약 (`[확인된 사실]`)
```text
TSL/ (gunsight1/tsl-korean-companion, main @ dffc500)
├── build.gradle.kts                 # AGP 8.8.2, Kotlin 2.0.21 루트 플러그인 선언
├── settings.gradle.kts              # rootProject.name = "TSL Korean Companion", include(":app")
├── gradle.properties                # JVM 옵션 및 한글 경로 허용 설정
├── README.md / DESIGN.md / HANDOFF.md / NOTEBOOK_HANDOFF.md / PAGE_INVENTORY.md / DEVELOPMENT.md
├── scripts/                         # 로컬 Windows PowerShell 빌드·에뮬레이터 보조 스크립트
├── artifacts/                       # 과거 빌드된 debug APK 산출물
└── app/
    ├── build.gradle.kts             # namespace="kr.tsl.companion", minSdk=26, targetSdk=36, compileSdk=36, JDK 17
    └── src/
        ├── main/
        │   ├── AndroidManifest.xml  # 권한 선언 및 11개 Activity 등록 (Launcher: MainActivity)
        │   ├── assets/              # gauge-background.jpg, iconfont.ttf (원본 미니프로그램 아이콘 폰트)
        │   ├── res/                 # layout(6개 XML), drawable(13개), drawable-nodpi(8개), values(colors, themes)
        │   └── java/kr/tsl/companion/  # 총 21개 Kotlin 소스 파일 (단일 패키지 평면 구조)
        │       ├── [BLE/코덱 계층]   BleLink.kt, BleConnection.kt, FrameCodec.kt
        │       ├── [도메인/설정 모델] OriginalConfig.kt, ModuleCodes.kt, ModuleActionCatalog.kt,
        │       │                    ModuleFamily.kt, VehicleIdentity.kt, SourceHelp.kt
        │       └── [UI Activity]    TslApplication.kt, MainActivity.kt, RootInfoActivity.kt,
        │                            SettingsDetailActivity.kt, ShortcutActivity.kt,
        │                            OriginalFeatureActivity.kt, PreconditioningActivity.kt,
        │                            GaugeActivity.kt, DebugActivity.kt,
        │                            SpecialModuleStatusActivity.kt, SpecialModuleSettingsActivity.kt,
        │                            NavCameraActivity.kt
        └── test/java/kr/tsl/companion/ # 총 4개 JUnit4 단위 테스트 파일
            ├── FrameCodecTest.kt
            ├── ModuleActionCatalogTest.kt
            ├── ModuleIdentityTest.kt
            └── OriginalConfigTest.kt
```

#### 사용 언어, 프레임워크 및 외부 의존성 (`app/build.gradle.kts:1-49`, `[확인된 사실]`)
- **언어 및 빌드 환경**: Kotlin `2.0.21` (JVM Target 17), Android Gradle Plugin `8.8.2`, Gradle `8.10.2`, `minSdk = 26` (Android 8.0), `compileSdk / targetSdk = 36`.
- **UI 방식**: Jetpack Compose나 Fragment를 사용하지 않고, 전통적인 Android `View` 시스템(일부 XML 레이아웃 + 대부분 Kotlin 코드 내 동적 `LinearLayout`/`FrameLayout` 생성)과 `SharedPreferences("original_a3_profile")` 기반 상태 공유로 구성되어 있다.
- **BLE 및 네이티브 의존성**:
  - JNI/NDK C/C++ 네이티브 모듈(`.so`) **없음**.
  - 외부 BLE 래퍼 라이브러리(Nordic Android BLE Library, RxAndroidBle 등) **없음** — 순수 Android SDK `android.bluetooth.*` (`BluetoothManager`, `BluetoothLeScanner`, `BluetoothGatt`, `BluetoothGattCallback`) 직접 호출.
- **외부 라이브러리 목록** (`app/build.gradle.kts:31-48`):
  - AndroidX / UI: `androidx.activity:activity-ktx:1.10.1`, `androidx.core:core-ktx:1.15.0`, `androidx.appcompat:appcompat:1.7.0`, `com.google.android.material:material:1.12.0`
  - 지도 / 카메라 / 비전 (`NavCameraActivity` 전용): `org.osmdroid:osmdroid-android:6.1.18`, `androidx.camera:camera-{camera2,lifecycle,view}:1.4.1`, `com.google.mlkit:object-detection:17.0.1`
  - 네트워크 / 비동기 (`NavCameraActivity`의 OSRM 경로 조회 전용): `com.squareup.okhttp3:okhttp:4.12.0`, `org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0`
  - 단위 테스트: `junit:junit:4.13.2`

#### 위챗 미니프로그램에서 이식된 기능 범위 (`[확인된 사실]`)

| 원본 미니프로그램 페이지 | Android 앱 대응 클래스 | 실제 BLE 통신 연동 여부 및 명령 코드 |
|---|---|---|
| `pages/ble/ble` | `MainActivity.kt` | **연동됨**: 무필터 스캔 후 후필터링, `FFF0`/`FFF1` 연결, `0xA0`(상태 조회), `0xA8`(비밀번호 인증). 단, 강제 업그레이드(`ffkjBootInto`)는 로컬 안내 다이얼로그만 표시(`MainActivity.kt:280-299`) |
| `pages/index/index` | `RootInfoActivity.kt` (`STATUS`) | **부분 연동됨**: `0xA0` 요청 및 `0xA1`(AP 보조), `0xA6`(AP 복구), `0xA7`(빠른 제어 스위치 일부) 송신. 시트 이동/시트 메모리/가상 조그휠(`0xA2`) 등은 `RootInfoActivity` UI에서 생략됨 |
| `pages/set/set` | `SettingsDetailActivity.kt`, `OriginalConfig.kt` | **연동됨**: 48개 비트필드 설정 디코딩/병합 및 `0xA3` 전송, 공장 초기화(`0xA4`), 비밀번호 변경(`0xA9`), 서비스 모드(`0xA7 0xFF`, `showServiceWarning()` 함수는 정의되어 있으나 상단 버튼에는 프리컨디셔닝이 대신 배치됨: `SettingsDetailActivity.kt:112-125, 476-482`) |
| `pages/my/my` | `RootInfoActivity.kt` (`MY`) | **부분 연동됨**: 기기 이름/세대/차량/ID/VIN/MAC/활성화 시간 표시, 캐시 삭제. **원본의 부트로더 버전·펌웨어 버전·펌웨어 업데이트(OTA) 진입 행은 누락됨**(`RootInfoActivity.kt:116-138`) |
| `pages/btn/btn` | `ShortcutActivity.kt` | **연동됨**: `0xAB 02` 조회, 256바이트 테이블 저장(`0xAB`), 슬롯 테스트(`0xBB`) *(주의: 저장 시 마지막 바이트 `0x5A` 매직값 강제 세팅 로직은 기존 버퍼 유지에 의존함: `ShortcutActivity.kt:340-366`)* |
| `pages/blebtn/blebtn` | `OriginalFeatureActivity.kt` (`BLE_BUTTON`) | **부분 연동됨**: `0xBA 02` 조회, 수동 8자리 HEX ID 입력 추가/삭제 후 256바이트 `0xBA` 저장, `0xBB` 테스트 *(원본의 `0xBA 01` 버튼 페어링 학습 모드는 미구현: `OriginalFeatureActivity.kt:211-238`)* |
| `pages/bleHost/bleHost` | `OriginalFeatureActivity.kt` (`BLE_HOST`) | **연동됨**: `0xF0`(`UID14` + 서브커맨드 `1`, `2`, `4`, `5`, `7`) 송신 및 응답 파싱(`MainActivity.kt:899-931`) |
| `pages/batteryInfo/batteryInfo` | `OriginalFeatureActivity.kt` (`BATTERY`), `PreconditioningActivity.kt` | **부분 연동됨**: `0xD0 02` 조회 및 `0xD0`/`0xD1` 응답 파싱(`0xD0 01` 시작 / `0xD0 03` 셀 폴링 / `0xD0 04` DCDC / `0xD0 00` 종료는 미전송) |
| `pages/gauge/gauge` | `GaugeActivity.kt` | **부분 연동됨**: 1초 주기 `0xB0 01` 송신 및 기본 속도/기어/도어/등화 파싱(`MainActivity.kt:933-957`; 종료 시 `0xB0 00`은 미전송) |
| `pages/backup/backup` | `OriginalFeatureActivity.kt` (`BACKUP`) | **로컬 대체 구현**: 제조사 클라우드 대신 앱 내부 `filesDir/tsl_profile_backup.json`에 `SharedPreferences` 전체를 저장/복원 후 `0xA3` 전송 |
| `pages/rgb/rgb` | `OriginalFeatureActivity.kt` (`RGB`) | **미연동 (로컬 UI 전용)**: `SharedPreferences` 값만 변경하며 `0xB9` BLE 프레임을 전혀 송수신하지 않음(`OriginalFeatureActivity.kt:381-447`) |
| `pages/debug/debug` | `DebugActivity.kt` | **미연동 (로컬 더미 전용)**: `0xC0` CAN 디버그 프레임을 송수신하지 않고 하드코딩된 예시 문자열(`0x07DF...`)만 화면에 추가(`DebugActivity.kt:69, 77`) |
| `components/page_fdq_*`, `page_qdq_*` | `SpecialModuleStatusActivity.kt`, `SpecialModuleSettingsActivity.kt` | **미연동 (로컬 디버그 미리보기 전용)**: 하드웨어 타입 12/13 화면 레이아웃만 재현, BLE 전송 없음 |
| *(원본에 없는 독자 추가 기능)* | `NavCameraActivity.kt`, `BleConnection.kt` | **실험적 기능**: OSM 지도(OSRM) + CameraX/ML Kit 객체 감지 + `0x51` placeholder CAN 속도 제어 프레임(`BleConnection.kt:20-83`) |

---

### 3.2 WebBLE 복구 프로젝트 (`tsl6-webble`) 전체 구조

#### 디렉토리 및 모듈 아키텍처 (`[확인된 사실]`)
- **빌드리스(Buildless) 순수 ES Modules 구조**: 번들러(Webpack/Vite) 없이 브라우저가 `public/index.html` → `public/app/main.js`를 직접 로드하며, 프로토콜·코덱 로직(`public/lib/*.js`)은 DOM/Web Bluetooth 의존성이 전혀 없는 순수 함수로 분리되어 브라우저와 Node.js 테스트(`test/*.mjs`)에서 동일하게 실행된다.
- **계층 구분**:
  1. **순수 프로토콜/코덱 계층 (`public/lib/`)**:
     - `tsl6-flash.js`: 펌웨어 이미지 파싱/검증(`parseImage`, `checkPages`, `inspectImage`), 부트로더 `UID14` 치환(`uid14`), 부트로더 플래싱 시퀀스(`flashPages`: `0x55` → `0x53` → `0x57`×N → `0x45`), 런타임→부트 재시작(`requestRestart`, `reconnectFast`).
     - `tsl6-settings.js`: `0xA0` 상태 헤더/VIN 디코더(`decodeStatus`), `0xA3` 설정 비트맵 코덱(`decodeSettings`, `encodeSettings`, `writeBlocker`).
     - `tsl6-status.js`: 실시간 상태 비트(`decodeLiveState`), 차종 테이블, `A1`/`A2`/`A4`~`A9`/`C1` 빌더 및 버전 포맷터(`formatVersion`, `meInfo`).
     - `tsl6-tables.js`, `tsl6-rgb.js`, `tsl6-live.js`, `tsl6-gauge.js`: `AB`/`BA`, `B9`, `D0`~`D2`/`C0`/`F0`, `B0` 코덱.
     - `scrl.js`, `scrl-tsl6.js`, `scrl-capture.js`, `h2-menus.js`: 별도 ESP32 기반 오픈소스 CAN 보드(`SCRL-xxxx`) 지원 계층.
  2. **BLE 전송 및 앱 코어 계층 (`public/app/`)**:
     - `ble.js`: 프레임 인코더(`encode`), 스트림 디코더(`Decoder`), 공통 링크 추상 클래스(`LinkBase`: 송신 큐, 청크 분할, 20바이트 폴백, `request` 타임아웃/재시도, 비밀번호 인증), Web Bluetooth 구현체(`WebLink`).
     - `app.js`: 전역 상태(`S`), 라우터(`go`, `switchTab`), 기기 연결(`connect`), 비밀번호 프롬프트(`askPassword`), 위험 명령 안전 게이트(`gate`).
     - `mock.js`: `?mock` 및 `?mock&boot` 쿼리용 인메모리 가상 TSL6 런타임/부트로더 시뮬레이터(`MockLink`).
  3. **페이지 UI 계층 (`public/app/pages/`)**:
     - `firmware.js`: `#firmware` 및 `#flash` 라우트 담당. 이미지 선택/로드(`Secured build` `runtime-nokey.bin`, `Prompt build`, `Original build`, 로컬 파일), 런타임 원스텝 플래싱(`startAuto`), 부트 모드 직접 플래싱(`runFlash`), 안전 부트 구조용 예약(`toggleRescue`).
     - `me.js`, `log.js`, `status.js`, `settings.js`, `tools.js` 등 18개 페이지 모듈.
  4. **오프라인 도구 및 문서 (`tools/`, `docs/`, `test/`)**:
     - `tools/tsl6_ble_flash.py`: Python `bleak` 기반 부트 모드 전용 CLI 플래셔/상태 조회 도구.
     - `docs/miniapp-protocol.md`: 원본 미니프로그램 정적 분석 및 `runtime.bin` 역어셈블리 프로토콜 명세서.
     - `test/flash.mjs` 및 `test/*-vendor.mjs`: 플래셔 단위 테스트 및 원본 미니프로그램 JS 대비 `node:vm` 차분 검증 스크립트.

```mermaid
flowchart TB
    subgraph AndroidApp["A. 한글화 Android 앱 (kr.tsl.companion)"]
        MA["MainActivity.kt<br/>스캔 / GATT 연결 / MTU 247 / 수신 재조립"]
        BL["BleLink.kt<br/>ArrayDeque 직렬 송신 큐 (청킹 없음, 120ms 간격)"]
        BC["BleConnection.kt<br/>NavCamera 공유 GATT (0x51 placeholder)"]
        FC["FrameCodec.kt<br/>55 7F 프레임 인코딩/디코딩"]
        UI_A["SettingsDetail / RootInfo / Shortcut / OriginalFeature / Gauge"]
        UI_A --> BL
        BL --> FC
        MA --> BL
        MA --> FC
        MA --> BC
    end

    subgraph WebBLE["B & C. WebBLE 프로젝트 (tsl6-webble)"]
        FW_P["public/app/pages/firmware.js<br/>#flash / #firmware 복구 UI"]
        APP_JS["public/app/app.js<br/>연결 라우팅 / boot 이벤트 분리 / gate()"]
        BLE_JS["public/app/ble.js<br/>LinkBase + WebLink (240B/20B 청킹, request 재시도)"]
        FL_LIB["public/lib/tsl6-flash.js<br/>inspectImage / uid14 / flashPages (55→53→57→45)"]
        ST_LIB["public/lib/tsl6-settings.js & tsl6-status.js<br/>decodeStatus / formatVersion"]
        FW_P --> FL_LIB
        FW_P --> APP_JS
        FL_LIB --> BLE_JS
        APP_JS --> BLE_JS
        FW_P --> ST_LIB
    end
```

---

## 4. 한글화 Android 앱 BLE 구현 분석

`tsl-korean-companion`의 BLE 통신 계층을 필수 분석 항목별로 검증한 결과는 다음과 같다(`[확인된 사실]`).

### 4.1 연결 및 재연결 처리 (`MainActivity.kt`)
- **권한 확인** (`MainActivity.kt:207-230`): Android 12+(API 31+)에서는 `BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`, `ACCESS_FINE_LOCATION` 3개 권한을 모두 요구한다(삼성 One UI 환경에서 위치 권한 없이는 BLE 스캔 결과가 억제되는 현상 대응: `README.md:27-30`).
- **저장된 MAC 우선 직결 후 폴백** (`MainActivity.kt:233-262, 539-579`):
  - 앱 시작 시 `SharedPreferences("original_a3_profile")`에 `ble_device_mac`이 저장되어 있으면 스캔 없이 `adapter.getRemoteDevice(address)` → `device.connectGatt(this, false, gattCallback, BluetoothDevice.TRANSPORT_LE)`(`autoConnect = false`, LE 전용 전송 강제)로 즉시 연결을 시도한다(`MainActivity.kt:565`).
  - **8초 연결 타임아웃**: `connect()` 호출 후 8,000ms 뒤에도 `!BleLink.isReady() && connecting` 상태면 `attempt.close()`로 세션을 닫고 일반 스캔(`requestPermissionAndScan()`)으로 자동 전환한다(`MainActivity.kt:568-578`).
- **무필터 스캔 + 콜백 후필터링 + 페어링 기기 폴백** (`MainActivity.kt:302-360, 424-456`):
  - 일부 TSL6 모듈이 광고 패킷 대신 Scan Response나 제조사 데이터에만 정보를 담는 문제를 피하기 위해 `ScanFilter` 없이 `currentScanner.startScan(scanCallback)`을 실행한다(`MainActivity.kt:326`).
  - `onScanResult`에서 기기 이름이 비어 있지 않고 `ModuleFamily.isSupportedName(name)`(`Regex("TSL\\s*([6-9])", IGNORE_CASE)` 또는 `"FFKJ"` 포함 — `ModuleFamily.kt:5, 11-14`)을 만족하거나 광고 서비스 UUID에 `FFF0`가 포함된 경우만 목록에 표시한다. *(참고: `"TSL6-BOOT"` 역시 `"TSL6"` 부분 문자열이 정규식에 매칭되므로 스캔 목록에는 노출된다.)*
  - 스캔 시작 3,500ms 후에도 발견된 기기가 없으면 OS에 본딩(페어링)된 기기 중 이름에 `"TSL"` 또는 `"FFKJ"`가 포함된 후보를 목록에 추가한다(`addBondedTslCandidates`, `MainActivity.kt:329-358`).
- **연결 해제 시 자동 재연결** (`MainActivity.kt:582-605`):
  - `onConnectionStateChange`에서 `STATE_DISCONNECTED` 감지 시 `BleLink.clear(gatt)`, `BleConnection.onGattDisconnected()`(`gatt.close()`)로 정리한 즉시 UI 스레드에서 `reconnectSavedOrScan()`을 재호출한다.
- **생명주기 주의점** (`MainActivity.kt:184-190`): `MainActivity.onDestroy()`에서 `BleConnection.onGattDisconnected()`를 호출해 `gatt?.close()`를 수행한다. 다른 화면에서 `MainActivity`로 복귀할 때 `MainActivity`가 재생성되면 기존 GATT 세션이 닫힐 수 있는 구조적 취약점이 있다.

### 4.2 GATT Service / Characteristic 선택 및 Notification 활성화 (`MainActivity.kt:37-39, 612-635`)
- 고정 128-bit UUID 상수를 사용한다:
  - Service: `0000FFF0-0000-1000-8000-00805F9B34FB`
  - Characteristic: `0000FFF1-0000-1000-8000-00805F9B34FB` (송신·수신 공용 단일 특성)
  - CCCD Descriptor: `00002902-0000-1000-8000-00805F9B34FB`
- `onServicesDiscovered`(`MainActivity.kt:612-625`): `gatt.getService(serviceUuid)?.getCharacteristic(characteristicUuid)`가 존재할 때만 `BleLink.attach(gatt, characteristic)`로 등록하고 `enableNotifications()`를 호출한다.
- `enableNotifications`(`MainActivity.kt:627-635`):
  1. `gatt.setCharacteristicNotification(characteristic, true)` 로컬 알림 수신 등록
  2. `FFF1`의 `0x2902` 디스크립터에 `BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE`(`0x01, 0x00`) 설정 후 `gatt.writeDescriptor(descriptor)` 비동기 전송 (`Indication`이 아닌 `Notification`만 사용).

### 4.3 Write With Response vs Write Without Response (`BleLink.kt:183-189`, `BleConnection.kt:62-63`)
- **`BleLink.drain()` (`BleLink.kt:183-189`)**:
  ```kotlin
  activeCharacteristic.writeType = if ((activeCharacteristic.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) {
      BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
  } else {
      BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
  }
  activeCharacteristic.value = frame
  writing = activeGatt.writeCharacteristic(activeCharacteristic)
  ```
  - **핵심 동작**: `FFF1` 특성이 `write`와 `writeWithoutResponse`를 모두 지원할 때, `BleLink`는 비트마스크에서 `PROPERTY_WRITE_NO_RESPONSE`를 먼저 검사하므로 **항상 `WRITE_TYPE_NO_RESPONSE`(Write Without Response)를 사용한다**(`[확인된 사실]`). `WRITE_TYPE_DEFAULT`(Write With Response)는 기기가 `PROPERTY_WRITE_NO_RESPONSE`를 지원하지 않을 때만 폴백으로 선택된다.
- **`BleConnection.writeSpeedCmd()` (`BleConnection.kt:59-64`)**:
  - 무조건 `WRITE_TYPE_NO_RESPONSE`를 지정한다. 단, 59행에서 `val frame = FrameCodec.encode(TYPE_CAN_CMD, payload)`를 생성해 놓고 **`char.value = frame` 대입을 누락한 채** `g.writeCharacteristic(char)`를 호출하는 명백한 구현 버그가 존재한다(`[확인된 사실]`).

### 4.4 MTU 협상, 패킷 분할 방식 및 전송 간격 (`MainActivity.kt:597`, `BleLink.kt:178-205`)
- **MTU 협상**: `STATE_CONNECTED` 진입 시 `gatt.requestMtu(247)`을 호출하고, `onMtuChanged` 콜백이 오면 성공/실패(`status`)나 실제 협상된 `mtu` 수치를 확인하지 않고 곧바로 `gatt.discoverServices()`를 호출한다(`MainActivity.kt:597, 608-610`).
- **패킷 분할(Chunking) 미구현**: `BleLink` 전체에 프레임을 MTU(`mtu - 3`) 크기로 쪼개는 로직이 **전혀 없다**(`[확인된 사실]`).
  - `0xA0`(6B), `0xA8`(10B), `0xA3`(82B) 등 짧은 프레임은 `MTU=247` 협상 성공 시 단일 쓰기로 전송되지만, `sendShortcutBuffer`(`0xAB`, 256B 페이로드 → **262B 프레임**)나 `sendBleButtonBuffer`(`0xBA`, **262B 프레임**)는 `MTU=247`(최대 ATT payload 244B)을 초과하므로 단일 `writeCharacteristic`에서 전송 실패 또는 절단이 발생할 구조다.
- **패킷 전송 간격**:
  - `onCharacteristicWrite` 콜백 수신 시 `writing = false`로 해제한 뒤 **`120ms` 지연 후** 다음 큐 항목을 꺼내 전송한다(`handler.postDelayed({ drain() }, 120)`, `BleLink.kt:201-205`).
  - `writeCharacteristic()`가 `false`(로컬 스택 busy)를 반환하면 프레임을 큐 맨 앞(`addFirst`)에 되돌려 놓고 **`120ms` 후** 재시도한다(`BleLink.kt:195-198`).
  - 예외적 반복 송신 타이밍: 안전벨트 알림 해제(`0xA3`)는 `0ms, 80ms, 160ms` 총 3회 연속 송신(`BleLink.kt:79-82`), 순간 차량 동작(`sendMomentaryVehicleAction`)은 `180ms` 후 `0xA7 0x10` 해제 송신(`BleLink.kt:153-157`), 프리컨디셔닝(`PreconditioningActivity.kt:116-125`)은 `350ms` 간격으로 총 6회 반복 송신한다.

### 4.5 명령 큐, 비동기 처리, 응답 대기 및 재시도 구조 (`BleLink.kt:13-50, 140-205`)
- **단방향 Fire-and-Forget 직렬 큐**: 메인 스레드(`Looper.getMainLooper()`)의 `Handler`와 `ArrayDeque<ByteArray>`(`pending`) 및 `writing: Boolean` 플래그로 GATT 쓰기 직렬화만 보장한다(일반 명령은 `addLast` FIFO, `sendVehicleAction` `0xA7`만 `addFirst` 우선 삽입: `BleLink.kt:47, 145`).
- **응답 대기(Request/Reply 매칭) 및 타임아웃 재시도 부재**:
  - 명령을 보낸 뒤 해당 명령에 대한 모듈의 응답 프레임이 도착했는지 대기(`Future`/`Deferred`/콜백)하거나, 무응답 시 재전송하는 로직이 **전혀 없다**(`[확인된 사실]`).
  - 대신 각 Activity UI가 임의의 고정 지연(`SettingsDetailActivity.kt:43`: `800ms`, `OriginalFeatureActivity.kt:142`: `1500ms`, `ShortcutActivity.kt:156-162`: `800ms/2200ms/3200ms`) 후 `SharedPreferences`를 다시 읽어 화면을 갱신하는 폴링식 UI 타이머에 의존한다.

### 4.6 연결 이후 초기화 절차 및 Runtime / Bootloader 구분 방식 (`MainActivity.kt:637-656, 735-817, 983-995`)
- **초기화 절차 (`onDescriptorWrite` → `sendTslHandshake`)**:
  1. CCCD 디스크립터 쓰기 성공 즉시 `sendTslHandshake(gatt)` 실행(`MainActivity.kt:641`):
     - `0ms`: `55 7F A0 00 00 A0` (`0xA0` 상태 조회) 큐 등록(`MainActivity.kt:985`)
     - `+250ms`: `SharedPreferences`의 `ble_password`(없으면 기본값 `"****"`) 4바이트 ASCII로 인코딩한 **`0xA8` 인증 프레임을 모듈의 요청(`A8 FF`) 여부와 무관하게 무조건 송신**(`MainActivity.kt:988-994`).
  2. `+1,000ms`: 연결이 유지되어 있으면 `requestBatteryInfo()`(`0xD0 02`), `requestShortcutInfo()`(`0xAB 02`), `requestBleButtonInfo()`(`0xBA 02`) 3개 조회 명령을 일괄 큐 등록(`MainActivity.kt:647-653`).
- **Runtime mode와 Bootloader mode 구분 방식**:
  - **[확인된 사실] 부트로더 모드 감지 로직이 전혀 존재하지 않는다.**
  - `MainActivity.kt:790`의 `if (frame.type != 0xA0 || frame.payload.size < 35) return` 조건 때문에, 런타임(`76` 또는 `178`바이트) 응답만 처리되고 부트로더(`TSL6-BOOT`)가 보내는 **16~18바이트 `0xA0` 응답은 조용히 무시(Drop)**된다. `payload[3] bit 0`(`runtimeOk`) 검사 역시 구현되어 있지 않다.

---

## 5. OTA 기능 구현 여부 및 동작 구조

### 5.1 한글화 Android 앱(`tsl-korean-companion`)의 OTA 구현 여부

- **[확인된 사실] OTA 펌웨어 업데이트 기능은 전혀 구현되어 있지 않다.**
  - 부트로더 제어 명령(`0x55` 준비/부트 진입, `0x53` 시작, `0x57` 페이지 쓰기, `0x45` 완료), 펌웨어 바이너리/JSON 파서, 페이지 무결성 검사, 제조사 업데이트 서버(`iffrc.com`) 통신 코드가 프로젝트 전체에 존재하지 않는다.
- **소스코드 내 남아 있는 OTA 관련 흔적 및 인터페이스 (`[확인된 사실]`)**:
  1. **강제 업그레이드 광고 진입점 UI 모사** (`MainActivity.kt:62, 142-143, 276-299`, `toggleForceUpgradePreview()`): 블루투스 검색 버튼을 길게 누르면 원본 미니프로그램 `pages/ble/ble.wxml`의 `ffkjBootInto` 동작을 설명하는 대화상자(`"원본은 FFKJ-BOOT 이름의 BLE 광고를 시작합니다. 이 미리보기에서는 실제 BLE 광고를 시작하지 않습니다."`)만 띄우며 실제 BLE Peripheral 광고는 수행하지 않는다.
  2. **디버그 미리보기용 더미 프레임 타입 `0x52`** (`MainActivity.kt:65-71`, `debugFrameRunnable`): 가상 디버그 연결 모드에서 2.5초마다 `FrameCodec.encode(0x52, byteArrayOf(0x01, 0x00, 0x01))`을 생성해 화면 문자열로만 출력한다.
  3. **번들 아이콘 폰트의 업그레이드 글리프 잔존** (`app/src/main/assets/iconfont.ttf`, `NOTEBOOK_HANDOFF.md:99`): 원본 아이콘 폰트에 버전/업그레이드 글리프(`banben`, `banben1`, `gengxin`, `gengxin1`, `quanju_shengji`)가 포함되어 있으나, 실제 `RootInfoActivity.makeMy()`(`RootInfoActivity.kt:116-138`)에서는 버전 표시 행과 업데이트 버튼이 모두 생략되었다.
  4. **공통 BLE 계층(`FrameCodec.kt`, `BleLink.kt`)의 재사용 한계**: `FrameCodec.encode()`/`decode()`(`FrameCodec.kt:6-30`) 자체는 `payload.size <= 0xFFFF`(최대 65,535바이트, 2바이트 빅엔디안 길이 + 하위 1바이트 체크섬)를 지원하므로 부트로더의 `0x55`/`0x53`/`0x45`(15B payload) 및 `0x57`(1,026B payload) 프레임 포맷과 100% 호환된다. 그러나 상위 전송 계층인 `BleLink.kt`에 **청크 분할과 응답 대기/재시도가 없어** 현재 상태로는 OTA 전송기로 사용할 수 없다.

### 5.2 WebBLE 프로젝트(`tsl6-webble`)의 OTA 구현 및 동작 구조

한글화 Android 앱에 OTA가 없으므로, 비교 기준이 되는 WebBLE 프로젝트(`public/lib/tsl6-flash.js`, `public/app/pages/firmware.js`, `public/lib/tsl6-status.js`)의 OTA 구조를 9개 분석 항목별로 정리한다(`[확인된 사실]`).

1. **펌웨어 버전 조회 방식** (`public/lib/tsl6-settings.js:153-160`, `public/lib/tsl6-status.js:378-399`, `public/app/pages/firmware.js:308-311`):
   - `0xA0` 응답 페이로드의 `u[1]`을 부트로더 버전(`formatVersion(u[1] << 8)`), `u[2]`를 런타임 버전(`formatVersion(u[2] << 8)`)으로 해석한다.
   - `formatVersion(v)`는 16비트 정수를 4자리 대문자 HEX로 변환해 `"V" + h[0] + "." + h[1] + "." + h[2..3]` 형태로 포맷한다(예: `u[1] = 0x10` → `0x1000` → `"V1.0.00"`, `u[1] = 0x12` → `0x1200` → `"V1.2.00"`).
   - 제조사 미니프로그램은 서버(`fun=getinfo`) 응답값으로 화면 표시 버전(예: `V4.1.60`, `V4.1.50`)을 덮어쓰지만(`tsl6-status.js:409-410`, `status-vendor.mjs:517`), WebBLE는 서버 통신을 하지 않으므로 모듈이 `0xA0`에서 직접 보고한 바이트(`V1.0.00` 등)만 표시한다(`me.js:203-204`).
2. **펌웨어 파일 다운로드 및 로딩 구조** (`public/lib/tsl6-flash.js:18-35, 138-156`, `public/app/pages/firmware.js:48-97`):
   - 정적 사이트 같은 오리진 경로에서 `fetch(..., { cache: "no-store" })`로 바이너리를 가져온다:
     - `Secured build (recommended)`: `../runtime-nokey.bin` (백도어 고정 키 제거 패치본, 라이브 사이트에서만 서빙되며 Git 저장소에는 미포함)
     - `Prompt build v1 / v2`: `../runtime-prompt-v1.bin`, `../runtime-prompt.bin`
     - `Original build`: PBKDF2-SHA256(310,000회 반복) 패스프레이즈 검증(`origPassOk`) 통과 시에만 `../runtime.bin` 또는 `LQCross/TSL6-Firmware` GitHub Raw URL에서 로드.
3. **파일 포맷 및 무결성 검증 방식** (`public/lib/tsl6-flash.js:70-130`):
   - **지원 포맷 (`parseImage`)**: ① 전송 바이너리 포맷(`N × 1,026`바이트; 각 페이지는 `2바이트 빅엔디안 페이지 인덱스` + `1,024바이트 코드`) 또는 ② 제조사 서버 JSON 응답 포맷(`{"success": true, "hex": [...]}`).
   - **4단계 무결성 검증 (`checkPages`)**:
     1. 페이지 개수: `1 <= pages.length <= MAX_PAGES` (`Math.floor(0x17F00 / 1024) + 1 = 96` 페이지 이하; 기본 런타임은 `72` 페이지 = `73,728`바이트 코드, 총 파일 크기 `73,872`바이트).
     2. 페이지 크기 및 순차 인덱스: 모든 페이지 `pg.length === 1026` 및 `((pg[0] << 8) | pg[1]) === i`.
     3. 더미(Filler) 이미지 차단: 전체 코드 바이트 중 특정 단일 바이트 값이 **50%를 초과**하면 거부(제조사 서버가 `0x31` 채움 데이터를 내려보내 모듈을 벽돌로 만드는 현상 방지).
     4. 엔트리 명령어 검증: 첫 페이지 첫 명령어의 하위 7비트가 RISC-V `JAL` opcode(`(p[0][2] & 0x7f) === 0x6f`)인지 확인.
   - 추가 검증: 내장 빌드(`fetchKnown`) 로드 시 Web Crypto API(`crypto.subtle.digest("SHA-256", buf)`) 해시를 하드코딩된 `SECURED_SHA` 등과 대조한다(`tsl6-flash.js:139-145`).
4. **로컬 펌웨어 파일 지원 여부** (`public/app/pages/firmware.js:80-83, 212-215`):
   - 지원함 (`Image file on this device` 선택 시 `<input type="file" accept=".bin,.json,...">`로 로컬 `.bin` 및 서버 `.json` 파일 모두 로드·검증 가능).
5. **업데이트 전 사전 준비 절차** (`public/app/pages/firmware.js:100-156`, `public/lib/tsl6-flash.js:167-176`):
   - 화면 잠금 방지: `navigator.wakeLock?.request("screen")` 요청(`firmware.js:102`).
   - 사용자 확인 체크박스(`F.confirm`) 필수 게이트.
   - 위험 명령 경고 다이얼로그(`app.js` `gate()`) 우회: 부트로더의 10초 대기 창(`BOOT_WINDOW_MS = 10000`)을 놓치지 않기 위해 `link.request()`를 직접 호출(`firmware.js:2-3`).
   - **런타임 모드에서 시작할 때(`startAuto`)**: `0x55` (`01` + `status.slice(4, 18)`) 전송 → 약 200ms 후 링크 해제 대기 → 700ms 대기 → 8초간 `reconnectFast`로 자동 재연결 및 `0xA0` 조회 → 부트 상태(`inBoot`) 감지 시 자동 `runFlash()` 진입. *(참고: 위챗 미니프로그램이 수행하는 `OTA_PRECHECK` — AP 보조 활성 시 `0xA1 00` 선행 전송(`tsl6-status.js:417`) — 은 WebBLE `startAuto()`에서는 수행하지 않는다.)*
   - **이미 부트 모드(`TSL6-BOOT`)에서 시작할 때(`runFlash`)**: `inBoot(link.boot)` 확인 후 별도 초기화 명령 없이 곧바로 `flashPages()` 진입 → `0x55` (`01 + uid14(F.modId)`, 타임아웃 2,000ms, 최대 3회) → `0x53` (`01 + uid14(F.modId)`, 타임아웃 3,000ms, 최대 3회).
6. **업데이트 진행 상태 관리** (`public/app/pages/firmware.js:19-33, 105-108`, `public/lib/tsl6-flash.js:177-184`):
   - 모듈 스코프 싱글턴 객체 `F`(`busy`, `done`, `total`, `armed`, `restarting`, `msg`)에 상태를 유지하여 탭 이동/언어 전환 시에도 세션이 끊기지 않는다.
   - 페이지별 `0x57` 전송 시 `chunk > 20`이면 타임아웃 `1,200ms × 3회` 시도 후 실패 시 세션 `chunk`를 `20`바이트로 낮추어 `1,200ms × 10회` 추가 재시도한다(`tsl6-flash.js:178-180`).
7. **성공 및 실패 판정 조건** (`public/lib/tsl6-flash.js:169-188`):
   - `0x55` 성공: 응답 프레임 수신 **및** `(r.payload.length === 0 || r.payload[0] === 0)`. (`r === null`이거나 `r.payload[0] !== 0`이면 즉시 예외 종료).
   - `0x53` 성공: 응답 프레임 수신 **및** `(r.payload.length === 0 || r.payload[0] !== 0xff)`.
   - `0x57` 성공: 각 페이지마다 `0x57` 응답 프레임 수신(부트로더가 1KiB 소거·기록·Read-back 검증 성공 시에만 빈 응답 또는 확인 응답을 보냄). 10회 실패 시 예외 종료(모듈은 부트로더에 안전하게 잔류).
   - `0x45` 성공: `0x45` 응답 프레임 수신(타임아웃 3,000ms × 3회).
8. **재부팅 이후 정상 동작 검증 여부** (`public/app/pages/firmware.js:109`):
   - **자동 재연결 검증 미수행**: `0x45` 완료 후 `"Done. Unplug the module for 10 s and plug it in. Then connect again."` 안내 문구만 표시하며, 사용자가 수동으로 모듈 전원을 10초간 분리·재투입한 뒤 재연결하여 `TSL6` 광고명 및 런타임 상태를 확인하도록 위임한다.
9. **서버 의존 구간과 로컬 처리 구간**:
   - 제조사 서버(`iffrc.com`) 의존 구간 **0% (완전 제거)**. 내장 이미지(`runtime-nokey.bin` 등)를 정적 웹서버에서 `fetch`하는 단계만 HTTP를 사용하며, 로컬 `.bin` 파일 선택 시에는 100% 오프라인 로컬 브라우저 내에서 동작한다.

---

## 6. WebBLE 구현 분석

### 6.1 BLE 전송 계층 (`public/app/ble.js`) 상세 분석

1. **서비스 및 특성 선택 (`WebLink.attach`, `ble.js:195-210`)**:
   - `server.getPrimaryService("0000fff0-0000-1000-8000-00805f9b34fb")` 호출 후 `svc.getCharacteristics()` 전체 목록을 가져온다.
   - iOS Bluefy처럼 짧은 UUID(`"fff1"`)를 반환하고 `FFF2`를 먼저 나열하는 브라우저 호환을 위해 `short(c) === "fff1"`을 1순위로, `c.properties.notify`를 2순위로, `chars[0]`을 3순위로 선택한다(`[확인된 사실]`).
2. **GATT 쓰기 방식 고정 우선순위 (`WebLink.rawWrite`, `ble.js:231-237`)**:
   ```javascript
   async rawWrite(part) {
     const c = this.chr;
     const p = c.properties;
     if ((!p || p.write) && typeof c.writeValueWithResponse === "function") await c.writeValueWithResponse(part);
     else if (typeof c.writeValueWithoutResponse === "function") await c.writeValueWithoutResponse(part);
     else await c.writeValue(part);
   }
   ```
   - **[확인된 사실]** `TSL6-BOOT`의 `FFF1`은 `write`와 `writeWithoutResponse`를 모두 노출하므로(실기기 로그 확인), Android Chrome에서는 `p.write === true` 및 `typeof c.writeValueWithResponse === "function"` 조건이 성립하여 **모든 청크 전송에 항상 `writeValueWithResponse`(ATT Write Request, `0x12`)가 사용**된다.
3. **청크 크기 결정 및 폴백 (`ble.js:52-55, 71, 123-134`)**:
   - Android Chrome User-Agent는 Apple 정규식에 매칭되지 않으므로 기본값 `this.chunk = 240`바이트로 시작한다(`localStorage`의 `tsl6.chunk`로 수동 변경 가능: `me.js:100-103`).
   - **중요 디테일**: `writeFrame()`(`ble.js:123-134`)의 자동 20바이트 폴백은 **`rawWrite()`가 브라우저 예외(GATT Error)를 throw할 때만** 발동한다! 만약 GATT 계층에서는 ATT Write Response(ACK)가 정상 반환되고 모듈 애플리케이션 계층만 응답 Notification을 보내지 않는 경우(`request()` 타임아웃), `writeFrame()`은 에러로 간주하지 않으므로 `0x55` 단계에서는 자동으로 20바이트로 내려가지 않는다(`tsl6-flash.js:179`의 타임아웃 기반 `fallbackChunk`는 `0x57` 페이지 루프에만 걸려 있음).
4. **Notification 디코더 및 Request-Reply 매칭 (`ble.js:21-44, 86-111, 137-149`)**:
   - `Decoder.feed()`: 이전 청크 수신 후 `500ms` 이상 경과하면 `this.buf = []`로 리셋한다. `0x55 0x7F` 헤더 동기화 → `LEN <= 4096` 확인 → `6 + LEN` 바이트 도달 시 체크섬 `(sum(f[2..4+n]) & 0xff) === f[5+n]` 검증 후 `{ cmd, payload }`를 방출한다.
   - `LinkBase.onFrame()`: `cmd`가 `0xA0`/`0xA1`/`0xA3`이고 `inBoot(payload)`(`payload.length >= 16 && !(payload[3] & 1)`)가 참이면 **`this.boot = payload`, `this.status = null`**로 분리 저장하고 `"boot"` 이벤트를 발생시킨다(`ble.js:97-100`). 덕분에 부트로더의 짧은 상태 응답이 런타임 설정 화면(`S.status`)을 오염시키지 않는다.

### 6.2 참조 펌웨어(`public/runtime.bin`) 역어셈블리를 통한 모듈 측 프로토콜 검증

WebBLE 문서(`docs/miniapp-protocol.md:551-621`)의 설명을 교차 검증하기 위해 저장소에 포함된 `public/runtime.bin`(WCH `CH32V20x_BLE_LIB_V1.3` 기반 RISC-V RV32IMAC 코드, 로드 주소 `0x08008000`)의 실제 기계어를 정적 분석한 결과 다음 **3가지 핵심 사실**이 확인되었다(`[확인된 사실]`):

1. **모듈의 BLE 수신 파서(`0x08c18`~`0x08cc0`)는 바이트 단위 스트림 상태 머신이다**:
   - GATT 쓰기 콜백으로 들어오는 바이트를 1바이트씩 상태 머신(`State 0: 0x55` → `State 1: 0x7F` → `State 2: TYPE` → `State 3: LEN_H` → `State 4: LEN_L` → `State 5: PAYLOAD` 최대 `0x410(1,040)`바이트 누적 → `State 6: CHK`)에 통과시킨다. 즉 단일 21바이트 쓰기든 `20B + 1B` 분할 쓰기든 동일하게 재조립된다.
2. **모듈의 `UID14` 생성기(`0x0929c`~`0x092d2`)와 비교기(`0x092d4`~`0x09314`) 구조**:
   - WCH CH32V20x MCU의 96비트(12바이트) 칩 고유 ID 레지스터 `0x1FFFF7E8`~`0x1FFFF7F3`을 $U_0 \dots U_{11}$이라 할 때, 함수 `0x0929c(dst)`는 다음 두 번의 `memcpy`를 수행한다:
     - `0x092b0`: `memcpy(dst + 0, 0x1FFFF7EC, 8)` → $[U_4, U_5, U_6, U_7, U_8, U_9, U_{10}, U_{11}]$
     - `0x092ba`: `memcpy(dst + 8, 0x1FFFF7E8, 6)` → $[U_0, U_1, U_2, U_3, U_4, U_5]$
   - 그 결과 생성되는 14바이트 `UID14`는 앞의 2바이트(`dst[0..1]`)와 마지막 2바이트(`dst[12..13]`)가 모두 $[U_4, U_5]$로 동일하다(`0xA0` 빌더 `0x12f6c`가 `0x12fc8`에서 이 함수를 호출해 `payload[4..17]`을 채우므로 런타임 `0xA0`에서는 항상 `payload[16..17] == payload[4..5]`가 성립한다).
   - 비교 함수 `0x092d4(ptr, len)`는 `len != 14`(`0x092d4: c.li a5, 14; bne a1, a5, fail`)이거나 스택에 생성한 `0x0929c(sp)` 결과와 1바이트라도 다르면 `1`(불일치)을 반환한다.
3. **`0x55` 핸들러(`0x09ca6`~`0x09d06`)는 `UID14` 불일치 시 에러 패킷을 보내지 않고 무응답(`reply none`)으로 종료한다**:
   - 명령 디스패처(`0x13c96`~`0x13cb6`)는 비밀번호 인증 게이트(`0x13ce0`)보다 **먼저** `0x53`, `0x55`, `0x45`를 공유 OTA 핸들러(`0x09bc8`)로 라우팅한다.
   - `0x55` 분기(`0x09ca6`)는 `jal ra, 0x092d4`(`check_uid14(payload + 1, len - 1)`) 호출 직후 **`0x09cba: c.bnez a0, 0x09bec`** 명령으로 불일치(`a0 != 0`) 시 아무런 응답도 전송하지 않고 즉시 함수 에필로그(`0x09bec` → `c.jr ra`)로 복귀한다!
   - 반면 `0x53` 분기(`0x09d0a`~`0x09d52`)는 `UID14`가 틀리거나 타깃 바이트가 다르면 `payload[0] = 0xFF`(`0x09d4c: c.li a5, -1; sb a5, 0(a2)`)를 기록해 거부 응답 프레임을 회신한다.
   - *(주: `public/app/mock.js:90`과 `test/flash.mjs:106`은 `0x55` UID 불일치 시 `[0x01]`을 응답한다고 잘못 모사하고 있으나, 실제 펌웨어 코드는 **무응답(`reply none`)**으로 동작한다.)*

---

## 7. 두 프로젝트 간 상세 비교표

한글화 Android 앱(`tsl-korean-companion`), WebBLE 복구 프로젝트(`tsl6-webble`), 그리고 참조 Python 도구(`tools/tsl6_ble_flash.py`) 및 위챗 미니프로그램 프로토콜 명세(`docs/miniapp-protocol.md`, `test/*-vendor.mjs`)를 9대 중점 검토 항목 포함 전 영역에 걸쳐 비교한 표는 다음과 같다(`[확인된 사실]`).

| 비교 항목 | 한글화 Android 앱 (`tsl-korean-companion`) | WebBLE 프로젝트 (`tsl6-webble`) | 참조 Python 도구 (`tools/tsl6_ble_flash.py`) / 위챗 미니프로그램 동작 |
|---|---|---|---|
| **기반 기술 스택** | Kotlin 2.0.21 + Android Native `BluetoothGatt` (`app/build.gradle.kts:31-48`) | Vanilla ES Modules + Web Bluetooth API (`navigator.bluetooth`, `public/app/ble.js:184`) | Python `asyncio` + `bleak` (`tools/tsl6_ble_flash.py:30-33`) / WeChat `wx.*Bluetooth*` API |
| **기기 검색 및 필터링** | 무필터 `startScan()` 후 콜백에서 이름(`TSL\s*[6-9]` 또는 `FFKJ`) 및 `FFF0` 서비스 확인 + 3.5초 뒤 본딩 기기 폴백 (`MainActivity.kt:326-358, 425-443`) | `requestDevice` 필터(`services:[FFF0]`, `namePrefix:"TSL"`, `"FFKJ"`, `"SCRL-"`) 또는 `acceptAllDevices: true` (`app.js:230-234`, `ble.js:188-192`) | `BleakScanner` 8초 스캔 후 `FFF0` 또는 `"TSL"`/`"FFKJ"` 필터 (`tsl6_ble_flash.py:181-187`) |
| **GATT 서비스 / 특성 선택** | 고정 UUID `FFF0` → `FFF1` 직접 조회 (`MainActivity.kt:37-38, 613-614`) | `FFF0` 내 `getCharacteristics()` 열거 후 짧은 UUID `"fff1"` 우선 → `notify` 특성 → `chars[0]` 폴백 (`ble.js:203-206`) | 고정 UUID `FFF1` 조회 (`tsl6_ble_flash.py:143`) |
| **Notification 활성화** | `setCharacteristicNotification(true)` + CCCD `0x2902`에 `ENABLE_NOTIFICATION_VALUE` 기록 (`MainActivity.kt:628-634`) | `await chr.startNotifications()` (`ble.js:221`) | `await client.start_notify(CHR_UUID, cb)` (`tsl6_ble_flash.py:149`) |
| **실제 GATT 쓰기 방식 (`FFF1`: `write` + `writeNoResp` 동시 지원 시)** | **`WRITE_TYPE_NO_RESPONSE` 우선 선택** (`PROPERTY_WRITE_NO_RESPONSE` 먼저 검사: `BleLink.kt:183-187`) | **`writeValueWithResponse` 우선 선택** (`p.write` 먼저 검사: `ble.js:233`) | **`response=True` 우선 선택** (`"write" in props`: `tsl6_ble_flash.py:147, 160`) / 위챗은 실기기 로그 확인 필요 |
| **MTU 협상 및 패킷 분할 (Chunking)** | 연결 시 `requestMtu(247)` 호출하나 **패킷 분할 전혀 없음** (244B 초과 시 실패 위험: `MainActivity.kt:597`, `BleLink.kt:178-199`) | WebBLE는 MTU 조회 불가 → UA 기반 기본 `240B` (Apple `180B`) 슬라이스 분할 전송, 실패 시 `20B` 폴백 (`ble.js:52-55, 125-133`) | CLI `--chunk` 기본값 `20B` 슬라이스 분할 전송 (`tsl6_ble_flash.py:157-160, 244`) / 위챗 Android는 `MTU 247` 요청 후 `MTU-3`(최대 `244B`, 기본 `20B`) 분할 (`miniapp-protocol.md:27`) |
| **패킷 전송 간격** | 프레임 쓰기 완료(`onCharacteristicWrite`) 후 **`120ms` 지연** (`BleLink.kt:201-205`) | 청크 간 인위적 지연 없음 (`await writeValueWithResponse` ACK 직후 즉시 다음 청크 전송: `ble.js:125`) | `await write_gatt_char` 완료 직후 다음 청크 전송 (`tsl6_ble_flash.py:158-160`) |
| **명령 큐 / 응답 대기 / 재시도** | `ArrayDeque` 단방향 직렬 큐, **응답 매칭 및 타임아웃 재시도 없음** (`BleLink.kt:14, 44-49`) | Promise 직렬 큐(`this.queue`) + `waiters` 배열 기반 `request(cmd, payload, {timeout, tries})` 재시도 (`ble.js:74-75, 116-149`) | `asyncio.Queue` + `wait_for(timeout)` 루프 재시도 (`tsl6_ble_flash.py:162-177`) / 위챗은 청크당 쓰기 에러 최대 10회 재시도 (`miniapp-protocol.md:28`) |
| **수신 스트림 파싱 및 오류 처리** | `incomingBleBytes` 누적 파싱. **500ms 타임아웃 리셋 없음, 길이 상한(4096) 없음, `applyModuleResponse`에서 `checksumValid` 검사 누락 버그** (`MainActivity.kt:735-759`) | **500ms 무수신 시 버퍼 리셋**, `LEN > 4096` 폐기, **체크섬 불일치 프레임 즉시 폐기 및 로그 기록** (`ble.js:21-44`) | `Decoder.feed()` 체크섬 검증 후 불일치 프레임 폐기 (500ms 리셋은 미적용: `tsl6_ble_flash.py:51-76`) / 위챗은 500ms 리셋 + `LEN > 4096` 폐기 |
| **연결 직후 초기화 시퀀스** | `0xA0` 송신 → **+250ms 무조건 `0xA8` 비밀번호 송신** → +1000ms `0xD0`/`0xAB`/`0xBA` 조회 (`MainActivity.kt:640-653, 984-994`) | `0xA0` 단독 송신(`readStatus()`). 런타임 미인증 상태(`blank`)이거나 `A8 FF` 수신 시에만 비밀번호 요청; **부트 모드면 비밀번호 생략 후 Firmware 화면 이동** (`app.js:186-205, 253`) | `status` 서브커맨드는 `0xA0` 단독 송신, `flash` 서브커맨드는 **`0xA0` 없이 곧바로 `0x55` 송신** (`tsl6_ble_flash.py:194, 219`) |
| **Runtime vs Bootloader 구분 및 16B/18B `0xA0` 처리** | **구분 불가**: `payload.size < 35` 조건으로 16B/18B 부트 응답을 **전량 폐기** (`MainActivity.kt:790`) | `byte 3 bit 0`으로 구분 (`inBoot`: `len >= 16 && !(st[3]&1)`, `inRuntime`: `len >= 18 && (st[3]&1)`). **단, 18B 부트 응답에서도 `bytes 16..17`은 무시하고 `bytes 4..15`(12B)만 추출** (`tsl6-flash.js:38-39`, `tsl6-settings.js:161`) | `status`에서 18B 전체 HEX와 `rpl[4:16]` 출력, `flash`는 사용자가 `--id`(24-hex) 수동 입력 (`tsl6_ble_flash.py:198-200, 253`) |
| **부트로더 버전별(`V1.0` vs `V1.2`) 분기** | 미구현 (`u[1]` 버전 바이트 자체를 읽지 않음) | **분기 없음**: UI에 `Bootloader V1.0.00` 표시만 할 뿐 플래싱은 `V1.2.00` 단일 규칙(`uid14 = id[4:12]+id[0:6]`) 고정 (`firmware.js:310`, `tsl6-flash.js:43-51`) | **분기 없음**: 주석에 `boot image (V1.2.00)` 기준임을 명시 (`tsl6_ble_flash.py:4`) / 위챗 `ota.js`는 차분 테스트에서 스텁 처리되어 미검증 (`status-vendor.mjs:151, 154`) |
| **OTA 플래싱 및 모의 테스트 수준** | OTA 미구현 (`FrameCodecTest` 등 코덱 단위 테스트 4종만 존재) | OTA 구현 완료. 단, `test/flash.mjs`와 `mock.js`는 **16바이트 `V1.2.00` 합성 응답 및 가짜 링크만 테스트**하며 위챗 `ota.js` 원본 대조 테스트가 없음 | 실기기 미검증 스크립트 (`README.md:187`: `"It is not yet tested on hardware."`) |

---

## 8. 실제 장애 로그와 소스코드 대조

사용자 제공 장애 환경(Section 4) 및 실제 장애 로그 분석 결과(Section 5)를 WebBLE 소스코드 라인 단위로 역추적하여, **실제로 실행된 코드 경로와 내부 상태**를 재구성한 결과는 다음과 같다.

### 8.1 타임라인별 코드 실행 경로 대조

```mermaid
sequenceDiagram
    participant U as 사용자 (Galaxy S25 Ultra / Chrome)
    participant FW as firmware.js & app.js
    participant BLE as ble.js (WebLink, chunk=240→20)
    participant BOOT as TSL6-BOOT (Bootloader V1.0.00)

    U->>FW: https://tsl6-app.surge.sh/#flash 접속 및 Connect 클릭
    FW->>BLE: pickDevice() → WebLink.open() → attach()
    BLE->>BOOT: GATT Connect → FFF0/FFF1 선택 → startNotifications()
    FW->>BLE: link.readStatus() → request(0xA0, [], tries=3, timeout=2000)
    BLE->>BOOT: writeValueWithResponse(55 7F A0 00 00 A0) [6 bytes]
    BOOT-->>BLE: Notify FFF1: 55 7F A0 00 12 [00 10 10 00 + 14B] CHK (25~63ms, 총 4회 모두 성공)
    BLE->>FW: inBoot(payload) == true → emit("boot", payload[0..17])
    FW->>FW: decodeStatus(payload) → bootVer=0x10 ("V1.0.00"), F.modId = hex(payload[4..15]) [payload[16..17] 버림!]
    U->>FW: Secured build 로드 (runtime-nokey.bin, 72 pages, Image OK) & Confirm 체크
    U->>FW: "Flash runtime" 클릭 (1차: chunk = 240 bytes)
    FW->>BLE: flashPages() → request(0x55, [01, ...uid14(F.modId)], timeout=2000, tries=3)
    loop 1~3회차 (chunk = 240B: 21바이트 단일 writeValueWithResponse)
        BLE->>BOOT: 55 7F 55 00 0F 01 [14B Permuted UID] CHK (21 bytes, GATT ACK 정상)
        Note over BOOT: 무응답 (2000ms 타임아웃, reply none)
    end
    BLE-->>FW: return null → throw "0x55 prepare failed (reply none). Wrong module ID, or not in boot mode"
    U->>BLE: Device 탭에서 Bytes per BLE write를 240 → 20 bytes로 변경
    U->>FW: "Flash runtime" 재시도 (2차: chunk = 20 bytes)
    loop 4~6회차 (chunk = 20B: 20바이트 + 1바이트 분할 writeValueWithResponse)
        BLE->>BOOT: Chunk 1 (20B) + Chunk 2 (1B) (GATT ACK 정상)
        Note over BOOT: 무응답 (2000ms 타임아웃, reply none)
    end
    BLE-->>FW: return null → throw "0x55 prepare failed (reply none)..." (0x53, 0x57 미실행)
```

### 8.2 로그 항목별 소스코드 정밀 검증

1. **`웹앱 빌드 2026-11-18` 및 `#flash` 진입 (`[확인된 사실]`)**:
   - `public/app/app.js:399`: `if ((location.hash === "#firmware" || location.hash === "#flash") && PAGES.firmware) { switchTab("me"); go("firmware"); return; }`에 의해 `#flash` 해시는 즉시 `Device` 탭 위의 `Firmware` 서브페이지(`public/app/pages/firmware.js`)를 마운트한다.
   - `public/app/pages/me.js:11`의 `APP_BUILD = "2026-11-18"`이 캡처 JSON(`public/app/pages/log.js:34`)의 `build` 필드에 기록된다.

2. **`0xA0` 상태 조회 4회 요청 / 4회 정상 응답 (25ms, 63ms, 42ms, 52ms), payload 18바이트, 시작 4바이트 `00 10 10 00` (`[확인된 사실]`)**:
   - **바이트별 디코딩 결과 (`public/lib/tsl6-settings.js:153-165`, `public/lib/tsl6-status.js:378-399`)**:
     - `payload[0] = 0x00`: `typeHint = 0` (부트로더/런타임 공통 고정값; 앱은 기본 설정값 `S.hwType = 6` 유지: `app.js:20`)
     - `payload[1] = 0x10`: `bootVer = 0x10` → `formatVersion(0x10 << 8)` = **`V1.0.00`** *(주의: WebBLE 원작자가 역분석·테스트한 기기는 `0x12` = **`V1.2.00`** 이었음: `docs/miniapp-protocol.md:77`)*
     - `payload[2] = 0x10`: `runVer = 0x10` → `V1.0.00` (부트로더가 보고하는 기본 런타임 슬롯 메이저 바이트)
     - `payload[3] = 0x00`: `flags = 0x00` → `bit 0 == 0`이므로 `inBoot(payload)`(`tsl6-flash.js:39`: `st.length >= 16 && !(st[3] & 1)`)가 **`true`**, `inRuntime(payload)`는 **`false`**로 정확히 판정된다.
     - `payload[4..15]` (12바이트): `decodeStatus()`가 `out.moduleId` (24자리 HEX 문자열)로 추출하여 `firmware.js:175`의 `F.modId` 입력란에 자동 기입한다.
     - **`payload[16..17]` (마지막 2바이트)**: `inBoot()` 분기(`ble.js:97-100`)에서는 `this.boot = fr.payload`로 보관되지만, `firmware.js:174-175`와 `tsl6-flash.js:43-51`은 `s.moduleId`(12바이트)만 사용하므로 **마지막 2바이트는 플래싱 인자 생성 과정에서 완전히 버려진다.**
   - **4회 응답의 의미**: 최초 연결 시 자동 `link.readStatus()`(`app.js:253`) 1회 + 사용자가 상태 확인(`Device > Module reply > Read`: `me.js:97`) 또는 재연결 과정에서 수행한 3회를 포함해 **4회 모두 25~63ms 이내에 무결한 체크섬으로 수신**되었다. 이는 **BLE 물리 계층, GATT `FFF1` Notification 구독, `writeValueWithResponse` 기반 송신 경로(최소 단문 프레임), `Decoder` 프레임 파서가 모두 완벽히 정상 작동 중**임을 증명한다.

3. **`runtime-nokey.bin` (`Secured build`, `72 pages`, `Image OK`) 검증 통과 (`[확인된 사실]`)**:
   - `firmware.js:50` → `tsl6-flash.js:146` `fetchSecured()`가 라이브 서버의 `runtime-nokey.bin`(73,872바이트 = `72 × 1,026`바이트)을 내려받아 SHA-256(`7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af`) 일치 여부 및 `checkPages()` 4대 조건(페이지 인덱스 `0..71`, 비-더미 코드, 첫 명령어 RISC-V `JAL`, 슬롯 크기 이내)을 모두 통과했다.

4. **`0x55` 준비 명령: 240바이트 설정 3회 무응답 + 20바이트 설정 3회 무응답 = 총 6회 무응답 (`[확인된 사실]` + `[추론]`)**:
   - **왜 자동으로 내려가지 않고 각각 3회씩 총 6회가 기록되었는가 (`[확인된 사실]`)**:
     - `flashPages()`(`tsl6-flash.js:169`)의 `link.request(0x55, arg, { timeout: 2000, tries: 3 })`는 1회 실행당 정확히 **3회**만 시도하며, 타임아웃에 의한 자동 20바이트 폴백(`fallbackChunk`)은 `0x55`가 아니라 `0x57` 페이지 쓰기(`tsl6-flash.js:179`)에만 구현되어 있다.
     - 또한 `writeFrame()`(`ble.js:126-133`)의 예외 기반 20바이트 폴백이 발동하지 않았다는 것은, **240바이트 설정(21바이트 단일 쓰기)에서의 3회와 사용자가 `chunk=20`으로 변경한 뒤 재시도한(20바이트 + 1바이트 분할 쓰기) 3회 모두 Android Chrome의 `writeValueWithResponse()`가 GATT 에러 없이 모듈 BLE 스택으로부터 ATT Write Response(ACK)를 정상 수신했음**을 뜻한다!
   - **송신된 정확한 바이트 구조**:
     - 프레임 총 길이: **21바이트** = `55 7F` (2B) + `55` (cmd, 1B) + `00 0F` (길이 15, 2B) + `01` (`TARGET_RUNTIME`, 1B) + `UID14` (14B) + `CHK` (1B).
     - 사용자 검증대로 WebBLE의 `uid14()` 치환 규칙 및 `encode()` 체크섬 계산 결과는 실제 송신 로그와 일치한다. 즉 **브라우저나 JS 런타임의 오작동이 아니라, WebBLE가 의도한 `V1.2.00` 규격의 21바이트 `0x55` 프레임을 모듈(`Bootloader V1.0.00`)이 수신한 뒤 애플리케이션 계층에서 무응답으로 무시(Drop)한 것**이다.

5. **오류 메시지(`Wrong module ID, or not in boot mode`)와 실제 실패 원인의 정합성 (`[확인된 사실]`)**:
   - `tsl6-flash.js:170`:
     ```javascript
     if (r === null || (r.payload.length && r.payload[0] !== 0))
       throw new Error(`0x55 prepare failed (reply ${r ? lhex(r.payload) : "none"}). Wrong module ID, or not in boot mode`);
     ```
   - `"or not in boot mode"`는 현재 기기와 무관하다(`0xA0`의 `payload[3] == 0x00` 및 광고명 `TSL6-BOOT`로 부트 모드임이 이미 확정됨).
   - 반면 **`"Wrong module ID"`(정확히는 부트로더 `V1.0.00`이 기대하는 `UID14` 바이트열과 WebBLE가 조립한 `UID14` 바이트열의 불일치, 또는 `V1.0.00`의 `0x55` 프로토콜 상이)**는 `runtime.bin` 역어셈블리(`0x09cba`: UID 불일치 시 응답 없이 즉시 리턴 → `reply none`)와 정확히 부합한다!

---

## 9. 장애 원인 가설 및 검증 결과

9개 가설을 각각 독립적으로 검토한 결과는 다음과 같다. *(확률 수치는 임의로 부여하지 않으며, 코드·기계어·실측 로그 근거에 따라 가능성을 `높음 / 중간 / 낮음 / 판단 불가`로 판정한다.)*

### 가설 1. 부트로더 V1.0(`V1.0.00`)과 V1.2(`V1.2.00`)의 구현 차이
- **가능성**: **높음**
- **근거**:
  1. `[확인된 사실]` WebBLE의 부트로더 복구 로직은 전적으로 **부트로더 `V1.2.00`(`0xA0` 헤더 `00 12 10 00`)의 정적 분석과 단일 실차 테스트**만으로 구현되었으며(`tools/tsl6_ble_flash.py:4`, `docs/miniapp-protocol.md:77`), 소스 전체에 `bootVer`에 따른 분기가 없다.
  2. `[확인된 사실]` 장애 모듈은 `0xA0` 헤더가 `00 10 10 00`인 **부트로더 `V1.0.00`**이다.
  3. `[확인된 사실]` 동일 모듈에 대해 **위챗 미니프로그램은 부트로더 진입·핸드셰이크·100% 전송까지 성공**한 반면, WebBLE는 `0xA0` 4회 성공 직후 `0x55`에서만 6회 모두 무응답을 겪었다.
  4. `[확인된 사실]` WebBLE의 차분 테스트(`test/status-vendor.mjs:151, 154`)에서 원본 미니프로그램의 OTA 모듈(`AD777A77BD32C12FCB1112700B513A93.js`)이 스텁으로 제외되어, 위챗 미니프로그램에 존재하는 `V1.0.00` 지원 로직이 WebBLE로 이식되지 않았을 구조적 공백이 확인되었다.
  5. `[추론]` 부트로더 `V1.0.00`과 `V1.2.00` 사이에 ① `0xA0` 응답 내 ID 바이트 배치 차이(`V1.0.00`은 이미 `UID14`로 조립된 14바이트를 보내거나 원시 12바이트를 그대로 비교), 또는 ② `0x55` 준비 명령의 페이로드 규격/존재 여부 차이가 있을 가능성이 가장 높다.
- **반대 근거**:
  - `[확인된 사실]` `55 7F` 프레임 구조, `FFF0`/`FFF1` UUID, `0xA0` 요청 및 18바이트 상태 응답 길이는 `V1.0.00`과 `V1.2.00`이 동일하다.
  - 부트로더 `V1.0.00`의 롬 덤프나 위챗 `ota.js` 원문 없이는 `V1.0.00` 내부 비교식을 단독 확정할 수 없다.
- **추가 확인에 필요한 자료**:
  - 원본 위챗 미니프로그램 언팩 소스의 OTA 모듈(`AD777A77BD32C12FCB1112700B513A93.js` 및 `pages/my/my.js` 업데이트 호출부).
  - 장애 시점 WebBLE `0xA0` 18바이트 응답 전문(특히 `payload[4..5]`와 `payload[16..17]` 비교).
  - 위챗 미니프로그램으로 업데이트 시도 시 캡처한 Android `btsnoop_hci.log`.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  1. 오프라인에서 원본 미니프로그램의 `AD777A77BD32C12FCB1112700B513A93.js`를 정적 분석하여 `bt_ver`(`0x10` vs `0x12`) 분기 및 `0x55`/`0x53` 페이로드 생성 코드를 확인한다(실기기 연결 불필요).
  2. 이미 수집된 WebBLE 로그의 `rx A0 (18)` 바이트열에서 `payload[16..17]`이 `payload[4..5]`와 일치하는지 확인한다(실기기 연결 불필요).

---

### 가설 2. 기기 상태 데이터(`0xA0`) 해석 차이 (16바이트 vs 18바이트 및 `UID14` 추출 규칙)
- **가능성**: **높음** *(가설 1의 구체적 발현 메커니즘)*
- **근거**:
  1. `[확인된 사실]` `runtime.bin` 역어셈블리(`0x0929c`, `0x12fc8`) 결과, 런타임 `V1.0.00`의 `0xA0` 응답 `payload[4..17]`(14바이트)은 이미 `[ChipUID[4..11], ChipUID[0..5]]`로 치환된 `UID14`이며, 따라서 **`payload[16..17]`이 `payload[4..5]`와 동일한 값으로 반복**된다(`docs/miniapp-protocol.md:66`과 일치). 또한 원본 위챗 미니프로그램의 공통 UID 추출 함수 `getUidUint8Array`(`test/vendor-diff.mjs:25`)는 치환 없이 `buf.slice(4, 18)` 14바이트를 그대로 가져온다.
  2. `[확인된 사실]` 반면 WebBLE(`firmware.js:174`, `tsl6-settings.js:161`, `tsl6-flash.js:43-51`)는 부트로더 `0xA0`가 18바이트로 도착해도 `payload[16..17]`을 버리고 `payload[4..15]`(12바이트)만 꺼내어 무조건 `raw[4:12] + raw[0:6]` 치환을 수행한다.
  3. `[추론]` 만약 부트로더 `V1.0.00`이 런타임 `V1.0.00`과 같은 `0x0929c` 함수를 호출해 **이미 치환된 `UID14`를 18바이트(`00 10 10 00` + 14B `UID14`)로 내려보내고 있다면**, WebBLE의 `uid14()` 호출은 **이중 치환(Double-Permutation)**을 일으켜 잘못된 14바이트를 생성하게 된다. 반대로 부트로더 `V1.0.00`이 `0xA0`에는 원시 ChipUID를 담고 `0x55`에서도 치환 없는 원시 바이트(`payload[4..17]`)를 기대하는 구조라 하더라도 WebBLE의 강제 치환은 불일치를 일으킨다.
  4. `[확인된 사실]` `0x55` 핸들러(`runtime.bin` `0x09ca6`~`0x09cba`)는 `UID14`가 불일치할 때 **아무 응답도 보내지 않고 종료(`reply none`)**하므로 실제 장애 로그와 100% 일치한다.
- **반대 근거**:
  - `[확인된 사실]` 부트로더 `V1.2.00`(`00 12 10 00`, 18바이트 응답)에서는 `payload[4..15]`에 `uid14()` 치환을 적용한 결과로 실차 플래싱이 성공했다(`docs/miniapp-protocol.md:77`, `tsl6-flash.js:42`).
- **추가 확인에 필요한 자료**:
  - 장애 모듈의 WebBLE `rx A0 (18)` 로그 원문과 기존에 정상 동작할 때 확인된 모듈의 24자리 Device ID(또는 MAC 주소 `payload[12..17]` 역순 값).
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - **1단계(완전 오프라인)**: 장애 로그의 `rx A0 (18)`에서 ① `payload[4..15]`가 기존에 알고 있던 모듈 ID와 같은지(아니면 4바이트 시프트된 관계인지), ② `payload[16..17] == payload[4..5]`인지 확인한다.
  - **2단계(비파괴 읽기/준비 확인)**: 위챗 `ota.js`에서 확인된 정상 `UID14` 산출 규칙만 적용하여 `0x55` 단일 명령의 응답(`0x55 00`) 수신 여부만 확인한다. `README.md:163-174` 및 `runtime.bin` `0x09ca6`~`0x09d44` 분석 결과, **`0x55`(prepare)는 UID 일치 여부만 검사하고 부트 플래그 변경(`0x53`)이나 플래시 페이지 소거/기록(`0x57`)을 일절 수행하지 않는다**(단, 임의 바이트 무차별 대입이 아니라 위챗 `ota.js` 분석으로 확정된 정규 규칙 검증에 한해 수행).

---

### 가설 3. BLE 전송 방식의 차이 (`Write With Response` vs `Write Without Response`)
- **가능성**: **중간**
- **근거**:
  1. `[확인된 사실]` 기기의 `FFF1` 특성은 `write`와 `writeWithoutResponse`를 모두 지원한다.
  2. `[확인된 사실]` 한글화 Android 앱(`BleLink.kt:183-187`)은 `WRITE_TYPE_NO_RESPONSE`를 사용하는 반면, WebBLE(`public/app/ble.js:233`)는 `writeValueWithResponse`만 고정 사용하며 초기 버전에 있던 쓰기 방식 전환 UI(`8b78fa8:public/index.html:243`의 `wtype`)가 제거되었다.
  3. `[추론]` 일부 임베디드 BLE 스택 설정이나 특정 페이로드 길이 조건에서 위챗 미니프로그램이 `Write Without Response`를 사용하고 부트로더 `V1.0.00`이 이에 최적화되어 있을 가능성을 완전히 배제할 수는 없다.
- **반대 근거**:
  - `[확인된 사실]` 동일한 WebBLE 세션에서 동일한 `writeValueWithResponse`로 전송한 **`0xA0`(6바이트)는 4회 모두 25~63ms 만에 정상 응답**했다. 따라서 부트로더 `V1.0.00`이 `ATT_WRITE_REQ`(`Write With Response`) 자체를 처리하지 못하는 것은 아니다.
  - `[확인된 사실]` 240B 설정(21B 단일 쓰기)과 20B 설정(20B+1B 분할 쓰기) 모두에서 `writeValueWithResponse` Promise가 예외 없이 resolve(GATT ACK 수신)되었다.
- **추가 확인에 필요한 자료**:
  - 위챗 미니프로그램 연결 시 캡처한 Android `btsnoop_hci.log`(ATT 레이어에서 `0x12 Write Request`를 쓰는지 `0x52 Write Command`를 쓰는지 확인).
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - `btsnoop_hci.log`에서 위챗 미니프로그램의 ATT Opcode를 오프라인 확인하거나, 로컬 진단 도구에서 읽기 전용 명령인 **`0xA0`**를 `Write Without Response`와 `Write With Response`로 각각 보내 응답성을 비교한다.

---

### 가설 4. 업데이트 전 초기화 절차 누락
- **가능성**: **중간**
- **근거**:
  1. `[확인된 사실]` WebBLE는 부트 모드 연결 시 `0xA0` 1회 조회 외에 어떠한 사전 명령도 보내지 않고 곧바로 `0x55`를 송신한다(`app.js:253`, `firmware.js:100-110`).
  2. `[확인된 사실]` 원본 위챗 미니프로그램의 `AD777A77BD32C12FCB1112700B513A93.js`(OTA 전용 모듈)는 WebBLE 개발 시 `node:vm` 차분 테스트에서 스텁 처리되어(`test/status-vendor.mjs:151, 154`), 부트로더 `V1.0.00` 진입/준비 시 위챗이 추가로 전송하는 선행 프레임이 있는지 검증되지 않았다.
- **반대 근거**:
  - `[확인된 사실]` 부트로더 `V1.2.00`에서는 선행 초기화 명령 없이 `0x55` → `0x53` → `0x57` → `0x45`만으로 복구가 성공했다(`README.md:139-145`).
  - `[확인된 사실]` 부트로더는 런타임 설정 영역과 분리되어 동작하므로 BLE 비밀번호(`0xA8`) 인증을 요구하지 않는다(`app.js:195-204`, `runtime.bin` `0x13c96`에서도 OTA 명령은 비밀번호 게이트 이전에 위치).
- **추가 확인에 필요한 자료**:
  - 원본 위챗 미니프로그램 언팩 파일 중 `AD777A77BD32C12FCB1112700B513A93.js` 소스코드 또는 위챗 업데이트 시 `btsnoop_hci.log`.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - `AD777A77BD32C12FCB1112700B513A93.js`의 `ready()` 및 상태 전이 코드를 정적 독해하여 `0x55` 이전에 호출되는 `ble.tx(...)`가 존재하는지 코드로 확인한다.

---

### 가설 5. 펌웨어 파일 호환성 문제 (`runtime-nokey.bin` 및 제조사 서버 이미지)
- **가능성**: **높음 (위챗 100% 완료 후 `TSL6-BOOT` 부트루프 원인)** / **낮음 (WebBLE `0x55` 무응답의 직접 원인)**
- **근거**:
  1. `[확인된 사실]` **위챗 부트루프 측면**: `V4.1.60` → `V4.1.50` 다운그레이드 이후 위챗에서 100% 성공 메시지가 표시됨에도 재부팅 후 `TSL6-BOOT`로 복귀하는 현상은, `tsl6-webble/README.md:134-138`에 문서화된 제조사 서버(`iffrc.com/ffkj/user/ble.php`, `fun=update`)의 **더미 이미지(`0x31` 10페이지) 반환 버그** 또는 부트로더 `V1.0.00`/모듈 하드웨어와 다운그레이드 이미지 간 비호환으로 앱 슬롯 실행 직후 크래시·복귀하는 증상과 일치한다(`[추론]`).
  2. `[확인된 사실]` 또한 WebBLE의 `runtime-nokey.bin`(`Secured build`)은 2026년 6월 `V1.0.00` 런타임 덤프(부트 `V1.2.00` 기기에서 추출, `8b78fa8:README.md:67`에서 `"It is not the newer 4.1.60 build"`로 명시) 기반이므로, 추후 `0x55` 통과 후 실제 기록하기 전에 기존 `V4.1.60` + `Bootloader V1.0.00` 모듈과의 호환성 검토가 필요하다.
- **반대 근거**:
  - `[확인된 사실]` **WebBLE `0x55` 실패 측면**: `0x55` 프레임(`01 + UID14`, 15B payload)에는 펌웨어 이미지 바이트가 **전혀 포함되지 않으며**(`tsl6-flash.js:54-58, 169`), `0x57` 페이지 전송은 시작조차 되지 않았다. 따라서 `runtime-nokey.bin` 파일 내용은 `0x55` 6회 무응답의 원인이 될 수 없다.
- **추가 확인에 필요한 자료**:
  - 위챗 미니프로그램 업데이트 시 `iffrc.com` 서버가 응답한 `fun=update` 페이로드(또는 위챗 `btsnoop_hci.log` 내 `0x57` 패킷의 데이터 바이트 — `0x31` 반복 여부 및 총 페이지 수 확인).
  - 동일 하드웨어 세대(`Bootloader V1.0.00` / `V4.1.60`)의 정상 런타임 덤프 존재 여부.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - 확보된 펌웨어 파일이나 위챗 캡처 데이터에서 추출한 페이지를 `python tools/tsl6_ble_flash.py check <IMAGE>`(또는 `inspectImage()`)에 입력하여 페이지 수, 인덱스, `0x31` 더미 비율, 첫 명령어 RISC-V `JAL`(`0x6F`), `"CH32V20x_BLE_LIB"` 포함 여부를 오프라인 검사한다.

---

### 가설 6. WebBLE 자체 구현 오류
- **가능성**: **중간** *(프레임 인코딩/체크섬 산술 버그 가능성은 **낮음**, `18바이트` 부트 상태 일부 절단 및 `V1.0.00` 미지원 설계 결함 가능성은 **중간~높음**)*
- **근거**:
  1. `[확인된 사실]` `firmware.js:174-175`(`if (s.moduleId && !F.modId) F.modId = s.moduleId;`)는 `F.modId`가 비어 있을 때만 자동 채우므로, 이전 입력값이 남아 있으면 갱신되지 않는 UI 상태 관리 결함이 있다.
  2. `[확인된 사실]` `decodeStatus()`(`tsl6-settings.js:161`)와 `firmware.js`가 18바이트 부트 응답의 `payload[16..17]`을 버리고 `bootVer`(`0x10`)를 무시한 채 `V1.2.00` 전용 `uid14()`를 일괄 적용하는 프로토콜 계층 누락이 존재한다.
  3. `[확인된 사실]` `tsl6-flash.js:170`의 예외 메시지가 무응답(`reply none`)과 비정상 부트 모드를 혼합 표기하여 원인 진단을 흐린다.
- **반대 근거**:
  - `[확인된 사실]` `ble.js:10-19`의 `encode()` 프레임/체크섬 생성, `Decoder.feed()` 파싱, `LinkBase.request()` 대기열 로직에는 코드 버그가 없으며, 사용자께서도 실제 송신 로그가 WebBLE의 모듈 ID 규칙 및 체크섬 계산식과 정확히 일치함을 이미 확인하였다.
- **추가 확인에 필요한 자료**:
  - 장애 시점 WebBLE `Log and capture`(`tsl6-capture-*.json` 또는 텍스트 로그) 전문.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - 로그 전문의 `rx A0` 바이트열과 `tx 55 7F 55 ...` 바이트열을 오프라인 스크립트로 대조하여 `F.modId` 오염이나 인코딩 이상이 없었음을 재확인한다.

---

### 가설 7. 패킷 분할 및 MTU 문제
- **가능성**: **낮음**
- **근거**:
  - `[확인된 사실]` `0xA0` 요청은 **6바이트**(`<= 20B`)인 반면 `0x55` 요청은 **21바이트**(`> 20B`, 기본 BLE 최소 ATT 페이로드 20바이트를 1바이트 초과)다.
- **반대 근거**:
  1. `[확인된 사실]` `chunk = 240`(21바이트 단일 쓰기 3회)뿐 아니라 **`chunk = 20`(20바이트 + 1바이트 분할 쓰기 3회)**에서도 모두 GATT 에러 없이 전송 완료 후 동일하게 무응답이었다.
  2. `[확인된 사실]` 모듈이 보낸 `0xA0` 응답 프레임 자체가 **24바이트**(`6 + 18`바이트)로 정상 수신되었고, 위챗 미니프로그램은 동일 부트로더에 **1,032바이트짜리 `0x57` 프레임**을 분할 전송하여 100%까지 완료했으므로 부트로더 `V1.0.00`의 멀티 청크 스트림 재조립기(`runtime.bin` `0x08c18`과 동일 구조)는 정상 동작한다.
- **추가 확인에 필요한 자료**:
  - WebBLE 로그 상단의 `notify #1: <N> bytes` 기록(`ble.js:217`).
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - 기존 WebBLE 로그에서 `notify #1`이 `24 bytes`인지(`ATT_MTU >= 27` 협상 완료 증명) 또는 `20 bytes` + `notify #2: 4 bytes`인지(`ATT_MTU == 23`) 확인한다.

---

### 가설 8. Notification 수신 처리 문제
- **가능성**: **낮음**
- **근거**:
  - `[확인된 사실]` `Decoder.feed()`(`ble.js:24, 40`)는 500ms 이상 간격이 벌어지면 버퍼를 비우고, 체크섬이 맞지 않는 프레임은 드롭한다.
- **반대 근거**:
  1. `[확인된 사실]` 같은 연결의 같은 `FFF1` Notification 리스너로 `0xA0` 응답 4회가 100% 정상 수신되었다.
  2. `[확인된 사실]` 만약 `0x55`에 대해 단 1바이트라도 Notification이 도착했다면 `ble.js:146`의 `55: no reply (try a/3; notifications so far: <rawCount>)` 로그에서 `rawCount`가 증가하거나 `bad checksum` 경고가 찍힌다.
- **추가 확인에 필요한 자료**:
  - WebBLE 로그의 `notifications so far: <N>` 수치 변화 여부.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - 보유 중인 WebBLE 로그에서 6회의 `0x55` 시도 동안 `notifications so far` 카운트가 고정되어 있는지 오프라인으로 확인한다.

---

### 가설 9. 응답 타임아웃 및 전송 타이밍 문제
- **가능성**: **낮음**
- **근거**:
  - `[확인된 사실]` `ble.js:125`는 20바이트 분할 쓰기 시 두 청크 사이에 별도 지연을 두지 않는다(Android 앱 `BleLink.kt:204`는 프레임 간 120ms 지연 적용).
- **반대 근거**:
  1. `[확인된 사실]` 모듈의 `0xA0` 실제 응답 속도는 **25~63ms**로 매우 빠르며, `0x55`는 플래시 지우기가 없는 메모리 내 비교 연산임에도 **회당 2,000ms씩 총 6회(12초 이상)** 동안 지연 응답조차 전혀 오지 않았다.
  2. `[확인된 사실]` `chunk = 240` 시도에서는 분할 자체가 없는 단일 21바이트 쓰기였음에도 무응답이었으므로 청크 간 간격 문제가 아니다.
- **추가 확인에 필요한 자료**:
  - WebBLE 로그의 `tx`~`warn` 타임스탬프 간격.
- **실제 펌웨어를 기록하지 않고 검증할 수 있는 방법**:
  - 기존 WebBLE 로그 타임스탬프에서 각 시도가 정확히 2,000ms 대기 후 타임아웃되었고 이후 늦게 도착한 `rx 55`가 없음을 확인한다.

### 9.1 가설 종합 요약 매트릭스

| 순위 | 가설 항목 | 판정 가능성 | 대상 장애 구간 | 비파괴(No-Flash) 검증 수단 |
|---|---|---|---|---|
| **1** | **부트로더 V1.0과 V1.2의 구현 차이** | **높음** | WebBLE `0x55` 무응답 | 원본 위챗 `ota.js` 정적 분석 + `btsnoop_hci.log` 대조 |
| **2** | **기기 상태 데이터(`0xA0` 18B) 해석 및 `UID14` 추출 차이** | **높음** | WebBLE `0x55` 무응답 | 보유 로그의 `rx A0` `bytes 4..5` vs `16..17` 오프라인 비교 |
| **3** | **펌웨어 파일 호환성 (서버 더미 이미지 / 버전 호환)** | **높음**(위챗 부트루프)<br>**낮음**(WebBLE `0x55`) | 위챗 100% 후 `TSL6-BOOT` 복귀 | 위챗 서버 응답 / 이미지 파일 `inspectImage` 오프라인 검사 |
| **4** | **BLE 전송 방식 차이 (`WithResponse` vs `WithoutResponse`)** | **중간** | WebBLE `0x55` 무응답 | `btsnoop_hci.log` ATT Opcode(`0x12` vs `0x52`) 확인 |
| **5** | **업데이트 전 초기화 절차 누락** | **중간** | WebBLE `0x55` 무응답 | 원본 위챗 `ota.js` `ready()` 호출 시퀀스 정적 확인 |
| **6** | **WebBLE 자체 구현 오류 (`bootVer` 미분기, `bytes 16..17` 절단)** | **중간** | WebBLE `0x55` 무응답 | 보유 로그 `rx A0` ↔ `tx 55` 바이트 대조 및 단위 테스트 |
| **7** | **패킷 분할 및 MTU 문제** | **낮음** | WebBLE `0x55` 무응답 | 보유 로그 `notify #1` 바이트 길이(`24B` vs `20B`) 확인 |
| **8** | **Notification 수신 처리 문제** | **낮음** | WebBLE `0x55` 무응답 | 보유 로그 `notifications so far` 카운트 고정 여부 확인 |
| **9** | **응답 타임아웃 및 전송 타이밍 문제** | **낮음** | WebBLE `0x55` 무응답 | 보유 로그 타임스탬프 간격(2,000ms × 6회) 확인 |

---

## 10. 코드 수정 가능성 및 권장 접근법

3가지 향후 개발 방안을 6대 평가 기준으로 비교 분석한 결과는 다음과 같다.

### 10.1 세 가지 개발 방안 상세 비교표

| 평가 기준 | 방안 1. 기존 WebBLE 프로젝트 수정 (`gunsight1/tsl6-webble`) | 방안 2. 한글화 Android 앱 BLE 계층 활용 (`tsl-korean-companion`) | 방안 3. 로컬 환경 독립 진단 프로그램 개발 (`tools/tsl6_ble_flash.py` 확장 등) |
|---|---|---|---|
| **기존 코드 재사용 가능 범위** | **매우 높음 (약 85~90%)**<br>`ble.js`(큐/청킹/디코더), `tsl6-flash.js`(4단계 이미지 검증, `55/53/57/45` 파이프라인, 20B 폴백), `firmware.js`, `log.js`(캡처 내보내기) 그대로 재사용 가능 | **낮음 (약 25~35%)**<br>`FrameCodec.kt`와 기본 스캔/연결만 재사용 가능. OTA 코드 `0%`, `MainActivity.kt:790` 35B 미만 폐기, 자동 `0xA8`/`0xD0`/`0xAB`/`0xBA` 송신 간섭, `BleLink.kt`에 **청킹 및 `request/reply` 재시도 전무** | **높음 (약 75~80%)**<br>저장소 내 `tools/tsl6_ble_flash.py`(268줄, `bleak` 기반 `scan`/`check`/`status`/`flash`) 골격이 이미 존재하여 진단 기능만 덧붙이면 즉시 사용 가능 |
| **개발 난이도** | **낮음 ~ 중간**<br>빌드 도구 없는 순수 ES Module이므로 `tsl6-flash.js`/`ble.js`/`firmware.js` 최소 수정 후 정적 서빙만으로 스마트폰 Chrome에서 즉시 구동 | **높음**<br>`BleLink` 전송 계층 재설계(MTU 청킹 + Coroutine `request` 타임아웃/재시도) + 부트 모드 세션 격리 + 이미지 검증기 + OTA UI 신규 구현 및 APK 빌드 필요 | **낮음**<br>단일 Python 스크립트 수정만으로 구현 가능하며 Web Bluetooth 보안 제약 없이 MTU·WriteType·원시 패킷 로깅을 완전 제어 가능 (단, 차량 근처 노트북 필요) |
| **추가 확보가 필요한 자료** | 공통 필수: ① 장애 시점 WebBLE 로그 전문, ② 원본 미니프로그램 `ota.js`(`AD777A...js`) 또는 위챗 `btsnoop_hci.log`, ③ 모듈 호환 정상 런타임 이미지(`.bin`) | 방안 1과 동일한 3종 자료 + Android 기기별 GATT `onCharacteristicWrite` / MTU 동작 실측 테스트 | 방안 1과 동일한 3종 자료 |
| **실기기 없이 검증 가능한 범위** | **매우 넓음 (약 90%)**<br>Node.js에서 `test/flash.mjs` 확장 + 원본 위챗 `ota.js`를 `node:vm`에 로드하는 **신규 차분 테스트(`test/ota-vendor.mjs`)**로 실기기 연결 전 바이트 단위 100% 일치 검증 가능 | **제한적 (약 50%)**<br>코덱/파서 JVM 단위 테스트는 가능하나, Android `BluetoothGatt` 비동기 콜백·청크 스트리밍·타이밍은 실기기 테스트 필수 | **넓음 (약 85%)**<br>오프라인 이미지 검증, 로그 파서, 가상 transport 기반 프로토콜 시퀀스 단위 테스트 가능 |
| **데이터 손실 및 기기 손상 위험** | **낮음**<br>부트로더 하드웨어 주소 제한(`0x08008000`~`0x0801FF00`만 허용, 부트로더/설정 영역 불변) + 검증된 `inspectImage()` 더미 차단 내장 | **중간**<br>신규 작성해야 할 청킹/상태 머신 코드 분량이 많고, 기존 `MainActivity`의 자동 런타임 폴링(`0xA8`, `0xD0`, `0xAB`, `0xBA`) 및 `BleConnection` 공유와 충돌할 위험 존재 | **매우 낮음 (진단 모드 시 0%)**<br>읽기 전용 `status`/프로토콜 진단 모드와 실제 쓰기(`--yes` 필수)를 CLI 플래그로 엄격히 물리 분리 가능 |
| **권장 우선순위** | **2순위 (실제 차량 복구 실행 주력 도구)** | **3순위 (복구 완료 후 장기 통합 과제로만 검토)** | **1순위 (오프라인 차분 검증 및 비파괴 사전 진단 도구)** |

### 10.2 단계별 권장 실행 로드맵

> [!IMPORTANT]
> **원칙: "프로토콜 규격 오프라인 확정 → 비파괴 읽기 전용 진단 → 검증된 이미지 복구"**
> 모듈 ID 검증을 우회하거나 임의의 UID 조합을 무차별 전송(Brute-force)하지 않는다. 반드시 기존 로그와 원본 위챗 OTA 코드를 통해 **부트로더 `V1.0.00`의 정규 프로토콜**을 먼저 확정한 뒤 수정한다.

1. **Phase 1 — 무접촉 오프라인 규격 확정 (실기기 전송 없음, 위험도 0%)**:
   - 보유 중인 WebBLE 장애 로그 전문 분석(`rx A0` 18바이트의 `bytes 4..17` 구조 및 `notify #1` 크기 확인).
   - 원본 미니프로그램 언팩 파일(`HANDOFF.md:67`에 언급된 `wxapkg-safe`)에서 OTA 모듈(`AD777A77BD32C12FCB1112700B513A93.js`) 또는 위챗 `btsnoop_hci.log`를 확보해 부트로더 `V1.0.00`의 정규 `0x55`/`0x53` 생성 규칙과 GATT Write Type을 확인.
   - `tsl6-webble`에 `test/ota-vendor.mjs`(`node:vm` 차분 테스트)를 작성하여 위챗 OTA 모듈이 `00 10 10 00 ...` 18바이트 상태 응답을 받았을 때 송신하는 정확한 바이트열과 100% 일치하는지 로컬 PC에서 검증.
2. **Phase 2 — 로컬 진단 도구(`tools/tsl6_ble_flash.py` 또는 WebBLE 진단 모드) 비파괴 확인**:
   - 플래시 쓰기(`0x53`, `0x57`)를 차단한 읽기/준비 진단 모드로 `0xA0` 응답 바이트, 협상된 MTU, `FFF1` Write Type 동작만 확인.
3. **Phase 3 — `gunsight1/tsl6-webble` 포크 수정 및 복구 수행**:
   - `public/lib/tsl6-flash.js`, `public/app/ble.js`, `public/app/pages/firmware.js`에 확정된 `Bootloader V1.0.00` 호환 분기(및 필요 시 Write Type 선택 옵션, 상세 진단 로그)를 반영하고 `node test/flash.mjs` + `node test/ota-vendor.mjs` 통과 후 스마트폰 Chrome에서 안전하게 복구.

---

## 11. 추가 확보가 필요한 자료

후속 원격/로컬 개발 에이전트가 추측 없이 단 한 번에 정확한 패치를 작성하기 위해 확보해야 할 자료 목록과 각 자료의 용도는 다음과 같다.

| 우선순위 | 확보 필요 자료 | 확보 경로 / 방법 | 확인하려는 핵심 기술 질문 |
|---|---|---|---|
| **P0 (즉시 가능)** | **WebBLE 실기기 장애 로그 전문** (`Log and capture` 복사본 또는 `tsl6-capture-*.json`, 민감정보 마스킹 가능하되 바이트 간 동일성 패턴은 유지) | 사용자 보유 로그 ("실제 로그 전문은 필요시 별도 제공 가능") | 1. `rx A0 (18)`에서 `payload[16..17]`이 `payload[4..5]`와 일치하는가? (이중 치환 여부 즉시 판별)<br>2. `notify #1: N bytes`가 `24`인가 `20`인가? (실제 협상 MTU 확인)<br>3. `55: no reply` 로그의 `notifications so far` 카운트가 불변인가? |
| **P0 (최우선)** | **원본 위챗 미니프로그램 언팩 소스의 OTA JS 파일** (`AD777A77BD32C12FCB1112700B513A93.js`, `601BF826BD32C12F067D90215E313A93.js`, `pages/my/my.js`) | `HANDOFF.md:65-68`에 기록된 이전 작업 PC의 `F:\workspace\tsl-electronic-module-1.2.7-ko\work\wxapkg-safe` 또는 PC 위챗 캐시 언팩본 | 1. 위챗 미니프로그램이 `bt_ver == 0x10`(`V1.0.00`)일 때 `0x55` 페이로드의 `UID14`를 어떻게 조립하는가?<br>2. `0x55` 이전에 보내는 별도 명령이나 `Write Without Response` 지정 여부가 있는가? |
| **P1 (권장)** | **위챗 미니프로그램 업데이트 시도 시의 Android `btsnoop_hci.log`** | Galaxy 스마트폰 `개발자 옵션 → 블루투스 HCI 스누프 로그 활성화` 후 위챗 연결 기록 → `adb bugreport` 추출 | 1. 위챗이 실제로 성공시킨 `0xA0` → `0x55` → `0x53` 패킷의 정확한 바이트열 및 ATT Write Opcode(`0x12` vs `0x52`) 실측 확정<br>2. 위챗이 `0x57`로 기록한 페이지가 정말 제조사 서버의 `0x31` 더미(10페이지)였는지 확인 |
| **P1 (권장)** | **모듈의 기존 정상 동작 시점 식별 정보 및 하드웨어 세대(`hw_ver`)** | 과거 위챗 화면 캡처 또는 백업 기록 (제공 시 앞뒤 일부 마스킹 구조 비교) | 1. 정상 런타임에서 표시되던 24자리 Device ID와 현재 부트 모드 `0xA0`의 `payload[4..15]` 간 오프셋/회전 관계 확정<br>2. 기존 `V4.1.60` 모듈이 표준 TSL6(`hw_ver` 6 또는 8)이며 June 2026 `runtime-nokey.bin`과 호환되는지 확인 |

---

## 12. 후속 개발을 위한 기술 인수인계

다른 AI 개발 에이전트가 본 리포트를 입력받아 후속 검증 및 코드 수정을 즉시 수행할 수 있도록 핵심 파일, 함수 시그니처, 프로토콜 불변식, 수정 포인트 및 주의사항을 정리한다.

### 12.1 프로토콜 핵심 스펙 요약 (Reference Card)

- **GATT 프로파일**:
  - Service UUID: `0000FFF0-0000-1000-8000-00805F9B34FB`
  - Characteristic UUID: `0000FFF1-0000-1000-8000-00805F9B34FB` (`write`, `writeWithoutResponse`, `notify` 공용)
- **공통 프레임 구조**:
  ```text
  [0] 0x55 | [1] 0x7F | [2] TYPE | [3] LEN_H | [4] LEN_L | [5 .. 5+LEN-1] PAYLOAD | [5+LEN] CHK
  CHK = (TYPE + LEN_H + LEN_L + sum(PAYLOAD)) & 0xFF
  ```
- **메모리 맵 안전 경계 (`CH32V20x` 플래시, `tsl6-webble/README.md:169-173`, `public/lib/tsl6-flash.js:10`)**:
  - 부트로더 영역: `0x08000000` ~ `0x08007FFF` (32 KiB — BLE `0x57` 핸들러 쓰기 불가, 덮어쓰기 위험 없음)
  - 런타임 앱 슬롯: `0x08008000` ~ `0x0801FF00` (최대 96 페이지 × 1 KiB; 표준 런타임 이미지는 72 페이지 = 73,728 바이트)
  - 설정/페어링/활성화 영역: `0x08077800` ~ `0x08077FFF` (플래싱 시 보존됨)
- **`0xA0` 부트로더 상태 응답 (18바이트 실측 구조)**:
  - `payload[0]`: `0x00` (typeHint)
  - `payload[1]`: `bt_ver` 메이저 바이트 (`0x10` = `V1.0.00`, `0x12` = `V1.2.00`)
  - `payload[2]`: `fw_ver` 메이저 바이트 (`0x10` = `V1.0.00`)
  - `payload[3]`: 상태 플래그 (`bit 0 == 0` → Bootloader Mode, `bit 0 == 1` → Runtime Mode)
  - `payload[4..17]` (14바이트): 모듈 식별자 구간
    - `Runtime V1.0.00` (`runtime.bin` `0x0929c`): `[ChipUID[4..11], ChipUID[0..5]]` (14B `UID14`, `payload[16..17] == payload[4..5]`)
    - `Bootloader V1.2.00` (`tsl6-flash.js:43-51`): `payload[4..15]`가 `ChipUID[0..11]`이므로 `uid14 = raw[4:12] + raw[0:6]` 변환 필요
    - `Bootloader V1.0.00`: **Section 11의 P0 자료(로그 전문 + 위챗 `ota.js`) 대조로 `payload[4..17]` 직사용 여부 확정 필수**

### 12.2 저장소별 후속 작업 수정 대상 파일 및 핵심 라인 맵

#### 1) `gunsight1/tsl6-webble` (권장 주력 수정 대상)
- **`public/lib/tsl6-settings.js`**
  - `decodeStatus(p)` (`153-179행`): 현재 `u.length >= 18`일 때 이미 `out.uid14 = u.slice(4, 18)`을 추출하고 있으나 `firmware.js`에서 이를 사용하지 않고 `out.moduleId`(`u.slice(4, 16)`)만 사용한다. 부트 상태에서도 18바이트 전체(`u.slice(4, 18)`)와 `u[16..17] == u[4..5]` 패턴 여부를 진단 정보로 노출하도록 확장할 것.
- **`public/lib/tsl6-flash.js`**
  - `uid14(id)` (`43-51행`) 및 `bootArg(uid)` (`54-58행`): P0 자료 검증 결과에 따라 `bootVer`(`0x10` vs `0x12`) 또는 18바이트 부트 페이로드 기반의 정규 `UID14` 선택 함수를 분리 설계할 것 (`uid14FromBootStatus(bootPayload)` 형태 권장).
  - `flashPages(link, pages, uid, ...)` (`167-189행`): `0x55` 실패 시 에러 메시지를 `r === null`(무응답 타임아웃)과 `r.payload[0] !== 0`(명시적 거부 코드)로 명확히 분리하고, 현재 감지된 `bootVer`를 로그에 함께 남길 것.
- **`public/app/ble.js`**
  - `WebLink.rawWrite(part)` (`231-237행`): P0/P1 자료에서 `Write Without Response` 필요성이 확인될 경우, `LinkBase`에 선택적 `writeMode` (`"auto"` | `"with-response"` | `"without-response"`) 옵션을 두어 `writeValueWithoutResponse` 전환이 가능하도록 확장할 것.
  - `WebLink.attach()` (`213-220행`): 진단 정확도를 높이기 위해 부트 모드에서는 처음 3개뿐 아니라 모든 Notification 수신 바이트 수 및 원시 프레임 로그를 누락 없이 기록하도록 개선 가능.
- **`public/app/pages/firmware.js`**
  - `onBus("boot", ...)` (`173-178행`): `!F.modId` 조건 때문에 이전 세션 문자열이 남는 문제를 점검하고, 부트 페이로드 원문(마스킹 가능한 진단 뷰) 및 부트로더 버전(`V1.0.00` vs `V1.2.00`) 호환 상태를 UI에 명시할 것.
- **`test/flash.mjs` 및 신규 `test/ota-vendor.mjs`**
  - `public/app/mock.js:79, 90`의 두 가지 실기기 괴리(① 부트 `0xA0`가 18바이트가 아닌 16바이트로 고정된 점, ② `0x55` UID 불일치 시 무응답 `null`이 아니라 `[1]`을 반환하는 점)를 실기기 동작에 맞게 보강하고, 원본 미니프로그램 `AD777A77BD32C12FCB1112700B513A93.js`가 확보되면 `node:vm` 차분 테스트(`test/ota-vendor.mjs`)를 추가할 것.

#### 2) `gunsight1/tsl-korean-companion` (참고: 장기적으로 Android 앱에서 부트 모드 상태를 표시하거나 지원하려는 경우 수정 필수 지점)
- **`app/src/main/java/kr/tsl/companion/MainActivity.kt`**
  - `757-759행` (`applyModuleResponse`): `val frame = FrameCodec.decode(value) ?: return` 직후 **`if (!frame.checksumValid) return` 체크섬 검증 누락 버그** 수정 필요.
  - `735-755행` (`acceptBleBytes`): 500ms 패킷 간 타임아웃 버퍼 리셋 및 `payloadSize > 4096` 방어 로직 추가 필요.
  - `790행`: `if (frame.type != 0xA0 || frame.payload.size < 35) return` 조건을 분리하여, `payload.size >= 16 && (payload[3].toInt() and 1) == 0`인 경우 **부트로더 모드(`TSL6-BOOT`)로 별도 인식**하고 불필요한 `0xA8`/`0xD0`/`0xAB`/`0xBA` 자동 폴링(`641-653행, 984-994행`)을 중단하도록 격리해야 함.
- **`app/src/main/java/kr/tsl/companion/BleLink.kt`**
  - `178-205행` (`drain`, `onWriteComplete`): `onMtuChanged`에서 협상된 실제 `mtu`를 저장하고 `(mtu - 3).coerceAtMost(240)` 단위로 프레임을 슬라이스 전송하는 청킹 계층과, 명령 타입별 `CompletableDeferred<TslFrame?>` 기반 응답 대기/재시도 API가 선행 구현되어야만 256B 테이블(`0xAB`/`0xBA`) 및 향후 OTA(`0x57` 1,026B 페이지)를 안정적으로 전송할 수 있음.
- **`app/src/main/java/kr/tsl/companion/BleConnection.kt`**
  - `59-64행` (`writeSpeedCmd`): `char.value = frame` 누락 버그 존재(실차 CAN 송신 전 반드시 점검 필요).

### 12.3 후속 에이전트 안전 수칙 (Safety Guardrails)

1. **절대 금지 명령**: 제조사 서버 연동 리셋/블랙리스트/활성화 명령인 `0xAD`, `0xAE`, `0xAF`는 어떠한 경우에도 생성하거나 전송하지 말 것(`docs/miniapp-protocol.md:274-276`).
2. **인증 및 UID 검증 우회 금지**: 부트로더의 `0x55`/`0x53` `UID14` 검증을 우회하거나 무차별 대입 패킷을 실기기에 연속 송신하지 말 것.
3. **더미 이미지 검증 강제**: 어떠한 경로(로컬 파일, 서버 JSON 캡처 등)로 확보한 펌웨어 이미지라도 플래싱 코드 진입 전 반드시 `checkPages()`(페이지 인덱스 순차성, 단일 바이트 50% 초과 더미 차단, 첫 명령어 RISC-V `JAL` `0x6F` 확인)를 통과해야만 전송 가능하도록 게이트를 유지할 것.
4. **민감 식별자 보호**: 향후 로그 분석 결과나 테스트 픽스처를 커밋할 때 실제 모듈의 4자리 BLE 비밀번호, 17자리 차량 VIN, 24자리 Module ID, 6바이트 MAC 주소는 반드시 합성 데이터(Synthetic Fixture) 또는 마스킹 값으로 대체할 것.
