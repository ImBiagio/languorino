import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { useJobs, useRecipes, useStartImport, useTags } from '../../api/hooks'
import { AiKeyIcon, useAiGate } from '../../components/Ai'
import { AiCost } from '../../components/AiCost'
import { Page, PageHeader } from '../../components/Layout'
import { CookbookIllustration, RecipeCover } from '../../components/illustrations'
import { Chip, EmptyState, ErrorBanner, Fab, Icon, Modal, Skeleton } from '../../components/ui'
import { gettext, interpolate, ngettext } from '../../lib/i18n'
import { formatSeconds, useRecorder } from '../../lib/recorder'
import type { Job, RecipeFilters, RecipeSummary } from '../../lib/types'
import { preferenceLabel } from '../profile/options'
import { RecipeTabs } from './BooksPages'
import { difficultyLabel, formatMinutes } from './options'

/** Le ricette "veloci" del filtro rapido: quelle da fare in mezz'ora. */
const QUICK_MINUTES = 30

/** Il ricettario: ricerca, filtri rapidi, griglia di card. */
export function RecipesPage() {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [quick, setQuick] = useState(false)
  const [adding, setAdding] = useState(false)
  const { data: jobs } = useJobs(['queued', 'running', 'ready'], 'import_recipes')

  // La ricerca parte quando si smette di scrivere, non a ogni lettera.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [text])

  const filters: RecipeFilters = {
    q: query,
    tag: tags,
    max_minutes: quick ? QUICK_MINUTES : undefined,
  }
  const { data, error, isPending } = useRecipes(filters)
  const { data: allTags } = useTags()
  const usedTags = (allTags ?? []).filter((tag) => tag.recipe_count > 0)
  const filtering = Boolean(query || tags.length || quick)
  const recipes = data?.results ?? []

  return (
    <Page>
      <PageHeader
        title={gettext('Ricette')}
        subtitle={
          data?.count && !filtering
            ? interpolate(
                ngettext('%s ricetta nel ricettario', '%s ricette nel ricettario', data.count),
                [data.count],
              )
            : gettext('Il tuo ricettario')
        }
      />
      <div className="grid gap-4 px-5 md:px-8">
        <RecipeTabs />
        {jobs?.map((job) => (
          <JobBanner key={job.id} job={job} />
        ))}
        <label className="flex items-center gap-3 rounded-pill bg-surface-container-high px-5 py-3 focus-within:ring-2 focus-within:ring-primary">
          <Icon name="search" size={22} className="text-on-surface-variant" />
          <input
            className="min-w-0 flex-1 bg-transparent text-body-large outline-none placeholder:text-on-surface-variant"
            placeholder={gettext('Cerca per nome, ingrediente o tag')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            type="search"
          />
        </label>

        {(usedTags.length > 0 || recipes.length > 0 || quick) && (
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0">
            <Chip
              icon={quick ? 'check' : 'bolt'}
              label={interpolate(gettext('Pronte in %s min'), [QUICK_MINUTES])}
              selected={quick}
              onClick={() => setQuick(!quick)}
            />
            {usedTags.map((tag) => {
              const active = tags.includes(tag.name)
              return (
                <Chip
                  key={tag.id}
                  icon={active ? 'check' : 'sell'}
                  label={tag.name}
                  selected={active}
                  onClick={() =>
                    setTags(active ? tags.filter((name) => name !== tag.name) : [...tags, tag.name])
                  }
                />
              )
            })}
          </div>
        )}

        <ErrorBanner error={error} />

        {isPending && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-52 rounded-card" />
            ))}
          </div>
        )}

        {!isPending && recipes.length === 0 && !filtering && (
          <EmptyState
            illustration={<CookbookIllustration />}
            title={gettext('Il ricettario è vuoto')}
            description={gettext(
              'Scrivi le ricette che fai di solito: il piano alimentare partirà da queste.',
            )}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/ricette/importa" className="btn-tonal">
                  <Icon name="photo_camera" size={20} />
                  {gettext('Da foto o PDF')}
                </Link>
                <Link to="/ricette/nuova" className="btn-filled">
                  <Icon name="add" size={20} />
                  {gettext('Scrivi la prima ricetta')}
                </Link>
              </div>
            }
          />
        )}

        {!isPending && recipes.length === 0 && filtering && (
          <EmptyState
            icon="search_off"
            title={gettext('Nessuna ricetta trovata')}
            description={gettext('Prova a togliere un filtro o a cercare un’altra parola.')}
          />
        )}

        {recipes.length > 0 && (
          <div
            className={clsx(
              'grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 lg:grid-cols-4',
              data && isPending && 'opacity-60',
            )}
          >
            {recipes.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
        )}
      </div>
      <Fab icon="add" label={gettext('Nuova ricetta')} onClick={() => setAdding(true)} />
      <AddSheet open={adding} onClose={() => setAdding(false)} />
    </Page>
  )
}

