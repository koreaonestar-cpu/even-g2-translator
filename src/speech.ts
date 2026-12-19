// Reads the translation aloud with the phone's built-in speech synthesis.

export function speechAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  )
}

export function stopSpeaking(): void {
  if (!speechAvailable()) return
  try {
    window.speechSynthesis.cancel()
  } catch {
    /* ignore */
  }
}

export function speak(text: string, lang: string, rate = 1): boolean {
  if (!speechAvailable() || !text.trim()) return false
  try {
    window.speechSynthesis.cancel()
    const u = new window.SpeechSynthesisUtterance(text)
    u.lang = lang
    u.rate = rate
    const prefix = lang.toLowerCase().split('-')[0]
    const voices = window.speechSynthesis.getVoices()
    const voice = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ?? voices.find((v) => v.lang.toLowerCase().startsWith(prefix))
    if (voice) u.voice = voice
    window.speechSynthesis.speak(u)
    return true
  } catch {
    return false
  }
}

/** true/false when the voice list is known, null when it is not loaded yet. */
export function hasVoice(lang: string): boolean | null {
  if (!speechAvailable()) return null
  const voices = window.speechSynthesis.getVoices()
  if (!voices.length) return null
  const prefix = lang.toLowerCase().split('-')[0]
  return voices.some((v) => v.lang.toLowerCase().startsWith(prefix))
}
