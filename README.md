# G2 통역 (한국어 → 중국어 · 일본어 · 영어)

Even Realities G2 스마트 안경용 **한국어 통역 앱**(Even Hub SDK 기반 웹앱)입니다.

한국어로 말하면 안경 렌즈에

```
원문: 나는 겨울이 제일 좋아
번역: 我最喜欢冬天。
발음: ▶ wǒ zuì xǐhuān dōngtiān
```

처럼 **원문 / 번역 / 발음** 세 줄이 뜹니다. 설정에서 대상 언어를 바꿀 수 있습니다.

| 대상 언어 | 번역문 | 발음 표기 (선택) |
|---|---|---|
| **중국어 (기본)** | 중국어 간체 | 병음 **성조 기호** (`wǒ xiǎng kàn zhège`) 또는 **숫자 성조** (`wo3 xiang3 kan4`) |
| **일본어** | 일본어 | **한글 발음** (`와타시와 후유가 이치방 스키데스`) 또는 **로마자** (`watashi wa fuyu ga ichiban suki desu`) |
| **영어** | 영어 | **한글 발음** (`아이 라이크 윈터`) · **IPA** · **표시 안 함** |

상대가 중국어·일본어·영어로 말하면 자동으로 알아듣고 한국어로 번역해 줍니다. 이때는 안경 렌즈와 휴대폰 모두에 **외국어 원문 + 한국어 번역** 두 줄만 표시하고 발음 줄은 숨깁니다. 발음(병음·성조 등)은 내가 한국어로 말해 외국어로 번역될 때만 나옵니다.

렌즈 본문은 짧은 문장도 화면 위쪽에 붙지 않도록 본문 텍스트 컨테이너의 **y 좌표 자체를 아래(`BODY_TOP = 88px`)로 내려** 세로 가운데 부근에 놓습니다(G2 펌웨어가 맨 앞 빈 줄을 지워 버려서, 빈 줄 패딩이 아니라 좌표로 맞춤). 2~4줄 번역문이 화면 중앙에 오고, 긴 문장은 7줄까지 표시됩니다.

## 설치 (휴대폰만 있으면 됨)

