// Chiedi a Languorino dal vivo (ADR 0027): si parla con la chat come al
// telefono e, se serve, si accende la fotocamera ("quanto ne metto?" davanti
// alla bilancia). Come l'intervista a voce (ADR 0014) il browser parla
// direttamente con Gemini Live con un token monouso preso dal backend, che ha
// gia' deciso istruzioni e dati (profilo, piano, nutrizionista, impostazioni).
// La fotocamera manda un fotogramma JPEG al secondo. A chiusura le
// trascrizioni tornano nella chat.

import { GoogleGenAI, Modality } from '@google/genai'
import type { LiveServerMessage, Session } from '@google/genai'
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'

import { useRefreshAi, useStartAskLive } from '../../api/hooks'
import type { InterviewMessage } from '../../api/hooks'
import { AiKeyIcon, useAiGate } from '../../components/Ai'
import { AiCost } from '../../components/AiCost'
import { ErrorBanner, Icon, IconButton } from '../../components/ui'
import { gettext } from '../../lib/i18n'
import { MicStream, VoicePlayer } from '../../lib/liveAudio'

type Line = { role: 'assistant' | 'user'; text: string; open: boolean }
type Phase = 'idle' | 'connecting' | 'live'

/** Un fotogramma al secondo basta per "cosa c'e' nel piatto" e costa poco. */
const FRAME_MS = 1000
/** Il lato lungo del fotogramma: Gemini lo riduce comunque a 768 px. */
const FRAME_SIZE = 768

export function canAskLive(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AudioContext !== 'undefined' &&
    typeof window.WebSocket !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  )
}

