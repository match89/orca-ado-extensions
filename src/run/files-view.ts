import { testKey, type ActionButton, type ActionTarget, type TestRef } from '../shared/actions'
import { messageOf } from '../shared/messages'
import type { ArtifactSummary, FailedTest, ImageChunk, SavedFile, ScreenshotRef, TestsView } from '../shared/tests'
import { createActionsBar } from './actions-bar'
import type { TestsMemo } from './tab-memory'
import { button, el } from './render'

/** What the Tests and Artifacts views read; a run tab and a release tab each supply their own. */
export interface FilesSource {
  key: string
  /** The failed tests as an action target, with no tests named (all of them). */
  testTarget: ActionTarget
  tests(refresh: boolean): Promise<TestsView>
  screenshot(key: string, offset: number): Promise<ImageChunk>
  artifacts(): Promise<ArtifactSummary[]>
  /** Saves an artifact, or the logs when artifact is undefined. */
  download(artifact: string | undefined): Promise<SavedFile>
  logsLabel: string
  /** Shown when artifacts() lists nothing. */
  noArtifacts: string
  reveal(path: string): Promise<{ revealed: boolean; message?: string }>
  openUrl(url: string): void
}

export type Mode = 'logs' | 'tests' | 'artifacts' | 'changes'

const MODE_TEXT: Record<Mode, string> = { logs: 'Logs', changes: 'Changes', tests: 'Tests', artifacts: 'Artifacts' }

export function createModeSwitch(onChange: (mode: Mode) => void) {
  const node = el('div', 'modes')
  node.setAttribute('role', 'tablist')
  const buttons = (Object.keys(MODE_TEXT) as Mode[]).map(mode => {
    const item = button(MODE_TEXT[mode], () => onChange(mode), 'mode')
    item.setAttribute('role', 'tab')
    node.append(item)
    return { mode, item }
  })
  return {
    node,
    update(current: Mode, labels: Partial<Record<Mode, string>>) {
      for (const { mode, item } of buttons) {
        item.textContent = labels[mode] ?? MODE_TEXT[mode]
        item.setAttribute('aria-selected', String(mode === current))
      }
    }
  }
}

export function testsLabel(view: TestsView | null): string | undefined {
  if (!view) return undefined
  return view.failed.length > 0 ? `Tests · ${view.failed.length}${view.more ? '+' : ''} failed` : view.runs.length > 0 ? 'Tests · passed' : 'Tests'
}

// Images come from the worker in chunks and show as blob URLs; the frame can't load Azure DevOps URLs itself.
function createImageLoader() {
  let source: FilesSource | null = null
  let urls = new Map<string, Promise<string>>()
  return {
    reset(next: FilesSource) {
      if (source?.key === next.key) {
        source = next
        return
      }
      for (const url of urls.values()) void url.then(URL.revokeObjectURL, () => {})
      urls = new Map()
      source = next
    },
    forget() {
      for (const url of urls.values()) void url.then(URL.revokeObjectURL, () => {})
      urls = new Map()
    },
    url(key: string): Promise<string> {
      const known = urls.get(key)
      if (known) return known
      const from = source
      if (!from) return Promise.reject(new Error('No source.'))
      const loading = (async () => {
        const parts: Uint8Array[] = []
        let offset: number | null = 0
        let mime = 'image/png'
        while (offset !== null) {
          const chunk: ImageChunk = await from.screenshot(key, offset)
          mime = chunk.mime
          parts.push(Uint8Array.from(atob(chunk.data), c => c.charCodeAt(0)))
          offset = chunk.next
        }
        return URL.createObjectURL(new Blob(parts as BlobPart[], { type: mime }))
      })()
      urls.set(key, loading)
      loading.catch(() => urls.delete(key))
      return loading
    }
  }
}

