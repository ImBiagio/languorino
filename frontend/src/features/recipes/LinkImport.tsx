// Ricette mandate da un link (ADR 0034): un reel, un video, un post o la
// pagina di un sito. Si arriva qui dal tasto Condividi del telefono (Android:
// l'app installata e' fra le destinazioni; iPhone: un comando rapido apre
// /condividi), incollando il link o il testo della ricetta. Il link diventa
// un lavoro di lettura come le foto: poi si rivede la bozza.

import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { useImportLink } from '../../api/hooks'
import { AiCost } from '../../components/AiCost'
import { Page } from '../../components/Layout'
import { CookbookIllustration } from '../../components/illustrations'
import { EmptyState, ErrorBanner, Icon, IconButton, Segmented } from '../../components/ui'
import { ApiError } from '../../lib/api'
import { gettext, interpolate } from '../../lib/i18n'
import type { Job } from '../../lib/types'

const FEATURE = 'import_recipe_link'

interface Existing {
  id: string
  title: string
}

/** La ricetta gia' nel ricettario, quando il server risponde 409. */
function existingFrom(error: unknown): Existing | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const recipe = (error.data as { recipe?: Existing } | null)?.recipe
  return recipe ?? null
}

/** Quello che il telefono condivide: un link, a volte dentro un testo. */
function looksLikeLink(value: string) {
  return /^https?:\/\/\S+$/i.test(value.trim())
}

/**
 * Il campo "link o testo" con Incolla e Leggi. Un link gia' importato mostra
 * la ricetta che c'e' e "Importa lo stesso".
 */
export function LinkImportForm({
  initial = '',
  onStarted,
  autoFocus,
}: {
  initial?: string
  onStarted: (job: Job) => void
  autoFocus?: boolean
}) {
  const [value, setValue] = useState(initial)
  const start = useImportLink()
  const existing = existingFrom(start.error)
  const canPaste = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText)

  const send = async (force = false) => {
    const trimmed = value.trim()
    if (!trimmed) return
    try {
      const job = await start.mutateAsync(
        looksLikeLink(trimmed) ? { url: trimmed, force } : { text: trimmed, force },
      )
      onStarted(job)
    } catch {
      // Errore (o ricetta gia' presente) sotto.
    }
  }

  return (
    <div className="grid gap-3">
      <label className="flex items-start gap-3 rounded-card bg-surface-container-high px-4 py-3 focus-within:ring-2 focus-within:ring-primary">
        <Icon name="link" size={22} className="mt-0.5 text-on-surface-variant" />
        <textarea
          className="min-h-[24px] min-w-0 flex-1 resize-none bg-transparent text-body-large outline-none placeholder:text-on-surface-variant"
          rows={looksLikeLink(value) || !value ? 1 : 4}
          placeholder={gettext('Incolla il link del reel o del sito, o il testo della ricetta')}
          value={value}
          autoFocus={autoFocus}
          onChange={(event) => {
            setValue(event.target.value)
            start.reset()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && looksLikeLink(value)) {
              event.preventDefault()
              void send()
            }
          }}
        />
        {canPaste && !value && (
          <button
            type="button"
            className="btn-text -my-1 shrink-0"
            onClick={async () => {
              try {
                setValue((await navigator.clipboard.readText()).trim())
              } catch {
                // Permesso negato: si incolla a mano.
              }
            }}
          >
            <Icon name="content_paste" size={20} />
            {gettext('Incolla')}
          </button>
        )}
      </label>

      {existing ? (
        <div className="flex flex-wrap items-center gap-3 rounded-row bg-secondary-container p-4 text-on-secondary-container">
          <Icon name="bookmark_added" size={22} />
          <span className="min-w-0 flex-1 text-body-medium">
            {interpolate(gettext('Ce l’hai già nel ricettario: “%s”.'), [existing.title])}
          </span>
          <Link to={`/ricette/${existing.id}`} className="btn-tonal">
            {gettext('Apri')}
          </Link>
          <button
            type="button"
            className="btn-text"
            disabled={start.isPending}
            onClick={() => void send(true)}
          >
            {gettext('Importa lo stesso')}
          </button>
        </div>
      ) : (
        <ErrorBanner error={start.error} />
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <AiCost feature={FEATURE} />
        <button
          type="button"
          className="btn-filled"
          disabled={!value.trim() || start.isPending}
          onClick={() => void send()}
        >
          <Icon name="auto_awesome" size={20} />
          {start.isPending ? gettext('Mando…') : gettext('Leggi la ricetta')}
        </button>
      </div>
    </div>
  )
}

/**
 * Come mandare una ricetta dai social senza copiare link: su Android l'app
 * installata e' fra le destinazioni di Condividi (share target del manifest);
 * su iPhone Safari non lo permette, quindi un comando rapido apre
 * ``/condividi?url=...`` con il link ricevuto.
 */
