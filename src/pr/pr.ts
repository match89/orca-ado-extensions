import type { EditorDocument } from 'orca/frame'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import type { ChangedFile, FileDiff, PrReview, ReviewKey } from '../shared/reviews'
import { createFilesView, orderedFiles, type DiffState } from './files-view'
import { keyAction } from './keys'
import { parsePrRef } from './ref'
import { createPrMemory, memoKey, type PrMemo, type Section } from './tab-memory'
import { foldersOf } from './tree'
import { bannerNode, el, header, overview, placeholder, sectionBar, type Tone } from './view'
import { isViewed, toggleViewed } from './viewed'

interface State {
  ref: ReviewKey
  review: PrReview | null
  loading: boolean
  failure: string | null
  section: Section
  banner: { text: string; tone: Tone } | null
  /** The section the tab showed last time, until it is read. */
  recalled: boolean
  filter: string
  /** The file open in Files; the remembered one may not be in the pull request any more. */
  file: string | null
  collapsed: Set<string>
  viewed: Record<string, string>
}

const READ_FAILED = "Couldn't read this pull request file."
const NOT_A_PR = "This file doesn't name an Azure DevOps pull request."
const EDITOR_ONLY = 'This view opens only as the Azure DevOps pull request editor.'
const LONG_WAIT = { timeoutMs: 60_000 }
const STALE_MS = 60_000
const BANNER_MS = 4_000
const SOON: Record<Exclude<Section, 'overview' | 'files'>, string> = {
  comments: 'Comments come to this tab soon. Until then, read and reply from the pull request in the Azure DevOps panel.',
  commits: 'Commits come to this tab soon.'
}

const root = document.getElementById('app') as HTMLElement
const chrome = el('div', 'chrome')
const body = el('main', 'body')
body.setAttribute('role', 'tabpanel')
const memory = createPrMemory(orca.storage, { now: Date.now })
/** Diffs by path and revision, so a refresh refetches only the files a push changed. */
const diffs = new Map<string, FileDiff>()
const diffFailures = new Map<string, string>()
const diffsLoading = new Set<string>()
const filesView = createFilesView({
  select: path => selectFile(path),
  filter: text => {
    if (!state) return
    state.filter = text
    paint()
  },
  toggleFolder: path => {
    if (!state) return
    if (!state.collapsed.delete(path)) state.collapsed.add(path)
    paint()
  },
  toggleViewed: path => toggleViewedOf(path),
  retry: path => {
    const file = state?.review?.files.find(item => item.path === path)
    if (!file) return
    diffFailures.delete(diffKey(file))
    paint()
  }
})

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
  chrome.replaceChildren(...parts)
  if (root.firstChild !== chrome || root.lastChild !== body) root.replaceChildren(chrome, body)
  body.classList.toggle('files-body', current.review !== null && current.section === 'files')
  const section = current.section
  if (current.review && section === 'files') {
    filesView.update(filesModel(current, current.review))
    if (body.firstChild !== filesView.node || body.childNodes.length !== 1) body.replaceChildren(filesView.node)
  } else if (current.review && section !== 'files') body.replaceChildren(sectionBody(current.review, section))
  else if (current.failure) body.replaceChildren(failureNode(current.failure))
  else body.replaceChildren(el('p', 'muted pad', 'Loading the pull request…'))
  if (focused && (document.activeElement === null || document.activeElement === document.body)) chrome.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus()
}

function sectionBody(review: PrReview, section: Exclude<Section, 'files'>): HTMLElement {
  if (section === 'overview') return overview(review, url => openUrl(url))
  return placeholder(SOON[section])
}

const diffKey = (file: ChangedFile): string => `${file.path}\u0000${file.revision ?? ''}`

function selectedFile(current: State, review: PrReview): ChangedFile | null {
  const files = orderedFiles(review.files, '')
  return files.find(file => file.path === current.file) ?? files[0] ?? null
}

function filesModel(current: State, review: PrReview) {
  const selected = selectedFile(current, review)
  if (selected) fetchDiff(current, selected)
  return {
    files: review.files,
    moreFiles: review.moreFiles,
    filter: current.filter,
    selected,
    collapsed: current.collapsed,
    viewed: current.viewed,
    diff: selected ? diffStateOf(selected) : null
  }
}