export function createTestsView() {
  const node = el('div', 'files-view')
  const images = createImageLoader()
  const lightbox = createLightbox(images.url)
  let source: FilesSource | null = null
  let view: TestsView | null = null
  let error: string | null = null
  let loading = false
  let stale = false
  let loads = 0
  let onChange: () => void = () => {}
  const selected = new Set<string>()
  const expanded = new Set<string>()
  let scrollTo: number | null = null
  let onMemo: () => void = () => {}
  node.addEventListener('scroll', () => {
    if (view && !loading) onMemo()
  })
  const cards = new Map<string, { test: FailedTest; slot: HTMLElement }>()
  const actions = createActionsBar({
    narrow: target => (target.kind === 'test' ? { ...target, tests: selection() } : target),
    blocks: action => (selected.size > 0 && !(action.tests ?? []).some(ref => selected.has(testKey(ref))) ? 'None of the selected tests match this action.' : null),
    heading: () => (selected.size > 0 ? `Actions on ${selected.size} selected` : 'Actions on all failed tests'),
    painted: paintCardActions
  })

  function selection(): TestRef[] {
    return (view?.failed ?? []).filter(test => selected.has(testKey(test))).map(({ runId, resultId }) => ({ runId, resultId }))
  }

  function paintCardActions(): void {
    for (const [key, { test, slot }] of cards) {
      const applying = actions.actions.filter(action => action.blocked === null && (action.tests ?? []).some(ref => testKey(ref) === key))
      slot.replaceChildren()
      slot.hidden = applying.length === 0
      const target = source?.testTarget
      if (target?.kind !== 'test') continue
      for (const action of applying) slot.append(actions.buttonFor(action, { ...target, tests: [{ runId: test.runId, resultId: test.resultId }] }, action.title))
    }
  }

  async function load(refresh: boolean): Promise<void> {
    const from = source
    if (!from || loading) return
    loading = true
    error = null
    paint()
    try {
      const next = await from.tests(refresh)
      if (source !== from) return
      if (refresh) images.forget()
      view = next
      stale = false
      loads += 1
      const present = new Set(next.failed.map(testKey))
      for (const key of selected) if (!present.has(key)) selected.delete(key)
      for (const key of expanded) if (!present.has(key)) expanded.delete(key)
    } catch (failure) {
      if (source === from) error = messageOf(failure)
    } finally {
      loading = false
      if (source === from) {
        paint()
        onChange()
      }
    }
  }

  function paint(): void {
    const head = el('div', 'files-head')
    const summary = el('span', 'grow muted', loading ? 'Loading tests…' : view ? summaryText(view) + savedText(view) : '')
    head.append(summary, button('Refresh', () => void load(true), 'button secondary small'))
    const parts: HTMLElement[] = [head]
    cards.clear()
    if (error) parts.push(el('p', 'warning-text', error))
    if (view && source && view.failed.length > 0) {
      actions.sync(source.testTarget, String(loads))
      parts.push(actions.node)
    } else actions.sync(null, '')
    if (view) {
      for (const text of view.notes) parts.push(el('p', 'muted small', text))
      const shots = [...view.failed.flatMap(test => test.screenshots), ...view.otherScreenshots]
      for (const test of view.failed) parts.push(testCard(test, view, shots))
      if (view.otherScreenshots.length > 0) {
        const other = el('section', 'test-card')
        other.append(el('h3', 'test-title', 'Other screenshots'), el('p', 'muted small', 'Found in the logs and artifacts; no failed test name matched them.'), thumbs(view.otherScreenshots, shots))
        parts.push(other)
      }
    }
    node.replaceChildren(...parts)
    paintCardActions()
    if (view && !loading && scrollTo !== null) {
      node.scrollTop = scrollTo
      scrollTo = null
    }
  }

  function testCard(test: FailedTest, current: TestsView, all: ScreenshotRef[]): HTMLElement {
    const card = el('section', 'test-card')
    const run = current.runs.find(item => item.id === test.runId)
    const meta = el('p', 'muted small')
    const runName = run?.name ?? `Test run ${test.runId}`
    const where = run?.stage && !runName.includes(run.stage) ? `${run.stage} · ${runName}` : runName
    meta.append(`${where}${test.durationMs !== null ? ` · ${seconds(test.durationMs)}` : ''} · `)
    if (run) meta.append(button('Open in Azure DevOps', () => source?.openUrl(run.url), 'link small'))
    const key = testKey(test)
    const title = el('label', 'test-title')
    const pick = el('input')
    pick.type = 'checkbox'
    pick.checked = selected.has(key)
    pick.setAttribute('aria-label', `Select ${test.title}`)
    pick.addEventListener('change', () => {
      if (pick.checked) selected.add(key)
      else selected.delete(key)
      actions.repaint()
      onMemo()
    })
    title.append(pick, ` ✗ ${test.title}`)
    const slot = el('div', 'actions test-actions')
    cards.set(key, { test, slot })
    card.append(title, meta, slot)
    if (test.errorMessage) card.append(el('pre', 'test-error', test.errorMessage))
    if (test.stackTrace) {
      const stack = el('details', 'test-stack')
      stack.open = expanded.has(key)
      stack.addEventListener('toggle', () => {
        if (stack.open) expanded.add(key)
        else expanded.delete(key)
        onMemo()
      })
      stack.append(el('summary', 'muted small', 'Stack trace'), el('pre', 'test-error', test.stackTrace))
      card.append(stack)
    }
    if (test.screenshots.length > 0) card.append(thumbs(test.screenshots, all))
    else card.append(el('p', 'muted small', 'No screenshot found for this test.'))
    return card
  }

  function thumbs(shots: ScreenshotRef[], all: ScreenshotRef[]): HTMLElement {
    const row = el('div', 'thumbs')
    for (const shot of shots) {
      const item = el('button', 'thumb')
      item.type = 'button'
      item.title = shot.name
      const img = el('img')
      img.alt = shot.name
      item.append(img, el('span', 'thumb-name', shot.name))
      item.addEventListener('click', () => lightbox.show(all, all.indexOf(shot)))
      images.url(shot.key).then(
        url => (img.src = url),
        () => item.classList.add('broken')
      )
      row.append(item)
    }
    return row
  }

  return {
    node,
    lightbox: lightbox.node,
    get view() {
      return view
    },
    onChange(listener: () => void) {
      onChange = listener
    },
    /** Called when ticked tests, open stack traces or the scroll position change. */
    onMemo(listener: () => void) {
      onMemo = listener
    },
    memo(): TestsMemo {
      return { ticked: [...selected], expanded: [...expanded], scroll: Math.round(node.scrollTop) }
    },
    /** Ticks, opens and scrolls as remembered; call after `show`. */
    restore(memo: TestsMemo) {
      selected.clear()
      expanded.clear()
      for (const key of memo.ticked) selected.add(key)
      for (const key of memo.expanded) expanded.add(key)
      scrollTo = memo.scroll
      if (view && !loading) paint()
    },
    show(next: FilesSource) {
      if (source?.key !== next.key) {
        view = null
        error = null
        stale = false
        selected.clear()
        expanded.clear()
        scrollTo = null
      }
      source = next
      images.reset(next)
      if (!view || stale) void load(stale)
      else paint()
    },
    /** The run moved on; read the tests again next time they show. */
    invalidate() {
      stale = true
    }
  }
}

