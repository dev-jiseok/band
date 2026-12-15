# Band Archive

[PC](preview/desktop.png) · [모바일](preview/mobile.png) · [녹음 선택](preview/external-audio.png)

[band-archive](band-archive/)에 웹앱과 선택형 외부 녹음 워커가 함께 있다. 개인 배포 설정은 공개 저장소에서 제외했다.

## 처음 내려받은 경우

저장소 최상위에서 아래 명령으로 로컬 설정을 준비한 뒤 [개발 가이드](band-archive/README.md#개발)를 따른다. 이미 있는 개인 설정은 유지된다.

```sh
mkdir -p band-archive/.openai
cp -n hosting.example.json band-archive/.openai/hosting.json
cd band-archive
```

Sites에 배포하려면 이 설정에 본인의 프로젝트 ID를 추가한다. 배포 사이트에서 외부 녹음을 처리할 경우 band-archive/local/.site-origin에 자신의 사이트 주소를 저장한다.

- [설치, 사용법 및 테스트](band-archive/README.md)
- [외부 녹음 연결 가이드](band-archive/local/README.md)
- [초기 개발 계획과 녹음 확장](PLAN.md)
- [예시 이미지 파일과 생성 프롬프트](band-archive/ARTWORK.md)

## 구현 결과

- app/Archive.tsx, app/globals.css, public/에 한국어 홈, 반응형 탭, 악보와 일정, 연습 예시, 홈 화면 설치 정보를 추가했다.
- app/store.ts, app/api/archive/route.ts, db/schema.ts, drizzle/에 한 밴드의 접근 권한, 파일과 합주 기록, 녹음 필드 및 검증을 구현했다.
- app/Uploader.tsx, app/youtube.ts와 local/에 내장 음성 기본값, 선택한 WAV의 로컬 동기화·승인·검증과 동일한 YouTube 비공개 업로드 경로를 연결했다.

내장 음성은 MP4 하나로 등록한다. 같은 합주에서 별도 녹음한 WAV가 있으면 두 파일을 함께 선택한다. 승인한 음원 교체는 중단 후 복구할 수 있다. 악보 파일명으로 곡과 파트를 자동 입력하고, 기존 합주와 일정은 상세 화면에서 수정할 수 있다.

## 자동 검증

`band-archive`에서 npm 의존성과 [녹음 도구](band-archive/local/README.md#준비)를 설치한 뒤 `npm run qa`를 실행한다. 일회용 DB, 파일 저장소, 녹음 워커를 사용한다. `npm run qa -- --long`은 2시간짜리 합성 영상 검사도 포함한다. [검사별 실행 방법](band-archive/README.md#자동-검증)

린트, TypeScript, 배포 빌드, Node 테스트 24개와 Python 테스트 8개, API와 워커 통합 검사를 통과했다. 2시간 합성 저해상도 영상과 8kHz 모노 WAV에서 2초 시차를 2000.01ms로 추정했다. YouTube 전송 검사는 모의 응답을 사용했다. 실제 채널 업로드, iPhone 홈 화면 설치, 실제 Insta360 녹음·시점 회전과 장시간 5.7K 변환 성능은 별도 검증 대상이다.