export function AskLive({
  onClose,
}: {
  /** Chiusa la conversazione: le righe dette, da aggiungere alla chat. */
  onClose: (lines: InterviewMessage[]) => void
}) {
  const start = useStartAskLive()
  const gate = useAiGate('ask_live')
  const refreshAi = useRefreshAi()
  const [phase, setPhase] = useState<Phase>('idle')
  const [speaking, setSpeaking] = useState(false)
  const [muted, setMuted] = useState(false)
  const [camera, setCamera] = useState(false)
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [lines, setLines] = useState<Line[]>([])
  const [error, setError] = useState('')
  const session = useRef<Session | null>(null)
  const mic = useRef<MicStream | null>(null)
  const player = useRef<VoicePlayer | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const timer = useRef<number>()
  const linesRef = useRef<Line[]>([])
  const bottom = useRef<HTMLDivElement>(null)
  linesRef.current = lines

  /** Aggiunge un pezzo di trascrizione alla riga aperta di quel ruolo. */
  const transcribe = (role: Line['role'], text: string) =>
    setLines((current) => {
      const next = current.map((line) =>
        line.role !== role && line.open ? { ...line, open: false } : line,
      )
      const last = next[next.length - 1]
      if (last && last.role === role && last.open) {
        next[next.length - 1] = { ...last, text: last.text + text }
        return next
      }
      return [...next, { role, text: text.trimStart(), open: true }]
    })

  const stopCamera = () => {
    window.clearInterval(timer.current)
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
  }

  const sendFrame = () => {
    const element = video.current
    if (!session.current || !element || !element.videoWidth) return
    const scale = Math.min(1, FRAME_SIZE / Math.max(element.videoWidth, element.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(element.videoWidth * scale)
    canvas.height = Math.round(element.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(element, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.7).split(',')[1]
    if (data) session.current.sendRealtimeInput({ video: { data, mimeType: 'image/jpeg' } })
  }

  const startCamera = async (side: 'environment' | 'user') => {
    stopCamera()
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: side, width: { ideal: 1280 } },
      })
      if (video.current) {
        video.current.srcObject = stream.current
        await video.current.play().catch(() => undefined)
      }
      timer.current = window.setInterval(sendFrame, FRAME_MS)
    } catch {
      setCamera(false)
      setError(gettext('Non riesco a usare la fotocamera: controlla i permessi del browser.'))
    }
  }

  const finish = () => {
    stopCamera()
    mic.current?.stop()
    mic.current = null
    const open = session.current
    session.current = null
    open?.close()
    player.current?.close()
    player.current = null
    setSpeaking(false)
    refreshAi()
    onClose(
      linesRef.current
        .map((line) => ({ role: line.role, text: line.text.trim() }))
        .filter((line) => line.text),
    )
  }

  const onMessage = (message: LiveServerMessage) => {
    const content = message.serverContent
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) player.current?.play(part.inlineData.data)
    }
    if (content?.interrupted) player.current?.interrupt()
    if (content?.inputTranscription?.text) transcribe('user', content.inputTranscription.text)
    if (content?.outputTranscription?.text)
      transcribe('assistant', content.outputTranscription.text)
    if (content?.turnComplete) {
      setLines((current) => current.map((line) => ({ ...line, open: false })))
    }
  }

  const begin = async () => {
    setError('')
    setPhase('connecting')
    try {
      const { token, model } = await start.mutateAsync()
      player.current = new VoicePlayer(setSpeaking)
      await player.current.resume()
      const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: 'v1alpha' } })
      session.current = await ai.live.connect({
        model,
        // Istruzioni, dati e trascrizioni sono fissati nel token.
        config: { responseModalities: [Modality.AUDIO] },
        callbacks: {
          onmessage: onMessage,
          onerror: () => setError(gettext('La conversazione si è interrotta. Riprova.')),
          onclose: () => {
            if (session.current) finish()
          },
        },
      })
      mic.current = new MicStream((data) =>
        session.current?.sendRealtimeInput({ audio: { data, mimeType: 'audio/pcm;rate=16000' } }),
      )
      await mic.current.start()
      setPhase('live')
      if (camera) void startCamera(facing)
      // Comincia lei con un saluto brevissimo.
      session.current.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: gettext('Ciao!') }] }],
        turnComplete: true,
      })
    } catch (caught) {
      stopCamera()
      mic.current?.stop()
      mic.current = null
      session.current?.close()
      session.current = null
      player.current?.close()
      player.current = null
      setPhase('idle')
      setError(
        caught instanceof Error && caught.name === 'NotAllowedError'
          ? gettext('Non riesco a usare il microfono: controlla i permessi del browser.')
          : caught instanceof Error && caught.message
            ? caught.message
            : gettext('La conversazione non è partita. Riprova.'),
      )
    }
  }

  // Uscendo dalla pagina si spegne tutto: microfono, fotocamera, voce e sessione.
  useEffect(
    () => () => {
      stopCamera()
      mic.current?.stop()
      session.current?.close()
      session.current = null
      player.current?.close()
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    if (mic.current) mic.current.muted = muted
  }, [muted])

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [lines.length])

  const toggleCamera = () => {
    const next = !camera
    setCamera(next)
    if (phase !== 'live') return
    if (next) void startCamera(facing)
    else stopCamera()
  }

  const flip = () => {
    const next = facing === 'environment' ? 'user' : 'environment'
    setFacing(next)
    if (camera && phase === 'live') void startCamera(next)
  }

  const live = phase === 'live'
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-neutral-900 text-white">
      <header className="flex items-center gap-2 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <IconButton
          icon="close"
          size="md"
          inheritColor
          label={gettext('Chiudi')}
          onClick={live ? finish : () => onClose([])}
        />
        <h2 className="flex-1 text-title-medium">{gettext('Parla con Languorino')}</h2>
        {camera && (
          <IconButton
            icon="flip_camera_android"
            size="md"
            inheritColor
            label={gettext('Cambia fotocamera')}
            onClick={flip}
          />
        )}
      </header>

      <div className="relative mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
        <div
          className={clsx(
            'overflow-hidden rounded-card bg-black',
            camera ? 'aspect-[3/4] max-h-[45vh] self-center sm:aspect-video' : 'hidden',
          )}
        >
          <video
            ref={video}
            muted
            playsInline
            className={clsx('h-full w-full object-cover', facing === 'user' && '-scale-x-100')}
          />
        </div>

        <div className="grid justify-items-center gap-3 py-2 text-center">
          <button
            type="button"
            onClick={live ? finish : begin}
            disabled={phase === 'connecting' || (!live && !gate.allowed)}
            aria-label={live ? gettext('Termina la conversazione') : gettext('Inizia a parlare')}
            className={clsx(
              'relative flex items-center justify-center rounded-pill text-white transition',
              camera ? 'h-20 w-20' : 'h-32 w-32',
              live && speaking ? 'bg-tertiary' : 'bg-primary',
              phase === 'connecting' && 'opacity-70',
              !live && !gate.allowed && 'cursor-not-allowed opacity-40',
            )}
          >
            {!live && gate.large && (
              <span className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-pill bg-tertiary-container text-on-tertiary-container shadow-sm">
                <AiKeyIcon />
              </span>
            )}
            {live && (
              <span
                className={clsx(
                  'absolute inset-0 rounded-pill',
                  speaking
                    ? 'animate-ping bg-tertiary opacity-40'
                    : !muted && 'animate-pulse bg-primary opacity-30',
                )}
              />
            )}
            <Icon
              name={
                live ? (speaking ? 'graphic_eq' : muted ? 'mic_off' : 'mic') : 'record_voice_over'
              }
              size={camera ? 36 : 56}
              className="relative"
            />
          </button>
          <div>
            <p className="text-title-medium">
              {phase === 'connecting'
                ? gettext('Mi collego…')
                : live
                  ? speaking
                    ? gettext('Sto parlando: puoi interrompermi')
                    : muted
                      ? gettext('Microfono spento')
                      : gettext('Ti ascolto')
                  : gettext('Chiedimi a voce, anche mostrandomi cosa hai davanti')}
            </p>
            <p className="mt-1 text-body-small opacity-80">
              {live
                ? gettext('Tocca il cerchio per finire: la conversazione resta nella chat.')
                : gettext(
                    'Accendi la fotocamera per farmi vedere un piatto, un’etichetta, la bilancia.',
                  )}
            </p>
          </div>
          {/* Fino a 15 minuti di voce e video: funzione grande, prima si dice quanto costa. */}
          {!live && phase !== 'connecting' && <AiCost feature="ask_live" />}
          <div className="flex gap-3">
            {live && (
              <IconButton
                icon={muted ? 'mic_off' : 'mic'}
                size="md"
                label={muted ? gettext('Riaccendi il microfono') : gettext('Spegni il microfono')}
                onClick={() => setMuted(!muted)}
                className="bg-white/20"
              />
            )}
            <IconButton
              icon={camera ? 'videocam_off' : 'videocam'}
              size="md"
              label={camera ? gettext('Spegni la fotocamera') : gettext('Accendi la fotocamera')}
              onClick={toggleCamera}
              className={camera ? 'bg-white text-neutral-900' : 'bg-white/20'}
            />
          </div>
          <ErrorBanner error={error || start.error} />
        </div>

        {lines.length > 0 && (
          <div className="flex flex-col gap-2">
            {lines.map((line, index) => (
              <div
                key={index}
                className={clsx(
                  'max-w-[85%] rounded-[20px] px-4 py-2 text-body-medium',
                  line.role === 'assistant'
                    ? 'self-start rounded-bl-[6px] bg-surface text-on-surface'
                    : 'self-end rounded-br-[6px] bg-primary text-on-primary',
                  line.open && 'opacity-80',
                )}
              >
                {line.text}
              </div>
            ))}
            <div ref={bottom} />
          </div>
        )}
      </div>
    </div>
  )
}