function summaryText(view: TestsView): string {
  if (view.runs.length === 0) return 'This run has no test results.'
  const runs = `${view.runs.length} test run${view.runs.length === 1 ? '' : 's'}`
  if (view.failed.length === 0) return `No failed tests in ${runs}.`
  return `${view.failed.length}${view.more ? '+' : ''} failed test${view.failed.length === 1 ? '' : 's'} in ${runs}.`
}

function savedText(view: TestsView): string {
  if (view.savedAt === undefined) return ''
  const at = new Date(view.savedAt)
  return ` Saved copy from ${at.toLocaleDateString()} ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}; Refresh reads it again.`
}

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function createLightbox(url: (key: string) => Promise<string>) {
  const node = el('dialog', 'lightbox')
  const img = el('img')
  const caption = el('p', 'lightbox-caption')
  const prev = button('‹ Previous', () => step(-1), 'button secondary small')
  const next = button('Next ›', () => step(1), 'button secondary small')
  const close = button('Close', () => node.close(), 'button secondary small')
  const bar = el('div', 'lightbox-bar')
  bar.append(prev, caption, next, close)
  node.append(bar, img)
  node.addEventListener('click', event => {
    if (event.target === node) node.close()
  })
  node.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') step(-1)
    if (event.key === 'ArrowRight') step(1)
  })
  let shots: ScreenshotRef[] = []
  let index = 0
  function paint(): void {
    const shot = shots[index]
    if (!shot) return
    caption.textContent = `${shot.name} (${index + 1} of ${shots.length})`
    prev.disabled = index === 0
    next.disabled = index === shots.length - 1
    img.removeAttribute('src')
    img.alt = shot.name
    void url(shot.key).then(src => {
      if (shots[index] === shot) img.src = src
    })
  }
  function step(by: number): void {
    index = Math.max(0, Math.min(shots.length - 1, index + by))
    paint()
  }
  return {
    node,
    show(list: ScreenshotRef[], at: number) {
      shots = list
      index = Math.max(0, at)
      paint()
      if (!node.open) node.showModal()
    }
  }
}

