# 졸음 몬스터를 물리쳐라! 🐮💤

K-MOOC × 중앙대학교 **AI 플레이 콘텐츠 제작 공모전** 출품작 (프로토타입)
대상 강좌: **「멀티모달 인공지능의 이해와 학습」**

예비 수강생이 3분 맛보기 강의를 보는 동안 **웹캠으로 졸음과 시선 이탈을 감지**합니다. 집중이 떨어진 구간과 교수님이 강조한 내용은 **보스전 문제**로 다시 나옵니다. 이해가 안 되는 부분은 **AI 튜터**에게 질문할 수 있습니다. 마지막에는 집중력 타임라인과 함께 수강신청으로 연결됩니다.

## 게임 흐름

| 단계 | 내용 |
|---|---|
| ① 입장 | 카메라 모드 / 카메라 없는 모드 선택 (영상은 브라우저 안에서만 분석) |
| ② 강의 스테이지 | 6개 구간 슬라이드 + 음성 + 자막 (약 2분 30초)<br>⭐ 강조 구간 알림 · 😴 눈 감김 1.2초 / 👀 시선 이탈 2초 → 졸음 몬스터 등장, 집중력 HP 감소<br>❓ 힌트 카드 3장으로 AI 튜터에게 질문 |
| ③ 보스전 「망각 대마왕」 | 내가 졸았던 구간 문제(데미지 1.5배) + 교수님 강조 문제, 문제당 20초<br>틀리면 "그 구간 다시 보기" / "AI에게 물어보기" |
| ④ 결과 | 등급·칭호, 집중력 타임라인 그래프, 가장 집중이 떨어진 구간 요약<br>결과 카드 PNG 저장 · 친구에게 도전장 · **강좌 수강하러 가기** |

카메라가 없으면 탭 전환이나 창 이탈을 감지하고, 졸음 몬스터가 수시로 기습합니다. 3.5초 안에 클릭해서 퇴치해야 합니다.

## 실행

설치가 필요 없는 정적 웹페이지입니다. ES 모듈과 카메라를 쓰므로 `file://`로 열면 안 되고, 로컬 서버(또는 https)로 열어야 합니다.

```bash
python3 -m http.server 8000
# http://localhost:8000          일반 플레이
# http://localhost:8000/?demo=1  8배속 데모 (심사·테스트용)
```

**배포(제출용 링크):** GitHub 저장소 Settings → Pages → `main` 브랜치 / root 를 선택하면
`https://<아이디>.github.io/CAU-KMOOC-AI/` 링크가 생깁니다.

## 강좌 내용 교체하기 — `js/content.js`

이 파일 하나만 고치면 강의, 보스전, AI 튜터에 모두 반영됩니다.

- `segments`: 구간별 제목, 길이(초), 내레이션(=자막), 요점, `emphasis`(교수님 강조 여부), 쉬운 설명·예시
- `quiz`: 구간별 문제. `star: true`면 보스전에 반드시 출제
- `glossary`: AI 튜터의 오프라인 답변용 용어 사전
- `CONFIG.videoSrc`: 실제 강의 영상(mp4)을 쓸 경우 경로. 이때 `segments[].duration`을 영상 구간 길이에 맞춰 주세요.
- `CONFIG.courseUrl`: 실제 강좌 수강신청 URL

> ⚠️ 현재 내용은 멀티모달 AI 일반 개념으로 작성한 **초안**입니다. 공모전 평가의 "강좌 연계성(30점)"을 위해 실제 강의 자막과 교수님이 강조한 포인트로 바꾸는 것을 권장합니다. 강의 영상을 직접 쓰려면 디지털교육지원센터(kmooc@cau.ac.kr)에 사용 범위를 먼저 확인하세요.

## AI 튜터 연결 (선택) — `worker/`

`CONFIG.aiEndpoint`가 비어 있으면 강좌 데이터를 바탕으로 내장 답변을 합니다. Claude로 실시간 답변을 받으려면 API 키를 숨겨 주는 Cloudflare Worker 프록시를 배포하세요. 무료 플랜으로 충분합니다.

```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put ANTHROPIC_API_KEY   # 키 입력
# wrangler.toml 의 ALLOWED_ORIGINS 에 게임 배포 주소 추가
npx wrangler deploy
```

배포된 주소(`https://kmooc-ai-tutor.<계정>.workers.dev`)를 `js/content.js`의 `CONFIG.aiEndpoint`에 넣으면 됩니다.

## 사용 기술 · 생성형 AI 활용 ([양식1] 작성 참고)

| 영역 | 내용 |
|---|---|
| 졸음/시선 감지 | Google MediaPipe Face Landmarker. 눈 깜빡임 blendshape와 얼굴 랜드마크로 고개 방향을 계산하며, 브라우저 안에서만 실행됩니다 |
| AI 튜터 | Claude API (Cloudflare Worker 프록시). 현재 강의 구간 내용을 컨텍스트로 답변합니다 |
| 생성형 AI 활용 | 게임 코드 작성(Claude Code), 강의 요약·퀴즈 초안 생성, 실시간 AI 튜터 |
| 음성 | 브라우저 내장 Web Speech API (한국어 TTS) |

## 파일 구조

```
index.html        화면 구성 (인트로 / 강의 / 보스전 / 결과)
css/style.css     스타일 (모바일 대응)
js/content.js     ★ 강좌 데이터 · 설정
js/game.js        게임 로직
js/focus.js       웹캠 집중도 감지 / 카메라 없는 모드
js/ai.js          AI 튜터 호출 + 오프라인 답변
worker/           Claude API 프록시 (Cloudflare Workers)
```
