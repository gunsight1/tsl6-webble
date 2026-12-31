# tsl6-webble/ v2.8 사전 검증 보고서

**WB-28-00 · 2026-12-30 KST · Linux / Node v24.24.0 · 공개 포크 기준**

공개 Secured 이미지는 조회 당시 정상적으로 내려받을 수 있었다. 맥 로컬 파일의 존재 여부, 사용자 기기의 호환성, 실제 Prepare 승인과 복구 여부는 각각 미확인이다.

## 1. 검증 대상과 출처

- [검토한 커밋](https://github.com/gunsight1/tsl6-webble/tree/efaf5b1cbf57c1312a31b0f886d9050cc332d0d2)의 [빌드 정의 및 파서](https://github.com/gunsight1/tsl6-webble/blob/efaf5b1cbf57c1312a31b0f886d9050cc332d0d2/public/lib/tsl6-flash.js)와 [배포 사이트 스크립트](https://tsl6-app.surge.sh/lib/tsl6-flash.js)의 SECURED_SHA 및 상대 경로를 대조했다. 일반 파일 선택과 기본 빌드 로드는 [펌웨어 화면 소스](https://github.com/gunsight1/tsl6-webble/blob/efaf5b1cbf57c1312a31b0f886d9050cc332d0d2/public/app/pages/firmware.js)에서 확인했다.
- 지정된 [공개 Secured 파일](https://tsl6-app.surge.sh/runtime-nokey.bin)에서 HTTP 200과 `application/octet-stream`을 확인했다. 다운로드 중 인증정보, 계정, 장치 정보는 보내지 않았다.
- 73,872바이트, 페이지 72개, 인덱스 0~71, 페이지당 1,026바이트, 인덱스를 제외한 합계 73,728바이트였다. 전체 SHA-256은 아래와 같다.

```text
7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af
```

이는 공개 프로젝트가 지정한 파일과 일치한다는 근거다. 제조사의 서명, 적합한 차량 및 하드웨어, V4.1.60·V4.1.50 배포 원본이라는 근거는 없다. 12월 28일 휴대폰 로그에는 해시 앞부분만 남아 있어 당시 내려받은 파일 전체와의 동일성도 미확정이다.

## 2. 같은 데이터를 두 함수에 전달한 결과

원본을 메모리에 복사해 대조군을 만들었다. `fetchSecured`에는 응답을 주입했고 `inspectImage`에는 같은 바이트를 직접 넣었다. 세 입력 모두 파일명은 동일하게 유지했다.

| 입력 | 전체 바이트 | 원본 해시 일치 | fetchSecured | inspectImage 결과 |
|---|---:|---|---|---|
| 배포 파일 | 73,872 | 예 | 통과 | 72페이지, 문제 0건 |
| 마지막 한 페이지를 뺀 사본 | 72,846 | 아니오 | 거부 | 71페이지, 문제 0건 |
| 데이터 1비트를 바꾼 사본 | 73,872 | 아니오 | 거부 | 72페이지, 문제 0건 |

`efaf5b1`의 `inspectImage`는 구조가 맞으면 모르는 빌드에도 페이지를 반환한다. `fetchSecured`는 전체 해시를 별도로 검사한다. 기준 커밋에는 v2.7.1의 `flashAllowed` 필드가 없다. 이 실험은 두 함수가 판정하는 범위의 차이를 확인했다. 맥 코드와 UI를 통해 실제 쓰기까지 허용되는지는 아직 검증하지 않았다.

## 3. 호환성 근거

- 포크 [README의 참조 이미지 설명](https://github.com/gunsight1/tsl6-webble/blob/efaf5b1cbf57c1312a31b0f886d9050cc332d0d2/README.md#L172-L176)과 [기존 아카이브](https://github.com/jfryton/TSL6-Firmware)는 부트 V1.2.00 및 런타임 V1.0.00을 구분한다. 사용자 장치의 부트 V1.0.00과 같은 조합으로 볼 수 없다.
- [프로토콜 문서 73행](https://github.com/gunsight1/tsl6-webble/blob/efaf5b1cbf57c1312a31b0f886d9050cc332d0d2/docs/miniapp-protocol.md#L73)의 실측도 상태 응답 본문이 18바이트다. 길이가 같아도 Prepare 처리 규칙과 이미지 호환성은 미확정이다.
- 확인한 공개 프로젝트 문서와 이슈 목록에서 **부트 V1.0.00 실물 + 동일 이미지 전체 해시 + 정상 Prepare 승인**을 함께 입증하는 기록은 찾지 못했다. 부재를 단정하지 않는다.
- 기준 코드의 부트 Prepare에는 페이지 데이터가 들어가지 않는다. 이미지 확보는 이후 절차에 필요한 준비다. 앞서 관측된 알림 증가 0건의 원인은 여전히 모른다.

## 4. 재현용 도구와 결과

아래 명령은 키트의 `scripts/`와 `test/`를 프로젝트에 병합한 다음 프로젝트 루트에서 실행한다. 이 환경에서는 별도 임시 HOME과 공개 기준 코드 사본을 사용했다. 맥의 기존 파일과 브랜치는 건드리지 않았다.

```sh
node --test test/tsl6-webble__v2_8__verify_secured.test.mjs
node scripts/tsl6-webble__v2_8__verify_secured.mjs --fetch
node scripts/tsl6-webble__v2_8__verify_secured.mjs --check
node test/tsl6-webble__v2_8__image_paths.mjs
```

- 도구 테스트 4/4 통과. 잘린 파일, 중복 인덱스, 다른 해시, 잘못된 HTTP 본문과 기존 캐시 보존을 검사했다.
- Node에서 공개 HTTPS 다운로드, 새 임시 캐시에 권한 0600으로 저장, 재호출 시 캐시 재사용, 오프라인 재검사와 별도 파일 검사까지 성공했다. 이 환경의 첫 온라인 실행은 시스템 프록시를 쓰기 위해 Node의 `--use-env-proxy` 옵션을 사용했다.
- 기본 파일은 `~/.local/share/tsl6-webble/secured/<전체 SHA-256>/runtime-nokey.bin`이다. `--check`는 저장된 파일만 읽는다. `--file 경로`는 지정한 파일만 읽는다. `--fetch`는 캐시가 없을 때만 지정된 공개 주소를 요청한다. 기존 파일이 다르면 덮어쓰지 않는다.
- 테스트의 종료 코드만으로 UI 차단을 판단하지 않는다. `unobserved`는 해당 필드가 확인되지 않았다는 뜻이다. `uiChecked`는 이 도구에서는 항상 false다.
- 실물 BLE 연결, 장치 쓰기, 제조사 API 호출은 0건이다. 키트에는 펌웨어 및 변형본을 넣지 않았다.
