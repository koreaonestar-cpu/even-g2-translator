// Phone screen: status, target-language tabs, the "show to the other person"
// card, direct Korean input, the conversation log, settings and the lens preview.

import type { Entry } from './transcript'
import { pronFor, withPron, type Settings } from './settings'
import { pickPronunciation } from './pronunciation'
import { hasVoice, speechAvailable } from './speech'
import {
  TARGET_HTML_LANG,
  TARGET_LABEL,
  TARGET_NATIVE,
  TARGET_TTS_LANG,
  type MicSource,
  type Provider,
  type TargetLang,
} from './types'

export type StatusKind = 'idle' | 'connecting' | 'live' | 'paused' | 'error'

export interface UiHandlers {
  onSave: (s: Settings) => void
  onTogglePause: () => void
  onClear: () => void
  onSpeak: (entry: Entry) => void
  onSendText: (text: string) => void
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

const QUICK_PHRASES = [
  '이거 얼마예요?',
  '이 원단 뭐예요?',
  '샘플 보여 주세요',
  '좀 더 싸게 해 주세요',
  '배송은 언제 돼요?',
  '수고하셨습니다',
]

interface PronOption {
  value: string
  label: string
}

const PRON_OPTIONS: Record<TargetLang, PronOption[]> = {
  zh: [
    { value: 'marks', label: '병음 성조 기호 (wǒ xiǎng kàn)' },
    { value: 'numbers', label: '병음 숫자 성조 (wo3 xiang3 kan4)' },
  ],
  ja: [
    { value: 'hangul', label: '한글 발음 (와타시와 후유가…)' },
    { value: 'romaji', label: '로마자 (watashi wa fuyu ga…)' },
  ],
  en: [
    { value: 'hangul', label: '한글 발음 (아이 라이크 윈터)' },
    { value: 'ipa', label: 'IPA (/aɪ laɪk ˈwɪntər/)' },
    { value: 'off', label: '표시 안 함' },
  ],
}

let handlers: UiHandlers
let current: Settings
let advW: ((cp: number) => number) | undefined
let latest: Entry | null = null

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers, advanceW?: (cp: number) => number): void {
  handlers = h
  current = settings
  advW = advanceW

  const micSel = $<HTMLSelectElement>('#set-mic')
  if (!isReal) {
    micSel.innerHTML = '<option value="browser">이 컴퓨터의 마이크 (미리보기)</option>'
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  fillSettings(settings, isReal)

  // Target language tabs
  document.querySelectorAll<HTMLButtonElement>('#target-tabs [data-target]').forEach((btn) => {
    btn.addEventListener('click', () => selectTarget(btn.dataset.target as TargetLang))
  })

  $('#pause-btn').addEventListener('click', () => handlers.onTogglePause())
  $('#clear-btn').addEventListener('click', () => handlers.onClear())
  $('#speak-btn').addEventListener('click', () => {
    if (latest) handlers.onSpeak(latest)
  })
  $('#big-btn').addEventListener('click', () => openBig())
  $('#big-view').addEventListener('click', () => ($('#big-view').hidden = true))

  document.querySelectorAll<HTMLButtonElement>('.key-toggle').forEach((btn) =>
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.for ?? '') as HTMLInputElement
      input.type = input.type === 'password' ? 'text' : 'password'
    }),
  )

  const providerSel = $<HTMLSelectElement>('#set-provider')
  providerSel.addEventListener('change', () => showProviderFields(providerSel.value as Provider))

  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault()
    let next: Settings = {
      ...current,
      provider: providerSel.value as Provider,
      geminiKey: $<HTMLInputElement>('#set-gkey').value.trim(),
      geminiModel: $<HTMLInputElement>('#set-gmodel').value.trim() || current.geminiModel,
      openaiKey: $<HTMLInputElement>('#set-okey').value.trim(),
      openaiModel: $<HTMLInputElement>('#set-omodel').value.trim() || current.openaiModel,
      openaiSttModel: $<HTMLInputElement>('#set-ostt').value.trim() || current.openaiSttModel,
      openaiRealtime: $<HTMLInputElement>('#set-oreal').checked,
      openaiRealtimeModel: $<HTMLInputElement>('#set-orealmodel').value.trim() || current.openaiRealtimeModel,
      micSource: micSel.value as MicSource,
      showMine: $<HTMLInputElement>('#set-mine').checked,
      autoSpeak: $<HTMLInputElement>('#set-autospeak').checked,
      speechRate: Number($<HTMLInputElement>('#set-rate').value) || current.speechRate,
    }
    next = withPron(next, $<HTMLSelectElement>('#set-pron').value)
    current = next
    handlers.onSave(next)
    flash('#save-note', '저장했습니다. 다시 연결합니다.')
  })

  // Direct Korean input
  $('#type-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const input = $<HTMLInputElement>('#type-input')
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    handlers.onSendText(text)
  })
  const chips = $('#quick-chips')
  for (const phrase of QUICK_PHRASES) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'chip'
    b.textContent = phrase
    b.addEventListener('click', () => handlers.onSendText(phrase))
    chips.append(b)
  }

  if (!speechAvailable()) {
    $('#speak-btn').hidden = true
  } else {
    window.speechSynthesis.addEventListener?.('voiceschanged', () => updateTtsNote())
    updateTtsNote()
  }

  const needsKey = settings.provider === 'gemini' ? !settings.geminiKey : !settings.openaiKey
  if (needsKey) $<HTMLDetailsElement>('#settings-box').open = true
}

