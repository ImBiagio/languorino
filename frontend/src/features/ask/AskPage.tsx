// Chiedi a Languorino (ADR 0016, 0027): domande su profilo, piano e piano del
// nutrizionista ("quanta pasta tra pranzo e cena?"), scritte, a voce o con
// una foto, o dal vivo con la fotocamera. Come risponde (solo il piano o
// anche fuori, se dire degli sgarri, tono, lunghezza) lo decidono le
// impostazioni, salvate nel profilo. Ogni domanda e' un job sul modello
// veloce; la chat legge soltanto, non cambia niente.

import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAsk, useJob, useProfile, useUpdateProfile } from '../../api/hooks'
import type { InterviewMessage } from '../../api/hooks'
import { FoodPattern } from '../../components/illustrations'
import { Chip, ErrorBanner, Icon, IconButton, Modal, Switch } from '../../components/ui'
import { gettext, interpolate } from '../../lib/i18n'
import { formatSeconds, useRecorder } from '../../lib/recorder'
import { speak, stopSpeaking } from '../../lib/speech'
import type { AskSettings } from '../../lib/types'
import { AskLive, canAskLive } from './AskLive'

/** Una riga della chat: quello che va al backend (`role`, `text`) e come si mostra. */
type Message = InterviewMessage & { attachment?: 'photo' | 'audio' | 'live' }

// La conversazione resta finche' la scheda e' aperta: uscire per guardare il
// piano e tornare non deve farla ripartire da capo. Le foto no: solo l'icona.
const STORAGE_KEY = 'languorino.ask'
const LISTENING = '🎤 …'

const DEFAULTS: AskSettings = {
  mode: 'plan',
  warn_off_plan: true,
  tone: 'friendly',
  length: 'short',
  read_aloud: false,
}

function loadMessages(): Message[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as unknown
    return Array.isArray(saved) ? (saved as Message[]) : []
  } catch {
    return []
  }
}

function saveMessages(messages: Message[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages))
  } catch {
    // Senza storage la chat funziona lo stesso, solo non sopravvive all'uscita.
  }
}

/** Al backend vanno solo ruolo e testo; una foto senza parole diventa "(foto)". */
function forBackend(messages: Message[]): InterviewMessage[] {
  return messages.map(({ role, text, attachment }) => ({
    role,
    text: text === LISTENING ? '' : attachment === 'photo' && !text ? gettext('(foto)') : text,
  }))
}

