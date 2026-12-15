# Band Archive

한 밴드가 합주, 악보, 피드백, 일정을 공유하는 한국어 웹앱이다. Vinext(Next.js App Router 호환)와 TypeScript, Sites 인증, D1과 R2를 사용한다. [개발 계획](PLAN.md) · [예시 이미지](ARTWORK.md) · [녹음 처리](local/README.md)

## 처음 사용하기

1. 소유자 전용 상태에서 소유자 계정으로 사이트를 먼저 연다. 처음 인증한 사용자가 이 밴드의 관리자가 된다. 멤버에게 사이트를 공유하기 전 프로필에서 관리자 표시를 확인한다.
2. 프로필의 ‘예시 자료 표시’를 끄면 연습용 화면이 사라진다. 예시 사진은 생성 이미지이며 예시 연주와 악보는 자체 제작한 연습 패턴이다. 표시된 곡의 실제 음원과 악보는 포함하지 않는다.
3. 멤버 관리에서 로그인 이메일을 추가하고 Sites 공유 화면에서 같은 사람에게 사이트 열람 권한을 준다. 두 권한이 모두 필요하다. 앱은 이메일을 보내지 않는다. 탈퇴 시 두 곳에서 권한을 회수하고 YouTube 시청 권한도 확인한다.
4. PC의 업로드 또는 휴대폰 하단 + 를 누른다. 합주 영상은 YouTube 링크와 세트리스트 시간을 등록하면 된다. 날짜·장소·파트, 곡명 및 시간으로 찾는다. 같은 곡명의 악보가 연결된다. PDF·PNG·JPG는 파일당 20MB, 별도로 공유하는 MP3·AAC는 50MB까지 지원한다. 같은 곡·아티스트·파트의 파일은 이전 버전과 연결된다. 업로드한 파일은 직접 삭제할 때까지 비공개로 보관한다.
5. iPhone에서 Safari로 열어 공유 메뉴에서 ‘홈 화면에 추가’를 누른다. ‘웹 앱으로 열기’가 보이면 활성화한다. 네트워크와 인증이 필요하다. 기기별 로그인 상태에 따라 홈 화면에서 다시 로그인해야 할 수 있다.

## YouTube

- 수동 링크 등록과 시청에 별도 녹음 장비나 워커는 필요 없다. 초대받은 웹 멤버도 YouTube의 비공개 영상 시청 권한은 따로 받아야 한다. 임베드가 막히면 ‘YouTube에서 열기’를 이용한다. 일부 공개 링크 유출 및 커버곡 재생 제한에 유의한다. 멤버와 공유 권리자의 동의를 먼저 확인한다.
- 파일 자동 전송은 관리자가 Google Cloud 프로젝트에서 YouTube Data API v3 및 [OAuth 웹 클라이언트](https://developers.google.com/identity/oauth2/web/guides/use-token-model)를 설정한 경우만 동작한다. 배포한 사이트의 origin을 승인된 JavaScript 원본에 추가하고 앱 프로필 설정에는 공개 클라이언트 ID만 입력한다. 클라이언트 시크릿은 필요 없다.
- ‘합주 영상 등록’에서 MP4를 끌어놓거나 파일을 고른다. 기본값은 내장/직결 음성 그대로다. 별도 녹음일 때만 같은 합주의 WAV를 추가한다. 제목·장소·날짜와 동의를 확인하고 비공개 업로드를 누른다. [업로드](https://developers.google.com/youtube/v3/docs/videos/insert) 전용 권한을 사용하고 [재개 가능한 전송](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)으로 브라우저에서 YouTube로 직접 보낸다. 사이트는 영상과 WAV 원본을 받지 않는다.
- 전송 중에는 창과 기기를 켜 둔다. 같은 창에서는 확인된 위치부터 재시도한다. 인증 토큰과 전송 URL은 메모리에만 있어 탭을 닫으면 전송 세션을 잃는다. 업로드 직후 연결이 끊기거나 세션이 만료되면 Studio에서 중복 여부를 먼저 확인한다. 기기에 저장된 완료 ID가 있으면 재사용한다. 외부 보정은 입력 체크섬과 설정으로 작업을 구별한다.
- YouTube 화면에서 변환을 기다리고 시작·중간·끝 재생과 360° 회전을 직접 확인한 후 합주 상세의 확인 버튼을 누른다. 영상 전송 결과와 실제 360° 검증을 따로 기록한다. 원본의 보관·백업은 운영자가 담당한다. 앱에서 합주 등록을 지워도 YouTube 영상은 남는다.

## 개발

Node 22.13 이상과 npm을 사용한다. 아래 명령은 band-archive 디렉터리에서 실행한다. 이 작업 공간에는 두 로컬 마이그레이션이 적용돼 있다.

```sh
npm ci
npm run build
# 아래 두 명령은 로컬 DB를 새로 만들 때 한 번만 실행한다.
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_sloppy_silver_samurai.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_parallel_luckman.sql
npm run dev -- --port 5197
```

http://127.0.0.1:5197 에 접속한다. 로컬에서는 개발용 계정으로 접속하며 배포 DB와 분리된다. 0001은 기존 records의 녹음 방식을 embedded, 상태를 not_required로 초기화한다. 녹음 처리 중간 상태는 해당 기기에만 두고 승인·검증된 워커 결과만 서버에 기록한다.

```sh
node_modules/.bin/tsc --noEmit
node --test tests/*.test.ts
python3 -m unittest discover -s local -v
python3 local/long_check.py
# 로컬 개발 서버가 실행 중이고 실제 워커를 연결하지 않은 테스트 DB에서만 실행
node scripts/qa-api.mjs
node scripts/qa-local.mjs
```

## 검증 범위

합성 신호와 더미 채널 응답으로 테스트했다. 실제 합주실의 마이크 특성, 카메라별 공간 메타데이터, 브라우저의 로컬 네트워크 정책, Google 로그인·전송·저작권 처리, iPhone 실기기는 추가 검증 대상이다. 배경 폴더 감시 및 브라우저 종료 후 원격 전송 지속은 이 버전에서 제공하지 않는다. 유료 계정이나 공개 영상은 만들지 않았다. 악보·공유 음원은 저장 및 전송 사용량에 포함되므로 운영 전 요금제와 보관량을 확인한다.
