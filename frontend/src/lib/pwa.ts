/**
 * Installazione dell'app sul telefono o sul computer (PWA).
 *
 * Chi apre l'app dal browser riceve un invito a installarla: su Chrome, Edge e
 * Android il browser manda `beforeinstallprompt`, che teniamo da parte per
 * aprire il suo dialogo dal nostro bottone; su iPhone e iPad l'evento non
 * esiste e si spiega come aggiungerla alla schermata Home. Dove il browser non
 * sa installarla (es. Firefox desktop) non si mostra niente.
 *
 * L'evento puo' arrivare prima che React monti (l'app aspetta il catalogo
 * delle traduzioni), per questo `listenForInstall()` va chiamata subito in
 * main.tsx. File identico in tutte le app della suite.
 */

import { useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Cosa si puo' offrire: il dialogo del browser, le istruzioni iOS o niente. */
export type InstallOffer = 'prompt' | 'ios' | null

const DISMISS_KEY = 'pwa-install-dismissed'
/** Dopo "Non ora" l'invito torna fra un mese, non a ogni visita. */
const DISMISS_DAYS = 30

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((listener) => listener())
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** iPhone e iPad (iPadOS si presenta come Mac, ma col touch). */
export function isIos(): boolean {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

function dismissedRecently(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY))
    return Boolean(at) && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000
  } catch {
    return false
  }
}

/** Da chiamare all'avvio, prima di montare l'app. */
export function listenForInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Niente mini-barra del browser: l'invito lo mostriamo noi.
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    notify()
  })
}

function currentOffer(): InstallOffer {
  if (isStandalone() || dismissedRecently()) return null
  if (deferred) return 'prompt'
  return isIos() ? 'ios' : null
}

/** L'invito da mostrare adesso, con le azioni per installare o rimandare. */
export function useInstallOffer() {
  const [offer, setOffer] = useState<InstallOffer>(currentOffer)

  useEffect(() => {
    const update = () => setOffer(currentOffer())
    listeners.add(update)
    update()
    return () => {
      listeners.delete(update)
    }
  }, [])

  async function install() {
    const event = deferred
    if (!event) return
    // L'evento vale una volta sola: dopo il dialogo non si riusa.
    deferred = null
    await event.prompt()
    const { outcome } = await event.userChoice
    if (outcome === 'dismissed') dismiss()
    else notify()
  }

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()))
    } catch {
      // Navigazione privata senza storage: l'invito torna alla prossima visita.
    }
    notify()
  }

  return { offer, install, dismiss }
}
