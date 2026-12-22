import type { EditorDocument } from 'orca/frame'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import type { PrReview, ReviewKey } from '../shared/reviews'
import { parsePrRef } from './ref'
import { createPrMemory, memoKey, type Section } from './tab-memory'
import { bannerNode, el, header, overview, placeholder, sectionBar, type Tone } from './view'

interface State {
  ref: ReviewKey
  review: PrReview | null
  loading: boolean
  failure: string | null
  section: Section
  banner: { text: string; tone: Tone } | null
  /** The section the tab showed last time, until it is read. */
  recalled: boolean
}

const READ_FAILED = "Couldn't read this pull request file."
const NOT_A_PR = "This file doesn't name an Azure DevOps pull request."
const EDITOR_ONLY = 'This view opens only as the Azure DevOps pull request editor.'
const LONG_WAIT = { timeoutMs: 60_000 }
const STALE_MS = 60_000
const BANNER_MS = 4_000
const SOON: Record<Exclude<Section, 'overview'>, string> = {
  files: 'Files and their changes come to this tab soon. Until then, review them from the pull request in the Azure DevOps panel.',
  comments: 'Comments come to this tab soon. Until then, read and reply from the pull request in the Azure DevOps panel.',
  commits: 'Commits come to this tab soon.'
}

const root = document.getElementById('app') as HTMLElement
const memory = createPrMemory(orca.storage, { now: Date.now })

let state: State | null = null
let shownText: string | null = null
let loads = 0
let bannerTimer: ReturnType<typeof setTimeout> | null = null

function paint(): void {
  const current = state
  if (!current) return
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.key ?? null
  const head = header(
    { prId: current.ref.prId, review: current.review, loading: current.loading, openable: orca.shell !== undefined, now: Date.now(), locale: navigator.language },
    { refresh: () => (current.loading ? undefined : void load()), copyLink, copyBranch, openInAdo: () => openUrl(current.review?.pr.url) }
  )
  const parts: HTMLElement[] = [head]
  if (current.banner) parts.push(bannerNode(current.banner.text, current.banner.tone, dismissBanner))
  if (current.review?.message) parts.push(el('p', 'note muted', current.review.message))
  parts.push(sectionBar(current.section, current.review, choose))
  const body = el('main', 'body')
  body.setAttribute('role', 'tabpanel')
  if (current.review) body.append(sectionBody(current.review, current.section))
  else if (current.failure) body.append(failureNode(current.failure))
  else body.append(el('p', 'muted pad', 'Loading the pull request…'))
  parts.push(body)
  root.replaceChildren(...parts)
  if (focused) root.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus()
}

function sectionBody(review: PrReview, section: Section): HTMLElement {
  if (section === 'overview') return overview(review, url => openUrl(url))
  return placeholder(SOON[section])
}

function failureNode(message: string): HTMLElement {
  const node = el('div', 'pad failure')
  const retry = el('button', 'button small', 'Try again')
  retry.type = 'button'
  retry.addEventListener('click', () => void load())
  node.append(el('p', '', message), retry)
  return node
}

function choose(section: Section): void {
  const current = state
  if (!current || current.section === section) return
  current.section = section
  current.recalled = false
  memory.remember(memoKey(current.ref.org, current.ref.prId), { section })
  paint()
}

function tell(text: string, tone: Tone): void {
  const current = state
  if (!current) return
  current.banner = { text, tone }
  if (bannerTimer !== null) clearTimeout(bannerTimer)
  bannerTimer = tone === 'danger' ? null : setTimeout(dismissBanner, BANNER_MS)
  paint()
}

function dismissBanner(): void {
  if (bannerTimer !== null) clearTimeout(bannerTimer)
  bannerTimer = null
  if (!state?.banner) return
  state.banner = null
  paint()
}

async function copy(text: string | undefined, what: string): Promise<void> {
  if (!text) return
  try {
    await orca.plugin.request('prs.copy', { text })
    tell(`Copied ${what}.`, 'success')
  } catch (error) {
    tell(messageOf(error), 'danger')
  }
}

const copyLink = () => void copy(state?.review?.pr.url, 'the link')
const copyBranch = () => void copy(state?.review?.pr.source, 'the source branch')

function openUrl(url: string | undefined): void {
  const shell = orca.shell
  if (!shell || !url) return
  shell.openExternal(url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') tell(OPEN_LINK_UNAVAILABLE, 'danger')
    },
    error => tell(messageOf(error), 'danger')
  )
}

async function load(): Promise<void> {
  const current = state
  if (!current) return
  loads += 1
  const mine = loads
  current.loading = true
  paint()
  try {
    const review = await orca.plugin.request('reviews.open', current.ref, LONG_WAIT)
    if (mine !== loads || state !== current) return
    current.review = review
    current.failure = null
  } catch (error) {
    if (mine !== loads || state !== current) return
    current.failure = messageOf(error)
    if (current.review) tell(current.failure, 'danger')
  }
  current.loading = false
  paint()
}

function openRef(ref: ReviewKey): void {
  const next: State = { ref, review: null, loading: false, failure: null, section: 'overview', banner: null, recalled: true }
  state = next
  void memory.recall(memoKey(ref.org, ref.prId)).then(memo => {
    if (state !== next || !next.recalled) return
    next.recalled = false
    if (memo && memo.section !== next.section) {
      next.section = memo.section
      paint()
    }
  })
  void load()
}

function openText(text: string): void {
  if (text === shownText) return
  shownText = text
  const ref = parsePrRef(text)
  if (ref) return openRef(ref)
  state = null
  root.replaceChildren(el('p', 'muted pad', NOT_A_PR))
}

function textOf(doc: EditorDocument): string {
  return doc.content.kind === 'text' ? doc.content.text : ''
}

function applyTheme(colorScheme: 'light' | 'dark'): void {
  document.documentElement.style.colorScheme = colorScheme
}

function onKey(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (event.key === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    void load()
  }
}

async function start(): Promise<void> {
  applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  orca.on('theme', theme => applyTheme(theme.colorScheme))
  window.addEventListener('pagehide', () => void memory.flush())
  document.addEventListener('keydown', onKey)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void memory.flush()
    const current = state
    if (document.visibilityState === 'visible' && current?.review && !current.loading && Date.now() - current.review.loadedAt > STALE_MS) void load()
  })
  void memory.sweep()
  const doc = orca.document
  if (!doc) {
    root.replaceChildren(el('p', 'muted pad', EDITOR_ONLY))
    return
  }
  const first = await doc.get().catch(() => null)
  if (first) openText(textOf(first))
  else root.replaceChildren(el('p', 'muted pad', READ_FAILED))
  doc.onDidChange(next => openText(textOf(next)))
}

void start()