export function ShareHelp() {
  const isIos =
    typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent ?? '')
  const [platform, setPlatform] = useState<'ios' | 'android'>(isIos ? 'ios' : 'android')
  const prefix = `${window.location.origin}/condividi?url=`
  const [copied, setCopied] = useState(false)

  return (
    <details className="group rounded-card bg-surface-container-low p-5">
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <Icon name="ios_share" size={22} className="text-primary" />
        <span className="flex-1 text-title-medium">
          {gettext('Mandala direttamente da Instagram, TikTok o YouTube')}
        </span>
        <Icon name="expand_more" size={22} className="transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 grid gap-3 text-body-medium">
        <Segmented
          value={platform}
          onChange={setPlatform}
          options={[
            { value: 'ios', label: 'iPhone' },
            { value: 'android', label: 'Android' },
          ]}
        />
        {platform === 'android' ? (
          <ol className="grid list-decimal gap-2 pl-5">
            <li>
              {gettext(
                'Installa Languorino sul telefono: in Chrome, menu ⋮ → “Aggiungi a schermata Home” (o “Installa app”).',
              )}
            </li>
            <li>
              {gettext(
                'Sul reel tocca Condividi → Altro (o “Condividi tramite”) e scegli Languorino.',
              )}
            </li>
            <li>
              {gettext(
                'Si apre Languorino e legge la ricetta. Se l’avevi già installata e non compare, reinstallala.',
              )}
            </li>
          </ol>
        ) : (
          <>
            <p className="text-on-surface-variant">
              {gettext(
                'Su iPhone le app web non compaiono in Condividi: basta un comando rapido, da fare una volta sola.',
              )}
            </p>
            <ol className="grid list-decimal gap-2 pl-5">
              <li>{gettext('Apri l’app Comandi, tocca + e chiama il comando “Languorino”.')}</li>
              <li>
                {gettext(
                  'Nelle impostazioni del comando (i) attiva “Mostra nel foglio di condivisione”; come input lascia URL e testo.',
                )}
              </li>
              <li>{gettext('Aggiungi l’azione “Codifica URL” con “Input comando rapido”.')}</li>
              <li>
                {gettext(
                  'Aggiungi l’azione “Apri URL” e scrivi questo indirizzo seguito da “URL codificato”:',
                )}
                <span className="mt-1 flex items-center gap-2 rounded-row bg-surface-container-high px-3 py-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-body-small">
                    {prefix}
                  </code>
                  <IconButton
                    icon={copied ? 'check' : 'content_copy'}
                    label={gettext('Copia')}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(prefix)
                        setCopied(true)
                      } catch {
                        // Si copia a mano.
                      }
                    }}
                  />
                </span>
              </li>
              <li>
                {gettext(
                  'Sul reel tocca Condividi → … (Altro) → Languorino. La prima volta Safari chiede di entrare.',
                )}
              </li>
            </ol>
          </>
        )}
      </div>
    </details>
  )
}

/**
 * ``/condividi``: dove arriva il tasto Condividi (share target su Android,
 * comando rapido su iPhone). Parte da solo e porta alla lettura; se il link
 * c'e' gia' o non va, resta il campo per riprovare.
 */
export function SharePage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const start = useImportLink()
  const started = useRef(false)
  const url = params.get('url') ?? ''
  const text = params.get('text') ?? ''
  const title = params.get('title') ?? ''
  const shared = [url, text].filter(Boolean).join('\n').trim()
  const existing = existingFrom(start.error)

  useEffect(() => {
    // Una volta sola, anche con StrictMode che monta due volte.
    if (started.current || !shared) return
    started.current = true
    start
      .mutateAsync({ url, text, title })
      .then((job) => navigate(`/ricette/importa/${job.id}`, { replace: true }))
      .catch(() => {
        // Gia' presente o non valido: si mostra sotto.
      })
  }, [shared, url, text, title, start, navigate])

  const goTo = (job: Job) => navigate(`/ricette/importa/${job.id}`, { replace: true })

  return (
    <Page className="px-5 pb-8 pt-5 md:px-8 md:pt-8">
      <header className="mb-5 flex items-center gap-3">
        <IconButton
          icon="arrow_back"
          size="md"
          label={gettext('Ricette')}
          onClick={() => navigate('/ricette', { replace: true })}
        />
        <h1 className="flex-1 text-title-large">{gettext('Ricetta da un link')}</h1>
      </header>

      {shared && (start.isPending || start.isIdle) ? (
        <EmptyState
          illustration={<CookbookIllustration />}
          title={gettext('Ricevuto!')}
          description={gettext('Mando il link a Languorino…')}
          action={<div className="progress-indeterminate w-48" />}
        />
      ) : existing ? (
        <EmptyState
          icon="bookmark_added"
          title={gettext('Ce l’hai già nel ricettario')}
          description={existing.title}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                className="btn-outlined"
                disabled={start.isPending}
                onClick={() =>
                  start
                    .mutateAsync({ url, text, title, force: true })
                    .then(goTo)
                    .catch(() => undefined)
                }
              >
                {gettext('Importa lo stesso')}
              </button>
              <Link to={`/ricette/${existing.id}`} replace className="btn-filled">
                <Icon name="menu_book" size={20} />
                {gettext('Apri la ricetta')}
              </Link>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4">
          <ErrorBanner error={start.error} />
          <LinkImportForm initial={shared} onStarted={goTo} autoFocus={!shared} />
          <ShareHelp />
        </div>
      )}
    </Page>
  )
}
