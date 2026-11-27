// Le risposte lette ad alta voce con la sintesi vocale del browser
// (intervista, ADR 0013, e chat, ADR 0027). Dipende dalle voci di sistema.

import { getLanguage } from './i18n'

export function speak(text: string) {
  if (!('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = getLanguage() === 'en' ? 'en-GB' : 'it-IT'
  window.speechSynthesis.speak(utterance)
}

export function stopSpeaking() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
}