function updateTtsNote(): void {
  const missing = (['zh', 'ja', 'en'] as TargetLang[]).filter((t) => {
    const lang = TARGET_TTS_LANG[t]
    return hasVoice(lang) === false
  })
  $('#tts-note').textContent = missing.length
    ? `${missing.map((t) => TARGET_LABEL[t]).join('·')} 음성이 휴대폰에 없으면 읽어주기가 동작하지 않을 수 있습니다.`
    : ''
}

function selectTarget(t: TargetLang): void {
  if (!t || t === current.target) return
  current = { ...current, target: t }
  syncTargetUi(current)
  fillPronOptions(current)
  handlers.onSave(current)
}

function syncTargetUi(s: Settings): void {
  document.querySelectorAll<HTMLButtonElement>('#target-tabs [data-target]').forEach((btn) => {
    const on = btn.dataset.target === s.target
    btn.classList.toggle('on', on)
    btn.setAttribute('aria-pressed', on ? 'true' : 'false')
  })
  $('#show-title').textContent = `상대에게 보여주기 · ${TARGET_NATIVE[s.target]}`
  $('#pron-target-name').textContent = `(${TARGET_LABEL[s.target]})`
}

function fillPronOptions(s: Settings): void {
  const sel = $<HTMLSelectElement>('#set-pron')
  sel.innerHTML = ''
  for (const o of PRON_OPTIONS[s.target]) {
    const opt = document.createElement('option')
    opt.value = o.value
    opt.textContent = o.label
    sel.append(opt)
  }
  sel.value = pronFor(s)
}

function showProviderFields(p: Provider): void {
  document.querySelectorAll<HTMLElement>('[data-provider]').forEach((el) => {
    el.hidden = el.dataset.provider !== p
  })
}

function fillSettings(s: Settings, isReal: boolean): void {
  $<HTMLSelectElement>('#set-provider').value = s.provider
  showProviderFields(s.provider)
  $<HTMLInputElement>('#set-gkey').value = s.geminiKey
  $<HTMLInputElement>('#set-gmodel').value = s.geminiModel
  $<HTMLInputElement>('#set-okey').value = s.openaiKey
  $<HTMLInputElement>('#set-omodel').value = s.openaiModel
  $<HTMLInputElement>('#set-ostt').value = s.openaiSttModel
  $<HTMLInputElement>('#set-oreal').checked = s.openaiRealtime
  $<HTMLInputElement>('#set-orealmodel').value = s.openaiRealtimeModel
  $<HTMLSelectElement>('#set-mic').value = isReal ? (s.micSource === 'phone' ? 'phone' : 'glasses') : 'browser'
  $<HTMLInputElement>('#set-mine').checked = s.showMine
  $<HTMLInputElement>('#set-autospeak').checked = s.autoSpeak
  $<HTMLInputElement>('#set-rate').value = String(s.speechRate)
  syncTargetUi(s)
  fillPronOptions(s)
}

function flash(sel: string, text: string): void {
  const el = $(sel)
  el.textContent = text
  setTimeout(() => {
    if (el.textContent === text) el.textContent = ''
  }, 3000)
}

export function setStatus(kind: StatusKind, text: string): void {
  const chip = $('#status')
  chip.dataset.kind = kind
  chip.textContent = text
}

