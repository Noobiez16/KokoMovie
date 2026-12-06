import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import changelog from '../../../../docs/changelog.md?raw'
import { DarkSelect } from './ui/DarkSelect'

type HelpView = 'documentation' | 'feedback'
type FeedbackKind = 'Bug' | 'Feature' | 'Improvement' | 'Other'

interface TrackedFeedback {
  id: string
  title: string
  createdAt: string
  notified?: boolean
}

interface GitHubIssue {
  html_url: string
  state: 'open' | 'closed'
  state_reason?: string | null
  body?: string | null
  comments_url: string
  pull_request?: unknown
}

interface GitHubComment { body?: string | null; html_url: string }

const REPO = 'Noobiez16/KokoMovie'
const TRACKING_KEY = 'km_feedback_tracking_v1'
const LAST_CHECK_KEY = 'km_feedback_last_check_v1'
const CHECK_INTERVAL_MS = 15 * 60 * 1000
const TRACKING_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000
const DONE_PATTERN = /\[DONE\]\s*([\s\S]+)/i
const VERSION_PATTERN = /\bv(\d+\.\d+\.\d+(?:[-\w.]*)?)/i

function readTracked(): TrackedFeedback[] {
  try { return JSON.parse(localStorage.getItem(TRACKING_KEY) ?? '[]') as TrackedFeedback[] } catch { return [] }
}

function saveTracked(items: TrackedFeedback[]): void {
  localStorage.setItem(TRACKING_KEY, JSON.stringify(items))
}

function markdownLines(source: string) {
  return source.split('\n').map((line, index) => {
    if (line.startsWith('## ')) return <h2 key={index} className="mt-7 text-xl font-bold text-white">{line.slice(3)}</h2>
    if (line.startsWith('### ')) return <h3 key={index} className="mt-5 text-sm font-bold uppercase tracking-wider text-violet-300">{line.slice(4)}</h3>
    if (line.startsWith('- ')) return <div key={index} className="ml-1 mt-2 flex gap-2 text-sm leading-6 text-white/75"><span className="text-violet-400">•</span><span>{line.slice(2).replace(/\*\*/g, '')}</span></div>
    if (!line.trim() || line === '---') return <div key={index} className="h-2" />
    if (line.startsWith('# ')) return null
    return <p key={index} className="mt-2 text-sm leading-6 text-white/65">{line.replace(/\*\*/g, '')}</p>
  })
}