1. 구글 계정으로 [aistudio.google.com/apikey](https://aistudio.google.com/apikey) 에 들어가 **API 키 만들기(Create API key)** → 키를 복사합니다(무료).
2. 휴대폰 Even 앱에서 **Even Hub 탭 → 개발자 모드(Developer Mode) → Scan QR** 을 엽니다.
3. 배포된 주소의 QR 코드를 스캔합니다.
4. 앱이 열리면 **설정 → Gemini API 키**에 붙여넣고 **저장하고 다시 연결**을 누릅니다.

배포 주소: `https://koreaonestar-cpu.github.io/even-g2-translator/` 

## 사용법

| 조작 | 동작 |
|---|---|
| 안경(템플/링) 탭 | 듣기 일시정지 / 다시 시작 (일시정지하면 마이크도 꺼짐) |
| 안경 두 번 탭 | 앱 종료 |
| 휴대폰 상단 **중국어 / 일본어 / 영어** | 번역 대상 언어 바꾸기 (기본: 중국어) |
| **직접 입력해서 안경에 띄우기** | 안경 없이·시끄러운 곳에서 한국어(→외국어+발음) 또는 상대 말(→한국어)을 입력해 바로 렌즈에 표시 |
| **크게 보기** | 최근 번역문을 화면 가득 크게 표시 (상대에게 보여주기) |
| **🔊 읽어주기** | 최근 번역문을 휴대폰 음성으로 읽어줌 |

## 설정 항목

- **번역 서비스**: Google Gemini (기본, 무료 키) / OpenAI (선택, 유료 키)
- **Gemini API 키**: 이 기기의 저장소(localStorage)에만 저장됩니다. 빌드 결과물에 키가 들어가지 않습니다.
- **Gemini 모델**: 기본 `gemini-2.5-flash`. 모델을 찾을 수 없으면 `gemini-2.0-flash` 등으로 자동으로 넘어갑니다.
- **OpenAI API 키 / 모델 / 음성인식 모델**: 선택 사항 (기본 `gpt-4o-mini`, `gpt-4o-mini-transcribe`). 실시간 연결이 안 될 때의 2단계 HTTP 방식(음성인식 → 번역)과 방향 교정 호출에 씁니다.
- **⚡ 실시간 스트리밍 (Realtime WebSocket)**: OpenAI 선택 시 **기본 켜짐**. 말하는 중에 마이크 소리를 24 kHz PCM16으로 바꿔 OpenAI Realtime WebSocket으로 바로 흘려보내고, 말이 끝나자마자 텍스트 번역을 받습니다. 끄면 기존 2단계 HTTP 방식으로 동작합니다.
- **Realtime 모델**: 기본 `gpt-realtime-2.1-mini`. 연결·세션 설정이 실패하거나 60분 세션이 끝나면 기존 2단계 방식으로 **자동 전환**됩니다(휴대폰 상태줄에 `· 기본 방식` 표시).
- **마이크**: 안경 마이크(기본) / 휴대폰 마이크
- **발음 표기**: 대상 언어별로 위 표의 방식 중 선택
- **렌즈에 한국어 원문 표시**: 끄면 내가 한 한국어 원문을 렌즈에서 숨깁니다(번역·발음만 표시). 상대가 말한 외국어 원문은 항상 표시됩니다.
- **번역문을 자동으로 읽어주기**: 기본 꺼짐
- **읽기 속도**: 0.5 ~ 1.5

## 안경 폰트 글리프 검증 결과 (`@evenrealities/pretext` `getAdvW`)

G2 펌웨어 글꼴에 병음 성조 기호가 있는지 `getAdvW`(1/16px 단위 advance width)로 확인했습니다.

| 글자 | advW | 결과 |
|---|---|---|
| 소문자 `ā á ǎ à ē é ě è ī í ǐ ì ō ó ǒ ò ū ú ǔ ù ǖ ǘ ǚ ǜ ü` | 96 ~ 192 | ✅ 전부 정상 (>0) |
| 한글 `한국어` | 54 | ✅ 정상 |
| 한자 `中文` · 중문 문장부호 `，。？！` | 20 / 20 | ✅ 정상 |
| `▶ ● ○ ★` | 320 | ✅ 정상 |
| 대문자 caron `Ǎ Ǐ Ǒ Ǔ Ǖ Ǘ Ǚ Ǜ`, `ǹ ḿ`, `✓ ✕` | 0 | ❌ 없음 (사용 안 함) |

→ 그래서 **병음은 항상 소문자로** 받고(`wǒ xiǎng kàn zhège`), 글자 폭이 0인 기호가 하나라도 섞이면 그 문장은 자동으로 **숫자 성조**(`wo3 xiang3 kan4`)로 바꿔서 렌즈에 보냅니다. 설정에서도 언제든 숫자 성조로 고정할 수 있습니다.

## 개발자용

```bash
npm install
npm run dev      # http://localhost:5173 (브라우저에서는 렌즈 미리보기로 동작)
npm test         # 단위 테스트 129개
npm run build    # dist/ 생성

# 대상 저장소 이름이 다를 때 (GitHub Pages 경로)
PAGES_BASE=/even-g2-translator/ npm run build
```

구조:

```
안경 마이크 (PCM 16kHz) ─▶ Even 앱 WebView (이 앱)
                               │  VAD로 문장 자르기 (src/vad.ts)
                               ▼
   OpenAI(Realtime) 선택 시:
   마이크 PCM 16 kHz ─▶ 24 kHz 리샘플 ─▶ input_audio_buffer.append ─▶ 서버 VAD가 문장 종료
                    ◀─ response.output_text.delta/.done (텍스트 전용 JSON)
                    ◀─ input_audio_transcription.completed (병렬 음성인식)
   실패/끊김 시 ─▶ 기존 2단계 HTTP 경로로 자동 전환 (버퍼된 소리 재생 포함)
                               │
                    Gemini / OpenAI API ──▶ 원문·번역·병음·발음(JSON)
                               │
렌즈: 상태 줄 + 원문/번역/발음  ◀──────┘  휴대폰: 큰 화면·대화 기록·설정
```

| 파일 | 역할 |
|---|---|
| `src/gemini.ts` | Gemini 호출(오디오/텍스트 → JSON), 모델 자동 대체 |
| `src/openai.ts` | OpenAI 호출(음성인식 + 번역 2단계, 방향 교정, 비대상 언어 필터) |
| `src/openaiRealtime.ts` | OpenAI Realtime WebSocket 스트리밍(클라이언트 시크릿 발급, session.update, 이벤트 처리·검증·fallback) |
| `src/realtimeAudio.ts` | 16→24 kHz PCM16 업샘플러, 발화 중에만 전송하는 발화 게이트 |
| `src/vad.ts` | 소리 크기로 말의 시작과 끝을 찾아 문장 단위로 자르기 |
| `src/pinyin.ts` | 성조 기호 → 숫자 성조 변환, 글꼴 없는 글자 검사 |
| `src/pronunciation.ts` | 대상 언어·설정에 맞는 발음 줄 고르기 |
| `src/language.ts` | 문자 종류로 발화 언어 추정, 번역 방향 검증·교정, 잘못된 번역 복구 호출 판단 |
| `src/lens.ts` | 렌즈 글자 폭에 맞춘 줄바꿈, 원문/번역/발음(또는 외국어 원문/한국어 번역) 조립(세로 위치는 `glasses.ts`의 본문 y 좌표) |
| `src/glasses.ts` | Even Hub SDK 연결(실제 안경) + 브라우저 미리보기 대체 |
| `src/stream.ts` | 마이크 → Realtime 스트리밍(또는 VAD → HTTP 번역) → 결과 순서대로 전달, 실패 시 자동 폴백 |
| `src/ui.ts`, `index.html`, `src/styles.css` | 휴대폰 화면 |
| `src/main.ts` | 전체 연결 |

## 버전 변경

- **v0.2.0** — OpenAI 번역 경로를 **Realtime API(WebSocket 실시간 스트리밍)**로 업그레이드. ① `POST /v1/realtime/client_secrets`로 단기 토큰(`ek_...`)을 받아 `wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini`에 `realtime` + `openai-insecure-api-key.<토큰>` 서브프로토콜로 연결합니다. ② `session.update`: `output_modalities: ["text"]`(오디오 출력 없이 텍스트만), 입력 `audio/pcm` 24 kHz, `turn_detection: server_vad`(threshold 0.5, prefix 250ms, silence 400ms), 입력 전사 `gpt-transcribe`(한국어+대상 언어 힌트), 기존 양방향 통역 지시문. ③ 안경/폰 마이크 16 kHz PCM16을 24 kHz로 리샘플해 말하는 동안만 `input_audio_buffer.append`로 전송(앞 300ms 프리롤, 끝 650ms 무음). ④ `response.output_text.delta/.done`(구 `response.text.*`도 호환)로 받은 JSON과 병렬 `conversation.item.input_audio_transcription.completed`를 합쳐 `filterTranscription()`·`normalizeResult()` 검증 후 완료 즉시 표시하고, 방향이 틀린 답은 기존 압축 chat 호출로 교정합니다. ⑤ 클라이언트 시크릿·WebSocket·세션 설정 실패, 연결 끊김·타임아웃 시 버퍼된 소리를 그대로 기존 2단계 HTTP 경로에 넘겨 **자동 폴백**합니다(키 오류 401/한도 429는 즉시 오류 표시). ⑥ 설정에 `실시간 스트리밍 (Realtime)` 토글(OpenAI 선택 시 기본 ON)과 `Realtime 모델`(기본 `gpt-realtime-2.1-mini`) 추가, `app.json` 네트워크 허용 목록에 `wss://api.openai.com` 추가. ⑦ 렌즈 본문 컨테이너 `yPosition`을 34 → **88**(높이 200, 7줄)로 내리고 앞 빈 줄 패딩을 제거해 안경에서도 번역문이 화면 중앙 부근에 표시되도록 수정.
- **v0.1.3** — 번역이 안경에 뜨는 체감 속도 개선. VAD 문장 종료 대기(`endSilenceMs`)를 800ms → **450ms**로 줄이고, 문장 끝의 긴 무음은 150ms만 남기고 잘라 업로드·음성인식 시간을 단축합니다. 결과가 오면 120ms 렌더 타이머를 기다리지 않고 곧바로 안경 렌즈 본문부터 갱신합니다. OpenAI 번역 호출은 `temperature: 0`, 문장 길이에 맞춘 `max_tokens`(180~480), 핵심 규칙만 남긴 짧은 시스템 프롬프트로 줄여 응답을 빠르게 합니다(방향 검증·무음/비대상 언어 필터는 그대로 유지).
- **v0.1.2** — OpenAI 음성인식(`gpt-4o-mini-transcribe`)에 대상 언어별 `prompt` 힌트를 넣어 한국어↔중국어(일본어·영어) 대화임을 알립니다. 아랍어·키릴·데바나가리 등 대화에 없는 문자로 받아적은 무음/소음 환각(`túrka.`, `Летошо.`, `توفر مو` 등)과 전형적인 무음 환각 문구("Thank you for watching", "[Music]" 등)는 번역하지 않고 버립니다. VAD는 250ms 미만의 짧은 소음 클립(박수·기침·충격음)을 API로 보내지 않습니다.
- **v0.1.1** — 상대 외국어 발화가 중국어로 잘못 번역되던 문제 수정, 외국어 발화는 발음 줄 숨김, 렌즈 본문 세로 가운데 정렬.

## 알려진 한계

- 실제 안경과 실제 Gemini/OpenAI 키로 현장 음성을 시험하는 것은 이 저장소를 만든 환경에서 못 했습니다. 서버 요청 형식·응답 파싱·폰트 폭은 테스트/검증했고, 실기기에서 오류가 나면 휴대폰 화면 상단에 원인이 표시됩니다.
- Gemini 무료 사용량으로 보낸 내용은 구글이 서비스 개선에 쓸 수 있습니다. 민감한 대화라면 유료 요금제나 다른 서비스를 쓰세요.
- 렌즈에 표시되는 줄 수는 7줄(27px × 7, `BODY_TOP=88` 아래)이며, 긴 문장은 한국어 원문부터 밀려서 잘립니다.
- OpenAI Realtime API 비용(2026-12 기준, 100만 토큰당): `gpt-realtime-2.1-mini` 텍스트 입력 $0.60·출력 $2.40, 오디오 입력 $10·출력 $20 / `gpt-realtime-2.1` 텍스트 $4·$24, 오디오 $32·$64. 입력 전사(`gpt-transcribe`)는 별도 과금이며, 오디오 출력은 쓰지 않습니다(`output_modalities: ["text"]`). 발화 중에만 소리를 보내도록 게이트해 무음 구간 오디오 토큰을 줄였습니다.
- Realtime 세션 최대 길이는 60분입니다. 세션이 끝나거나 네트워크가 끊기면 다음 발화부터 기존 2단계 HTTP 방식으로 자동 전환됩니다.
- 기존 HTTP 경로의 기본 음성인식 모델 `gpt-4o-mini-transcribe`는 레거시 전사 모델로 2027-02-26 종료 예정입니다(Realtime 입력 전사는 `gpt-transcribe` 사용).