export function setPaused(paused: boolean): void {
  $('#pause-btn').textContent = paused ? '다시 시작' : '일시정지'
}

function openBig(): void {
  if (!latest) return
  $('#big-text').textContent = latest.translation
  $('#big-pron').textContent = pronLine(latest)
  $('#big-pron').hidden = !$('#big-pron').textContent
  $('#big-ko').textContent = latest.original
  $('#big-view').hidden = false
}

function pronLine(e: Entry): string {
  // Pronunciation is only for the foreign sentence the user produces when
  // speaking Korean. When the other person speaks a foreign language, show
  // the foreign original and the Korean translation only.
  if (e.language !== 'ko') return ''
  const s = e.target === current.target ? current : { ...current, target: e.target }
  const p = pickPronunciation(e, s, advW)
  return p ? `▶ ${p}` : ''
}

function bubble(e: Entry): HTMLElement {
  const el = document.createElement('div')
  el.className = `bubble ${e.language === 'ko' ? 'me' : 'them'}`
  const who = document.createElement('div')
  who.className = 'who'
  const dir = e.language === 'ko' ? `나 → ${TARGET_LABEL[e.target]}` : `상대 → 한국어`
  who.textContent = `${e.source === 'text' ? '직접 입력 · ' : ''}${dir}`
  const main = document.createElement('div')
  main.className = 'main'
  main.lang = e.language === 'ko' ? TARGET_HTML_LANG[e.target] : 'ko'
  main.textContent = e.translation || '…'
  const pron = document.createElement('div')
  pron.className = 'pron'
  pron.textContent = pronLine(e)
  pron.hidden = !pron.textContent
  const sub = document.createElement('div')
  sub.className = 'sub'
  sub.lang = e.language === 'ko' ? 'ko' : TARGET_HTML_LANG[e.target]
  sub.textContent = e.original
  el.append(who, main, pron, sub)
  // Tapping a bubble shows it on the lens/big view as the latest.
  el.addEventListener('click', () => showAsLatest(e))
  return el
}

function showAsLatest(e: Entry): void {
  latest = e
  paintShow(e)
}

function paintShow(e: Entry | null): void {
  const placeholder = `한국어로 말하면 ${TARGET_LABEL[current.target]} 번역문이 여기에 크게 나옵니다.`
  const main = $('#show-main')
  const ko = $('#show-ko')
  const pron = $('#show-pron')
  if (!e) {
    main.textContent = placeholder
    main.classList.add('placeholder')
    main.lang = TARGET_HTML_LANG[current.target]
    ko.textContent = ''
    pron.textContent = ''
    $<HTMLButtonElement>('#speak-btn').disabled = true
    $<HTMLButtonElement>('#big-btn').disabled = true
    return
  }
  main.textContent = e.translation || e.original
  main.classList.remove('placeholder')
  main.lang = e.language === 'ko' ? TARGET_HTML_LANG[e.target] : 'ko'
  ko.textContent = e.original ? `원문 · ${e.original}` : ''
  pron.textContent = pronLine(e)
  pron.hidden = !pron.textContent
  $<HTMLButtonElement>('#speak-btn').disabled = !e.translation.trim()
  $<HTMLButtonElement>('#big-btn').disabled = !e.translation.trim()
  if (!$('#big-view').hidden && e === latest) {
    $('#big-text').textContent = e.translation
    $('#big-pron').textContent = pronLine(e)
    $('#big-pron').hidden = !$('#big-pron').textContent
    $('#big-ko').textContent = e.original
  }
}

export function renderConversation(entries: Entry[], s: Settings, advanceW?: (cp: number) => number): void {
  current = s
  if (advanceW) advW = advanceW
  const log = $('#log')
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80

  const frag = document.createDocumentFragment()
  for (const e of entries.slice(-60)) frag.append(bubble(e))
  if (!frag.childNodes.length) {
    const empty = document.createElement('p')
    empty.className = 'empty'
    empty.textContent = '대화가 시작되면 여기에 표시됩니다. 안경 없이도 아래 “직접 입력”으로 시험해 보세요.'
    frag.append(empty)
  }
  log.replaceChildren(frag)
  if (nearBottom) log.scrollTop = log.scrollHeight

  latest = entries.length ? entries[entries.length - 1] : null
  paintShow(latest)
}