export function AskPage() {
  const navigate = useNavigate()
  const ask = useAsk()
  const { data: profile } = useProfile()
  const settings = profile?.ask_settings ?? DEFAULTS
  const [messages, setMessages] = useState<Message[]>(loadMessages)
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<File>()
  const [preview, setPreview] = useState<string>()
  const [jobId, setJobId] = useState<string>()
  const [showSettings, setShowSettings] = useState(false)
  const [live, setLive] = useState(false)
  const { data: job } = useJob(jobId)
  const handled = useRef<string>()
  const bottom = useRef<HTMLDivElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const thinking = ask.isPending || job?.status === 'queued' || job?.status === 'running'

  const suggestions = [
    gettext('Quanta pasta mangio oggi tra pranzo e cena?'),
    gettext('Cosa ceno domani?'),
    gettext('Stasera mangio fuori: cosa prendo?'),
    gettext('Ho mangiato una pizza: ho sgarrato?'),
  ]

  const choosePhoto = (file: File | undefined) => {
    if (preview) URL.revokeObjectURL(preview)
    setPhoto(file)
    setPreview(file ? URL.createObjectURL(file) : undefined)
  }

  const send = async (question: string, audio?: File) => {
    const value = question.trim()
    if (thinking || (!value && !audio && !photo)) return
    const attachment = audio ? 'audio' : photo ? 'photo' : undefined
    const line: Message = { role: 'user', text: audio ? LISTENING : value, attachment }
    const history = [...messages, line]
    const sentPhoto = photo
    setText('')
    choosePhoto(undefined)
    setMessages(history)
    stopSpeaking()
    try {
      const started = await ask.mutateAsync({
        messages: forBackend(history),
        audio,
        photo: sentPhoto,
      })
      setJobId(started.id)
    } catch {
      // Errore in fondo.
    }
  }

  const recorder = useRecorder((file) => void send('', file))

  useEffect(() => {
    if (!job || job.status !== 'ready' || handled.current === job.id) return
    handled.current = job.id
    const reply = job.result.reply ?? ''
    setMessages((current) => {
      const next = [...current]
      const last = next[next.length - 1]
      if (last?.text === LISTENING) {
        next[next.length - 1] = { ...last, text: job.result.heard || gettext('(messaggio vocale)') }
      }
      return [...next, { role: 'assistant', text: reply }]
    })
    if (settings.read_aloud && reply) speak(reply)
  }, [job]) // eslint-disable-line react-hooks/exhaustive-deps

  // Un vocale non capito: la riga "🎤 …" se ne va, resta l'errore.
  useEffect(() => {
    if (job?.status === 'failed') {
      setMessages((current) =>
        current[current.length - 1]?.text === LISTENING ? current.slice(0, -1) : current,
      )
    }
  }, [job?.status])

  useEffect(() => saveMessages(messages), [messages])

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, thinking])

  useEffect(() => () => stopSpeaking(), [])

  return (
    <div className="flex min-h-dvh flex-col bg-surface-container-low">
      <header className="relative overflow-hidden bg-primary text-on-primary">
        <FoodPattern tone="dark" opacity={0.3} />
        <div className="relative mx-auto flex max-w-2xl items-center gap-1 px-4 py-3">
          <IconButton
            icon="arrow_back"
            size="md"
            inheritColor
            label={gettext('Indietro')}
            onClick={() => navigate(-1)}
          />
          <div className="ml-2 min-w-0 flex-1">
            <h1 className="text-title-medium">{gettext('Chiedi a Languorino')}</h1>
            <p className="truncate text-body-small opacity-90">
              {settings.mode === 'flexible'
                ? gettext('Parte dal tuo piano, ma ti aiuta anche fuori')
                : gettext('Risponde con il tuo profilo e il tuo piano')}
            </p>
          </div>
          {canAskLive() && (
            <IconButton
              icon="video_chat"
              size="md"
              inheritColor
              label={gettext('Parla dal vivo')}
              disabled={thinking}
              onClick={() => setLive(true)}
            />
          )}
          <IconButton
            icon="tune"
            size="md"
            inheritColor
            label={gettext('Come risponde')}
            onClick={() => setShowSettings(true)}
          />
          {messages.length > 0 && (
            <IconButton
              icon="restart_alt"
              size="md"
              inheritColor
              label={gettext('Nuova conversazione')}
              disabled={thinking}
              onClick={() => {
                setMessages([])
                setJobId(undefined)
                ask.reset()
                stopSpeaking()
              }}
            />
          )}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-4 py-4">
        <div className="max-w-[85%] self-start rounded-[20px] rounded-bl-[6px] bg-surface px-4 py-2.5 text-body-large text-on-surface shadow-sm">
          {gettext(
            'Chiedimi quello che vuoi sui tuoi pasti: grammature, cosa mangi o cucini e quando, cosa dice il piano del nutrizionista. Puoi anche parlarmi o mandarmi una foto.',
          )}
        </div>
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="state rounded-pill border border-outline-variant bg-surface px-4 py-2 text-left text-label-large text-on-surface"
                onClick={() => void send(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}
        {messages.map((message, index) => (
          <div
            key={index}
            className={clsx(
              'max-w-[85%] whitespace-pre-line rounded-[20px] px-4 py-2.5 text-body-large',
              message.role === 'assistant'
                ? 'self-start rounded-bl-[6px] bg-surface text-on-surface shadow-sm'
                : 'self-end rounded-br-[6px] bg-primary text-on-primary',
            )}
          >
            {message.attachment && message.attachment !== 'audio' && (
              <span className="mb-1 flex items-center gap-1 text-label-small opacity-80">
                <Icon
                  name={message.attachment === 'photo' ? 'photo_camera' : 'graphic_eq'}
                  size={16}
                />
                {message.attachment === 'photo' ? gettext('Foto') : gettext('Dal vivo')}
              </span>
            )}
            {message.text}
          </div>
        ))}
        {thinking && (
          <div className="flex items-center gap-1.5 self-start rounded-[20px] rounded-bl-[6px] bg-surface px-4 py-3 shadow-sm">
            {[0, 1, 2].map((dot) => (
              <span
                key={dot}
                className="h-2 w-2 animate-pulse rounded-pill bg-on-surface-variant"
                style={{ animationDelay: `${dot * 200}ms` }}
              />
            ))}
          </div>
        )}
        <ErrorBanner error={ask.error ?? (job?.status === 'failed' ? job.error : null)} />
        <div ref={bottom} />
      </main>

      <footer className="sticky bottom-0 border-t border-outline-variant bg-surface">
        {preview && (
          <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 pt-3">
            <img src={preview} alt="" className="h-14 w-14 rounded-nested object-cover" />
            <span className="flex-1 text-body-small text-on-surface-variant">
              {gettext('La foto parte con la domanda.')}
            </span>
            <IconButton
              icon="close"
              label={gettext('Togli la foto')}
              onClick={() => choosePhoto(undefined)}
            />
          </div>
        )}
        <form
          className="safe-bottom mx-auto flex max-w-2xl items-end gap-2 px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault()
            void send(text)
          }}
        >
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              choosePhoto(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          {!recorder.recording && (
            <IconButton
              icon="photo_camera"
              size="md"
              label={gettext('Manda una foto')}
              disabled={thinking}
              onClick={() => camera.current?.click()}
              className="bg-surface-container-high"
            />
          )}
          {recorder.recording ? (
            <div className="flex min-h-[48px] flex-1 items-center gap-3 rounded-pill bg-error-container px-4 text-on-error-container">
              <span className="h-3 w-3 animate-pulse rounded-pill bg-error" />
              <span className="flex-1 text-body-large">
                {interpolate(gettext('Ti ascolto… %s'), [formatSeconds(recorder.seconds)])}
              </span>
            </div>
          ) : (
            <textarea
              className="field-input max-h-40 min-h-[48px] flex-1 resize-none rounded-[24px] bg-surface-container-high px-4 py-3"
              rows={1}
              maxLength={1000}
              placeholder={photo ? gettext('Cosa vuoi sapere?') : gettext('Scrivi una domanda')}
              value={text}
              disabled={thinking}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }}
            />
          )}
          {recorder.supported && !text.trim() && !photo ? (
            <IconButton
              icon={recorder.recording ? 'stop' : 'mic'}
              size="md"
              label={recorder.recording ? gettext('Ferma e invia') : gettext('Chiedi a voce')}
              disabled={thinking}
              onClick={() => (recorder.recording ? recorder.stop() : recorder.start())}
              className={clsx(
                recorder.recording
                  ? 'bg-error text-white'
                  : 'bg-primary-container text-on-primary-container',
              )}
            />
          ) : (
            <IconButton
              icon="send"
              size="md"
              label={gettext('Invia')}
              disabled={thinking || (!text.trim() && !photo)}
              onClick={() => void send(text)}
              className="bg-primary text-on-primary disabled:opacity-40"
            />
          )}
        </form>
        {recorder.error && (
          <p className="mx-auto max-w-2xl px-4 pb-3 text-body-small text-error">{recorder.error}</p>
        )}
      </footer>

      {showSettings && profile && (
        <AskSettingsDialog settings={settings} onClose={() => setShowSettings(false)} />
      )}
      {live && (
        <AskLive
          onClose={(lines) => {
            setLive(false)
            if (lines.length) {
              setMessages((current) => [
                ...current,
                ...lines.map((line): Message => ({ ...line, attachment: 'live' })),
              ])
            }
          }}
        />
      )}
    </div>
  )
}