interface DownloadState {
  busy: boolean
  saved: SavedFile | null
  error: string | null
  revealNote: string | null
}

const KIND_TEXT: Record<ArtifactSummary['kind'], string> = {
  pipeline: 'pipeline artifact',
  container: 'build artifact',
  stageLogs: "this stage's logs as one zip",
  other: 'artifact'
}

export function createArtifactsView() {
  const node = el('div', 'files-view')
  let source: FilesSource | null = null
  let list: ArtifactSummary[] | null = null
  let error: string | null = null
  let loading = false
  let rows = new Map<string, DownloadState>()

  async function load(): Promise<void> {
    const from = source
    if (!from || loading) return
    loading = true
    error = null
    paint()
    try {
      const next = await from.artifacts()
      if (source === from) list = next
    } catch (failure) {
      if (source === from) error = messageOf(failure)
    } finally {
      loading = false
      if (source === from) paint()
    }
  }

  async function download(key: string, artifact: string | undefined): Promise<void> {
    const from = source
    if (!from || rows.get(key)?.busy) return
    rows.set(key, { busy: true, saved: null, error: null, revealNote: null })
    paint()
    try {
      rows.set(key, { busy: false, saved: await from.download(artifact), error: null, revealNote: null })
    } catch (failure) {
      rows.set(key, { busy: false, saved: null, error: messageOf(failure), revealNote: null })
    }
    if (source === from) paint()
  }

  async function reveal(key: string): Promise<void> {
    const row = rows.get(key)
    if (!source || !row?.saved) return
    const result = await source.reveal(row.saved.path).catch(failure => ({ revealed: false, message: messageOf(failure) }))
    row.revealNote = result.revealed ? null : (result.message ?? null)
    paint()
  }

  function row(key: string, name: string, meta: string, enabled: boolean, artifact: string | undefined): HTMLElement {
    const state = rows.get(key)
    const item = el('div', 'artifact')
    const line = el('div', 'artifact-line')
    line.append(el('span', 'artifact-name', name), el('span', 'muted small grow', meta))
    const action = button(state?.busy ? 'Downloading…' : 'Download', () => void download(key, artifact), 'button secondary small')
    action.disabled = !enabled || state?.busy === true
    line.append(action)
    item.append(line)
    if (state?.saved) {
      const saved = el('p', 'small saved')
      saved.append(`Saved to ${state.saved.path} (${sizeText(state.saved.size)}) `, button('Reveal', () => void reveal(key), 'link small'))
      item.append(saved)
    }
    if (state?.revealNote) item.append(el('p', 'muted small', state.revealNote))
    if (state?.error) item.append(el('p', 'warning-text small', state.error))
    return item
  }

  function paint(): void {
    const head = el('div', 'files-head')
    head.append(el('span', 'grow muted', loading ? 'Loading artifacts…' : 'Saved to the download folder in the plugin settings.'), button('Refresh', () => void load(), 'button secondary small'))
    const parts: HTMLElement[] = [head, row('', source?.logsLabel ?? 'Logs', 'every log as one zip', true, undefined)]
    if (error) parts.push(el('p', 'warning-text', error))
    if (list && list.length === 0) parts.push(el('p', 'muted', source?.noArtifacts ?? ''))
    for (const artifact of list ?? []) {
      const meta = [KIND_TEXT[artifact.kind], artifact.size !== null ? sizeText(artifact.size) : '']
        .filter(Boolean)
        .join(' · ')
      parts.push(row(`a:${artifact.id ?? artifact.name}`, artifact.name, meta, artifact.canDownload, artifact.id ?? artifact.name))
    }
    node.replaceChildren(...parts)
  }

  return {
    node,
    show(next: FilesSource) {
      if (source?.key !== next.key) {
        list = null
        error = null
        rows = new Map()
      }
      source = next
      if (!list) void load()
      else paint()
    }
  }
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
