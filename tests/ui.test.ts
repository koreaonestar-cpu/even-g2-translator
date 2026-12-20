// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mountUi, renderConversation, setPaused, setStatus } from '../src/ui'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import type { Entry } from '../src/transcript'
import type { TranslationResult } from '../src/types'

const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8')
const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)![1].replace(/<script[\s\S]*?<\/script>/gi, '')

const result: TranslationResult = {
  language: 'ko',
  original: '이거 얼마예요?',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
  readingHangul: '',
  readingRomaji: '',
  readingIpa: '',
}

function setup(over: Partial<Settings> = {}) {
  document.body.innerHTML = body
  const handlers = {
    onSave: vi.fn(),
    onTogglePause: vi.fn(),
    onClear: vi.fn(),
    onSpeak: vi.fn(),
    onSendText: vi.fn(),
  }
  const settings = { ...DEFAULT_SETTINGS, geminiKey: 'k', ...over }
  mountUi(settings, true, handlers)
  return { handlers, settings }
}

describe('phone UI wiring', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('switches the target language from the tabs', () => {
    const { handlers } = setup()
    const ja = document.querySelector<HTMLButtonElement>('#target-tabs [data-target="ja"]')!
    ja.click()
    expect(handlers.onSave).toHaveBeenCalledTimes(1)
    expect(handlers.onSave.mock.calls[0][0].target).toBe('ja')
    expect(ja.classList.contains('on')).toBe(true)
    expect(document.querySelector('#pron-target-name')!.textContent).toContain('일본어')
  })

  it('offers pronunciation options per target (English can hide it)', () => {
    setup({ target: 'en' })
    const sel = document.querySelector<HTMLSelectElement>('#set-pron')!
    const values = [...sel.options].map((o) => o.value)
    expect(values).toEqual(['hangul', 'ipa', 'off'])
    expect(sel.value).toBe('hangul')
  })

  it('saves the API key and settings from the form', () => {
    const { handlers } = setup({ geminiKey: '' })
    document.querySelector<HTMLInputElement>('#set-gkey')!.value = 'AIza-test'
    document.querySelector<HTMLSelectElement>('#set-pron')!.value = 'numbers'
    document.querySelector<HTMLFormElement>('#settings-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(handlers.onSave).toHaveBeenCalledTimes(1)
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.geminiKey).toBe('AIza-test')
    expect(saved.pronZh).toBe('numbers')
  })

  it('saves the OpenAI realtime toggle and model', () => {
    const { handlers } = setup({ provider: 'openai', openaiKey: 'sk-1' })
    const real = document.querySelector<HTMLInputElement>('#set-oreal')!
    const model = document.querySelector<HTMLInputElement>('#set-orealmodel')!
    expect(real.checked).toBe(true)
    expect(model.value).toBe('gpt-realtime-2.1-mini')
    real.checked = false
    model.value = 'gpt-realtime-2.1'
    document.querySelector<HTMLSelectElement>('#set-provider')!.value = 'openai'
    document.querySelector<HTMLFormElement>('#settings-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.openaiRealtime).toBe(false)
    expect(saved.openaiRealtimeModel).toBe('gpt-realtime-2.1')
    // An empty realtime model falls back to the current value.
    model.value = ''
    real.checked = true
    document.querySelector<HTMLFormElement>('#settings-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    const again = handlers.onSave.mock.calls[1][0] as Settings
    expect(again.openaiRealtime).toBe(true)
    expect(again.openaiRealtimeModel).toBe('gpt-realtime-2.1')
  })

  it('sends typed Korean text and quick phrases', () => {
    const { handlers } = setup()
    document.querySelector<HTMLInputElement>('#type-input')!.value = '이거 얼마예요?'
    document.querySelector<HTMLFormElement>('#type-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(handlers.onSendText).toHaveBeenCalledWith('이거 얼마예요?')
    document.querySelector<HTMLButtonElement>('#quick-chips .chip')!.click()
    expect(handlers.onSendText).toHaveBeenCalledTimes(2)
  })

  it('renders the conversation, show card, and lens-bearing pron line', () => {
    const { handlers } = setup()
    const entry: Entry = { ...result, id: 1, target: 'zh', source: 'voice', time: 0 }
    renderConversation([entry], { ...DEFAULT_SETTINGS, geminiKey: 'k' })
    expect(document.querySelector('#log .bubble .main')!.textContent).toBe('这个多少钱？')
    expect(document.querySelector('#log .bubble .pron')!.textContent).toBe('▶ zhège duōshǎo qián')
    expect(document.querySelector('#show-main')!.textContent).toBe('这个多少钱？')
    expect(document.querySelector('#show-pron')!.textContent).toBe('▶ zhège duōshǎo qián')
    expect(document.querySelector<HTMLButtonElement>('#speak-btn')!.disabled).toBe(false)
    document.querySelector<HTMLButtonElement>('#speak-btn')!.click()
    expect(handlers.onSpeak).toHaveBeenCalledTimes(1)
    document.querySelector<HTMLButtonElement>('#big-btn')!.click()
    expect(document.querySelector<HTMLDivElement>('#big-view')!.hidden).toBe(false)
    expect(document.querySelector('#big-text')!.textContent).toBe('这个多少钱？')
  })

  it('shows status and pause label', () => {
    setup()
    setStatus('live', '듣는 중')
    expect(document.querySelector('#status')!.textContent).toBe('듣는 중')
    setPaused(true)
    expect(document.querySelector('#pause-btn')!.textContent).toBe('다시 시작')
  })

  it('renders foreign speech as Korean translation + foreign original, without pronunciation', () => {
    const { handlers } = setup()
    const entry: Entry = {
      ...result,
      id: 2,
      target: 'zh',
      source: 'voice',
      time: 0,
      language: 'target',
      original: '这个多少钱？',
      translation: '이거 얼마예요?',
      pinyin: 'zhège duōshǎo qián',
      pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
    }
    renderConversation([entry], { ...DEFAULT_SETTINGS, geminiKey: 'k' })

    const bubble = document.querySelector('#log .bubble')!
    expect(bubble.classList.contains('them')).toBe(true)
    expect(document.querySelector('#log .bubble .who')!.textContent).toBe('상대 → 한국어')
    const main = document.querySelector('#log .bubble .main')!
    expect(main.textContent).toBe('이거 얼마예요?')
    expect(main.getAttribute('lang')).toBe('ko')
    const sub = document.querySelector('#log .bubble .sub')!
    expect(sub.textContent).toBe('这个多少钱？')
    expect(sub.getAttribute('lang')).toBe('zh-CN')
    const pron = document.querySelector('#log .bubble .pron') as HTMLElement
    expect(pron.textContent).toBe('')
    expect(pron.hidden).toBe(true)

    expect(document.querySelector('#show-main')!.textContent).toBe('이거 얼마예요?')
    expect(document.querySelector('#show-main')!.getAttribute('lang')).toBe('ko')
    expect(document.querySelector('#show-pron')!.textContent).toBe('')
    expect((document.querySelector('#show-pron') as HTMLElement).hidden).toBe(true)
    expect(document.querySelector('#show-ko')!.textContent).toContain('원문 · 这个多少钱？')

    document.querySelector<HTMLButtonElement>('#big-btn')!.click()
    expect(document.querySelector('#big-text')!.textContent).toBe('이거 얼마예요?')
    expect(document.querySelector('#big-pron')!.textContent).toBe('')
    expect((document.querySelector('#big-pron') as HTMLElement).hidden).toBe(true)

    document.querySelector<HTMLButtonElement>('#speak-btn')!.click()
    expect(handlers.onSpeak).toHaveBeenCalledTimes(1)
  })
})