/** Come risponde la chat (ADR 0027): si salva nel profilo, vale anche dal vivo. */
function AskSettingsDialog({ settings, onClose }: { settings: AskSettings; onClose: () => void }) {
  const update = useUpdateProfile()
  const change = (patch: Partial<AskSettings>) =>
    update.mutate({ ask_settings: { ...settings, ...patch } })

  return (
    <Modal open onClose={onClose} title={gettext('Come risponde Languorino')}>
      <div className="grid gap-5">
        <section className="grid gap-2">
          <h3 className="text-label-large text-on-surface-variant">
            {gettext('Quanto è fedele al piano')}
          </h3>
          <Option
            icon="rule"
            title={gettext('Solo il piano')}
            description={gettext('Risponde con il piano e le sostituzioni del nutrizionista.')}
            selected={settings.mode === 'plan'}
            onClick={() => change({ mode: 'plan' })}
          />
          <Option
            icon="explore"
            title={gettext('Flessibile')}
            description={gettext(
              'Parte dal piano ma ti aiuta anche fuori: ristorante, cibi che non ci sono, sostituzioni stimate.',
            )}
            selected={settings.mode === 'flexible'}
            onClick={() => change({ mode: 'flexible' })}
          />
        </section>

        <label className="flex items-center gap-3">
          <Icon name="flag" size={22} className="text-on-surface-variant" />
          <span className="min-w-0 flex-1">
            <span className="block text-body-large">{gettext('Dimmi quando sgarro')}</span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Se quello che racconti esce dal piano te lo dice, e come rientrare.')}
            </span>
          </span>
          <Switch
            checked={settings.warn_off_plan}
            onChange={(value) => change({ warn_off_plan: value })}
            label={gettext('Dimmi quando sgarro')}
          />
        </label>

        <section className="grid gap-2">
          <h3 className="text-label-large text-on-surface-variant">{gettext('Tono')}</h3>
          <div className="flex flex-wrap gap-2">
            <Chip
              label={gettext('Incoraggiante')}
              selected={settings.tone === 'friendly'}
              onClick={() => change({ tone: 'friendly' })}
            />
            <Chip
              label={gettext('Diretto')}
              selected={settings.tone === 'direct'}
              onClick={() => change({ tone: 'direct' })}
            />
          </div>
        </section>

        <section className="grid gap-2">
          <h3 className="text-label-large text-on-surface-variant">{gettext('Risposte')}</h3>
          <div className="flex flex-wrap gap-2">
            <Chip
              label={gettext('Brevi')}
              selected={settings.length === 'short'}
              onClick={() => change({ length: 'short' })}
            />
            <Chip
              label={gettext('Con i conti e il perché')}
              selected={settings.length === 'detailed'}
              onClick={() => change({ length: 'detailed' })}
            />
          </div>
        </section>

        <label className="flex items-center gap-3">
          <Icon name="volume_up" size={22} className="text-on-surface-variant" />
          <span className="min-w-0 flex-1 text-body-large">
            {gettext('Leggi le risposte ad alta voce')}
          </span>
          <Switch
            checked={settings.read_aloud}
            onChange={(value) => change({ read_aloud: value })}
            label={gettext('Leggi le risposte ad alta voce')}
          />
        </label>
        <ErrorBanner error={update.error} />
      </div>
    </Modal>
  )
}

function Option({
  icon,
  title,
  description,
  selected,
  onClick,
}: {
  icon: string
  title: string
  description: string
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={clsx(
        'state flex items-start gap-3 rounded-row p-4 text-left',
        selected
          ? 'bg-secondary-container text-on-secondary-container'
          : 'bg-surface-container-low',
      )}
    >
      <Icon name={icon} size={22} />
      <span className="min-w-0 flex-1">
        <span className="block text-body-large font-medium">{title}</span>
        <span className="block text-body-small opacity-90">{description}</span>
      </span>
      {selected && <Icon name="check_circle" size={22} filled />}
    </button>
  )
}
