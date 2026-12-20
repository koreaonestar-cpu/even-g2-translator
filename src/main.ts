import { getAdvW, getTextWidth } from '@evenrealities/pretext'
import './styles.css'
import { bodyGeometry, connectGlasses } from './glasses'
import { buildLensBody } from './lens'
import { SETTINGS_KEY, activeKey, parseSettings, type Settings } from './settings'
import { startStream, type StreamStatus, type TranslationStream } from './stream'
import { translateTypedText } from './engine'
import { Transcript, type Entry } from './transcript'
import { speak, stopSpeaking } from './speech'
import { mountUi, renderConversation, setPaused, setStatus } from './ui'
import { TARGET_LABEL, TARGET_TTS_LANG } from './types'

const glasses = await connectGlasses()
let settings: Settings = parseSettings(await glasses.getItem(SETTINGS_KEY))

const transcript = new Transcript()
const geo = bodyGeometry()
let stream: TranslationStream | null = null
let paused = false
let micOn = false
let lensStatus = ''
let lensBody = ''
let pendingCount = 0
let realtimeFallback = false

// ── Lens ────────────────────────────────────────────────────────────────────
async function showLensStatus(text: string): Promise<void> {
  if (text === lensStatus) return
  lensStatus = text
  await glasses.setStatus(text)
}

// Updates the lens first (the glasses request is queued before anything else)
// and then the phone screen. Called straight from onResult so the translation
// does not sit behind a render-interval timer before it reaches the lens.
function scheduleRender(): void {
  const body = buildLensBody(transcript.latest(), {
    maxWidth: geo.maxWidth,
    maxLines: geo.maxLines,
    settings,
    measure: getTextWidth,
    advW: getAdvW,
  })
  if (body !== lensBody) {
    lensBody = body
    void glasses.setBody(body)
  }
  renderConversation(transcript.view(), settings, getAdvW)
}

// ── Voice read-aloud ────────────────────────────────────────────────────────
function speakEntry(e: Entry): void {
  const text = e.translation.trim()
  if (!text) return
  const lang = e.language === 'ko' ? TARGET_TTS_LANG[e.target] : 'ko-KR'
  if (!speak(text, lang, settings.speechRate)) setStatus('error', '음성 읽기를 쓸 수 없습니다.')
}

// ── Stream ──────────────────────────────────────────────────────────────────
function liveLensStatus(): string {
  return '듣는 중 · 탭: 일시정지'
}

function modeLabel(): string {
  if (settings.provider !== 'openai' || !settings.openaiRealtime) return ''
  return realtimeFallback ? ' · 기본 방식' : ' · 실시간'
}

function showLive(): void {
  if (paused) return
  if (pendingCount > 0) {
    setStatus('live', '번역 중…')
    void showLensStatus('번역 중...')
  } else {
    setStatus('live', `듣는 중 · 한국어 → ${TARGET_LABEL[settings.target]}${modeLabel()}`)
    void showLensStatus(liveLensStatus())
  }
}

function onStreamStatus(status: StreamStatus, detail?: string): void {
  if (status === 'live') {
    if (!paused) showLive()
    return
  }
  if (status === 'fallback') {
    realtimeFallback = true
    if (!paused) showLive()
    return
  }
  setStatus('error', detail ?? '오류')
  void showLensStatus('오류 · 휴대폰 화면 확인')
}

async function startMic(): Promise<boolean> {
  micOn = await glasses.startMic(settings.micSource)
  if (!micOn) {
    const which = settings.micSource === 'phone' ? '휴대폰' : glasses.isReal ? '안경' : '이 컴퓨터의'
    setStatus('error', `${which} 마이크를 켜지 못했습니다. 권한과 연결 상태를 확인하세요.`)
    void showLensStatus('마이크를 켜지 못했습니다')
  }
  return micOn
}

async function stopMic(): Promise<void> {
  if (!micOn) return
  micOn = false
  await glasses.stopMic()
}

async function start(): Promise<void> {
  stream?.close()
  stream = null
  paused = false
  setPaused(false)
  pendingCount = 0
  realtimeFallback = false

  if (!activeKey(settings)) {
    setStatus('error', 'API 키를 입력하세요 (아래 설정)')
    await showLensStatus('휴대폰에서 API 키를 입력하세요')
    scheduleRender()
    return
  }

  const target = settings.target
  stream = startStream(
    { settings },
    {
      onResult: (r) => {
        const e = transcript.add(r, target, 'voice')
        scheduleRender()
        if (settings.autoSpeak) speakEntry(e)
      },
      onStatus: onStreamStatus,
      onBusy: (n) => {
        pendingCount = n
        if (!paused) showLive()
      },
    },
  )
  if (!micOn) await startMic()
  showLive()
}

async function togglePause(): Promise<void> {
  if (!stream) {
    await start()
    return
  }
  paused = !paused
  setPaused(paused)
  stream.setPaused(paused)
  if (paused) {
    stopSpeaking()
    await stopMic()
    setStatus('paused', '일시정지됨')
    await showLensStatus('일시정지 · 탭: 말하기')
  } else {
    await startMic()
    if (micOn) showLive()
  }
}

// ── Direct Korean input ─────────────────────────────────────────────────────
async function sendText(text: string): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) return
  if (!activeKey(settings)) {
    setStatus('error', 'API 키를 입력하세요 (아래 설정)')
    await showLensStatus('휴대폰에서 API 키를 입력하세요')
    return
  }
  const target = settings.target
  setStatus('connecting', '번역 중…')
  await showLensStatus('번역 중...')
  try {
    const r = await translateTypedText(trimmed, settings)
    if (r.language === 'none' || (!r.original && !r.translation)) {
      setStatus('error', '번역 결과가 없습니다. 다시 시도해 주세요.')
      if (!paused) showLive()
      return
    }
    const e = transcript.add({ ...r, original: r.original || trimmed }, target, 'text')
    scheduleRender()
    if (settings.autoSpeak) speakEntry(e)
    if (paused) setStatus('paused', '일시정지됨')
    else showLive()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    setStatus('error', msg)
    await showLensStatus('오류 · 휴대폰 화면 확인')
  }
}

// ── Wiring ──────────────────────────────────────────────────────────────────
glasses.onAudio((pcm) => stream?.sendPcm(pcm))
glasses.onInput((input) => {
  if (input === 'tap') void togglePause()
  else if (input === 'doubleTap') void shutdown()
})

async function shutdown(): Promise<void> {
  stopSpeaking()
  stream?.close()
  stream = null
  await stopMic()
  await glasses.exit()
}

mountUi(
  settings,
  glasses.isReal,
  {
    onSave: async (next) => {
      settings = next
      await glasses.setItem(SETTINGS_KEY, JSON.stringify(next))
      await stopMic()
      lensBody = ''
      lensStatus = ''
      await start()
      scheduleRender()
    },
    onTogglePause: () => void togglePause(),
    onClear: () => {
      transcript.clear()
      lensBody = ''
      scheduleRender()
    },
    onSpeak: (entry) => speakEntry(entry),
    onSendText: (text) => void sendText(text),
  },
  getAdvW,
)

// Glasses page must exist before the glasses mic can be opened.
const created = await glasses.createPage('준비 중…', '한국어로 말하면 번역이 여기에 나옵니다.')
if (!created) setStatus('error', '안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
renderConversation(transcript.view(), settings, getAdvW)
await start()
scheduleRender()