/**
 * La card di una ricetta. `showSaved`: nei ricettari PDF, il segno su quelle
 * gia' salvate nel proprio ricettario.
 */
export function RecipeCard({ recipe, showSaved }: { recipe: RecipeSummary; showSaved?: boolean }) {
  const restrictions = recipe.warnings.filter((item) => item.kind !== 'dislike')
  const dislikes = recipe.warnings.filter((item) => item.kind === 'dislike')
  return (
    <Link
      to={`/ricette/${recipe.id}`}
      className="state card-elevated flex flex-col overflow-hidden bg-surface-container-low"
    >
      <div className="relative h-28 sm:h-32">
        <RecipeCover recipe={recipe} size={56} />
        {restrictions.length > 0 && (
          <span
            className="absolute left-2 top-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-pill bg-error px-2.5 py-1 text-label-small text-white"
            title={restrictions.map(preferenceLabel).join(', ')}
          >
            <Icon name="warning" size={14} filled />
            <span className="truncate">{restrictions.map(preferenceLabel).join(', ')}</span>
          </span>
        )}
        {showSaved && recipe.in_cookbook && (
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-pill bg-primary px-2.5 py-1 text-label-small text-on-primary">
            <Icon name="bookmark_added" size={14} filled />
            {gettext('Nel tuo ricettario')}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <h2 className="line-clamp-2 text-body-large font-medium">{recipe.title}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-small text-on-surface-variant">
          {recipe.total_minutes > 0 && (
            <span className="inline-flex items-center gap-1">
              <Icon name="schedule" size={16} />
              {formatMinutes(recipe.total_minutes)}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Icon name="signal_cellular_alt" size={16} />
            {difficultyLabel(recipe.difficulty)}
          </span>
        </p>
        {dislikes.length > 0 && (
          <p className="inline-flex items-center gap-1 text-body-small text-on-surface-variant">
            <Icon name="thumb_down" size={14} />
            <span className="truncate">{dislikes.map((item) => item.label).join(', ')}</span>
          </p>
        )}
        {recipe.tags.length > 0 && (
          <p className="mt-auto truncate pt-1 text-label-small text-primary">
            {recipe.tags.map((tag) => `#${tag}`).join(' ')}
          </p>
        )}
      </div>
    </Link>
  )
}

/** Un import in corso o da rivedere, sopra il ricettario. */
function JobBanner({ job }: { job: Job }) {
  const ready = job.status === 'ready'
  return (
    <Link
      to={`/ricette/importa/${job.id}`}
      className={clsx(
        'state flex items-center gap-3 rounded-row px-4 py-3',
        ready
          ? 'bg-tertiary-container text-on-tertiary-container'
          : 'bg-surface-container-high text-on-surface',
      )}
    >
      <Icon
        name={ready ? 'rate_review' : 'auto_awesome'}
        size={22}
        className={ready ? '' : 'animate-pulse'}
      />
      <span className="min-w-0 flex-1 text-body-medium">
        {ready
          ? (job.result.recipes?.length ?? 0) > 0
            ? interpolate(
                ngettext(
                  '%s ricetta letta da rivedere',
                  '%s ricette lette da rivedere',
                  job.result.recipes?.length ?? 0,
                ),
                [job.result.recipes?.length ?? 0],
              )
            : gettext('Lettura finita: guarda il risultato')
          : gettext('Sto leggendo le tue ricette…')}
      </span>
      <Icon name="chevron_right" size={22} />
    </Link>
  )
}

/** Il FAB "Nuova ricetta" offre le strade: da foto/PDF, a voce o a mano. */
function AddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const go = (to: string) => {
    onClose()
    navigate(to)
  }
  return (
    <Modal open={open} onClose={onClose} title={gettext('Aggiungi una ricetta')}>
      <div className="grid gap-2">
        <VoiceRecipe onStarted={(job) => go(`/ricette/importa/${job}`)} />
        <button
          type="button"
          className="state flex items-center gap-4 rounded-row bg-surface-container-low p-4 text-left"
          onClick={() => go('/ricette/importa')}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary text-on-primary">
            <Icon name="photo_camera" size={24} />
          </span>
          <span>
            <span className="block text-body-large font-medium">{gettext('Da foto o PDF')}</span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Quaderno di casa, ricettario, piano del nutrizionista')}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="state flex items-center gap-4 rounded-row bg-surface-container-low p-4 text-left"
          onClick={() => go('/ricette/nuova')}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary-container text-on-secondary-container">
            <Icon name="edit_note" size={24} />
          </span>
          <span>
            <span className="block text-body-large font-medium">{gettext('Scrivila a mano')}</span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Ingredienti dal catalogo, passi, tag')}
            </span>
          </span>
        </button>
      </div>
    </Modal>
  )
}

/**
 * Una ricetta raccontata a voce (ADR 0013): si registra qui, la registrazione
 * parte come lettura (stesso job delle foto, ma su cornhub e' la funzione
 * grande ``import_recipe_voice``, con capability audio) e si rivede la bozza
 * prima di salvarla.
 */
function VoiceRecipe({ onStarted }: { onStarted: (job: string) => void }) {
  const start = useStartImport()
  const gate = useAiGate('import_recipe_voice')
  const recorder = useRecorder(async (file) => {
    try {
      const job = await start.mutateAsync([file])
      onStarted(job.id)
    } catch {
      // Errore sotto.
    }
  })
  if (!recorder.supported) return null
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className={clsx(
          'state flex items-center gap-4 rounded-row p-4 text-left disabled:cursor-not-allowed disabled:opacity-40',
          recorder.recording
            ? 'bg-error-container text-on-error-container'
            : 'bg-surface-container-low',
        )}
        onClick={() => (recorder.recording ? recorder.stop() : recorder.start())}
        disabled={start.isPending || (!recorder.recording && !gate.allowed)}
      >
        <span
          className={clsx(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px]',
            recorder.recording
              ? 'bg-error text-white'
              : 'bg-tertiary-container text-on-tertiary-container',
          )}
        >
          <Icon name={recorder.recording ? 'stop' : 'mic'} size={24} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-body-large font-medium">
            {recorder.recording
              ? interpolate(gettext('Ti ascolto… %s'), [formatSeconds(recorder.seconds)])
              : start.isPending
                ? gettext('Carico…')
                : gettext('Raccontala a voce')}
            {gate.large && !recorder.recording && <AiKeyIcon />}
          </span>
          <span className="block text-body-small opacity-80">
            {recorder.recording
              ? gettext('Tocca di nuovo quando hai finito')
              : gettext('Ingredienti e passi come li diresti a qualcuno: li scrivo io')}
          </span>
        </span>
      </button>
      {!recorder.recording && <AiCost feature="import_recipe_voice" />}
      {(recorder.error || start.error) && <ErrorBanner error={recorder.error || start.error} />}
    </div>
  )
}