/** One state object per diff, so the view redraws a diff only when it changes. */
const diffStates = new Map<string, DiffState>()

function diffStateOf(file: ChangedFile): DiffState {
  const key = diffKey(file)
  const diff = diffs.get(key)
  const failure = diffFailures.get(key)
  const next: DiffState = diff ? { path: file.path, status: 'ready', diff } : failure !== undefined ? { path: file.path, status: 'failed', message: failure } : { path: file.path, status: 'loading' }
  const kept = diffStates.get(key)
  if (kept && kept.status === next.status && (kept.status !== 'ready' || (next.status === 'ready' && kept.diff === next.diff)) && (kept.status !== 'failed' || (next.status === 'failed' && kept.message === next.message))) return kept
  diffStates.set(key, next)
  return next
}

function fetchDiff(current: State, file: ChangedFile): void {
  const key = diffKey(file)
  if (diffs.has(key) || diffFailures.has(key) || diffsLoading.has(key)) return
  diffsLoading.add(key)
  orca.plugin.request('reviews.diff', { ...current.ref, path: file.path }, LONG_WAIT).then(
    diff => {
      if (state !== current) return
      diffsLoading.delete(key)
      diffs.set(key, diff)
      paint()
    },
    error => {
      if (state !== current) return
      diffsLoading.delete(key)
      diffFailures.set(key, messageOf(error))
      paint()
    }
  )
}

function rememberMemo(current: State): void {
  const memo: PrMemo = { section: current.section, file: current.file, viewed: current.viewed }
  memory.remember(memoKey(current.ref.org, current.ref.prId), memo)
}

function selectFile(path: string): void {
  const current = state
  if (!current || current.file === path) return
  current.file = path
  for (const folder of foldersOf(path)) current.collapsed.delete(folder)
  rememberMemo(current)
  paint()
}

function toggleViewedOf(path: string): void {
  const current = state
  const files = current?.review?.files
  const file = files?.find(item => item.path === path)
  if (!current || !files || !file || file.revision === undefined) return
  current.viewed = toggleViewed(current.viewed, file, files)
  rememberMemo(current)
  paint()
}

function stepFile(current: State, review: PrReview, direction: 1 | -1): void {
  const files = orderedFiles(review.files, current.filter)
  if (files.length === 0) return
  const at = files.findIndex(file => file.path === selectedFile(current, review)?.path)
  const next = at === -1 ? (direction === 1 ? 0 : files.length - 1) : at + direction
  if (next < 0 || next >= files.length) return
  selectFile(files[next].path)
  body.querySelector<HTMLElement>('.tree-row[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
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
  rememberMemo(current)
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
  const next: State = { ref, review: null, loading: false, failure: null, section: 'overview', banner: null, recalled: true, filter: '', file: null, collapsed: new Set(), viewed: {} }
  state = next
  diffs.clear()
  diffFailures.clear()
  diffsLoading.clear()
  diffStates.clear()
  void memory.recall(memoKey(ref.org, ref.prId)).then(memo => {
    if (state !== next || !memo) return
    if (next.recalled) next.section = memo.section
    next.recalled = false
    next.file ??= memo.file
    for (const folder of next.file ? foldersOf(next.file) : []) next.collapsed.delete(folder)
    next.viewed = { ...memo.viewed, ...next.viewed }
    paint()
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
  const typing = target?.closest?.('input, textarea, select, [contenteditable="true"]') != null
  const action = keyAction({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, typing })
  const current = state
  if (!action || !current) return
  if (action === 'refresh') {
    event.preventDefault()
    if (!current.loading) void load()
    return
  }
  const review = current.review
  if (!review || current.section !== 'files') return
  event.preventDefault()
  if (action === 'nextFile') stepFile(current, review, 1)
  else if (action === 'previousFile') stepFile(current, review, -1)
  else if (action === 'nextChange') filesView.jump(1)
  else if (action === 'previousChange') filesView.jump(-1)
  else {
    const file = selectedFile(current, review)
    if (file) toggleViewedOf(file.path)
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