export function HelpCenter() {
  const { t } = useTranslation()
  const categoryLabelId = useId()
  const headingId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [view, setView] = useState<HelpView | null>(null)
  const [kind, setKind] = useState<FeedbackKind>('Bug')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [completion, setCompletion] = useState<{ text: string; version?: string; url: string } | null>(null)
  const renderedChangelog = useMemo(() => markdownLines(changelog), [])
  const isOpen = view !== null

  useEffect(() => {
    const dialog = dialogRef.current
    if (!isOpen || !dialog) return
    const previousFocus = document.activeElement
    dialog.showModal()
    closeButtonRef.current?.focus()
    return () => {
      dialog.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [isOpen])

  const checkFeedback = useCallback(async () => {
    const now = Date.now()
    const lastCheck = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0)
    if (now - lastCheck < CHECK_INTERVAL_MS) return
    localStorage.setItem(LAST_CHECK_KEY, String(now))
    const tracked = readTracked().filter((entry) => now - new Date(entry.createdAt).getTime() < TRACKING_MAX_AGE_MS)
    let changed = false
    for (const item of tracked.filter((entry) => !entry.notified).slice(0, 5)) {
      try {
        const query = encodeURIComponent(`repo:${REPO} is:issue \"${item.id}\"`)
        const result = await window.electronAPI?.apiRequest({
          url: `https://api.github.com/search/issues?q=${query}&per_page=5`, method: 'GET',
          headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        })
        if (!result?.ok) continue
        const issue = (JSON.parse(result.body).items as GitHubIssue[] | undefined)?.find((candidate) => !candidate.pull_request)
        if (!issue || issue.state !== 'closed') continue
        let doneSource = issue.body ?? ''
        let doneUrl = issue.html_url
        const comments = await window.electronAPI?.apiRequest({
          url: issue.comments_url, method: 'GET',
          headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        })
        if (comments?.ok) {
          const doneComment = (JSON.parse(comments.body) as GitHubComment[]).reverse().find((comment) => DONE_PATTERN.test(comment.body ?? ''))
          if (doneComment) { doneSource = doneComment.body ?? ''; doneUrl = doneComment.html_url }
        }
        const done = doneSource.match(DONE_PATTERN)
        if (!done) continue
        const version = doneSource.match(VERSION_PATTERN)?.[1]
        item.notified = true
        changed = true
        setCompletion({ text: done[1].trim(), version, url: doneUrl })
        break
      } catch { /* GitHub may be offline or rate-limited; retry on the next app session. */ }
    }
    if (changed || tracked.length !== readTracked().length) saveTracked(tracked)
  }, [])

  useEffect(() => {
    const off = window.electronAPI?.onHelpAction(setView)
    const onLocalHelp = () => setView('documentation')
    window.addEventListener('kokomovie:help', onLocalHelp)
    void checkFeedback()
    const onFocus = () => { void checkFeedback() }
    window.addEventListener('focus', onFocus)
    return () => { off?.(); window.removeEventListener('focus', onFocus); window.removeEventListener('kokomovie:help', onLocalHelp) }
  }, [checkFeedback])

  const submitFeedback = async () => {
    if (!title.trim() || description.trim().length < 10) return
    const id = `KMF-${crypto.randomUUID()}`
    const version = await window.electronAPI?.getAppVersion().catch(() => 'unknown') ?? 'unknown'
    const platform = await window.electronAPI?.getPlatform().catch(() => 'unknown') ?? 'unknown'
    const body = [
      description.trim(), '', '---', `Feedback ID: ${id}`, `KokoMovie: v${version}`, `Platform: ${platform}`,
      '', '> Maintainer: when resolved, close this issue and add a comment beginning `[DONE]`. Include the changelog version and a short user-facing explanation so the app can notify this installation.',
    ].join('\n')
    saveTracked([...readTracked(), { id, title: title.trim(), createdAt: new Date().toISOString() }].slice(-20))
    const url = `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(`[${kind}] ${title.trim()}`)}&body=${encodeURIComponent(body)}`
    window.open(url, '_blank', 'noopener,noreferrer')
    setView(null); setTitle(''); setDescription(''); setKind('Bug')
  }

  return (
    <>
      {view && <dialog
        ref={dialogRef}
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        onCancel={(e) => { e.preventDefault(); setView(null) }}
        onMouseDown={(e) => { if (e.target === e.currentTarget) setView(null) }}
        className="km-surface-glass km-modal-enter m-auto w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-2xl p-0 backdrop:bg-black/75"
      >
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
            <div><h2 id={headingId} className="text-lg font-bold text-white">{view === 'documentation' ? t('help.changelog') : t('help.sendFeedback')}</h2><p id={descriptionId} className="mt-1 text-xs text-violet-100/75">{view === 'documentation' ? t('help.changelogDescription') : t('help.feedbackDescription')}</p></div>
            <button ref={closeButtonRef} type="button" onClick={() => setView(null)} className="km-btn-ghost p-2 text-violet-100/75" aria-label={t('common.close')}>✕</button>
          </header>
          {view === 'documentation' ? <div tabIndex={0} className="km-scrollbar-thin overflow-y-auto px-5 pb-8 sm:px-7">{renderedChangelog}</div> :
            <div className="km-scrollbar-thin space-y-5 overflow-y-auto p-6">
              <div className="rounded-xl bg-violet-500/12 p-4 text-xs leading-5 text-violet-200">{t('help.githubPrivacy')}</div>
              <div>
                <span id={categoryLabelId} className="mb-2 block text-sm font-medium text-violet-100/85">{t('help.category')}</span>
                <DarkSelect
                  id="help-feedback-category"
                  ariaLabelledBy={categoryLabelId}
                  value={kind}
                  onChange={(next) => setKind(next as FeedbackKind)}
                  options={(['Bug', 'Feature', 'Improvement', 'Other'] as FeedbackKind[]).map((value) => ({
                    value,
                    label: t(`help.kind.${value.toLowerCase()}`),
                  }))}
                  className="w-full"
                />
              </div>
              <label className="block text-sm font-medium text-violet-100/85">{t('help.feedbackTitle')}<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t('help.titlePlaceholder')} className="km-input mt-2" /></label>
              <label className="block text-sm font-medium text-violet-100/85">{t('help.details')}<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={7} placeholder={t('help.detailsPlaceholder')} className="km-input mt-2 resize-y" /></label>
              <div className="flex justify-end gap-3"><button onClick={() => setView(null)} className="km-button-secondary px-4 py-2 text-sm">{t('common.cancel')}</button><button onClick={() => void submitFeedback()} disabled={!title.trim() || description.trim().length < 10} className="km-btn-primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-40">{t('help.reviewGithub')}</button></div>
            </div>}
        </div>
      </dialog>}
      {completion && <div className="km-surface-glass km-toast-enter fixed bottom-6 right-6 z-[130] w-96 max-w-[calc(100vw-3rem)] rounded-2xl p-5">
        <div className="flex gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-400/15 text-teal-300">✓</div><div className="min-w-0 flex-1"><p className="font-semibold text-white">{t('help.feedbackCompleted')}</p><p className="mt-1 text-sm leading-5 text-violet-100/70">{completion.text}</p>{completion.version && <p className="mt-2 text-xs font-medium text-teal-300">{t('help.documentedVersion', { version: completion.version })}</p>}<div className="mt-3 flex items-center gap-3"><a href={completion.url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-violet-300 hover:text-violet-200">{t('help.viewResolution')}</a><button onClick={() => setCompletion(null)} className="km-btn-ghost px-2.5 py-1 text-xs">{t('help.dismiss')}</button></div></div></div>
      </div>}
    </>
  )
}
