import { icon } from '../board/icons'
import type { ChangeKind, ChangedFile, DiffFocus, FileDiff, LineStat, PrStats, ReviewThread } from '../shared/reviews'
import { changeStarts, nextChange, parseDiff, partners, splitRows, wordDiff, type DiffRow, type Range } from './diff-model'
import { KEY_HELP } from './keys'
import { languageOf, START, tokenize, type Token } from './syntax'
import { commentSide, composer, keepingFocus, lineSlot, threadCard, threadCounts, threadsOf, type ThreadHandlers } from './threads-view'
import { buildTree, filesInOrder, matchingFiles, type TreeNode } from './tree'
import { button, el } from './view'
import { isViewed, viewedCount } from './viewed'

export type DiffState = { path: string } & ({ status: 'loading' } | { status: 'ready'; diff: FileDiff } | { status: 'failed'; message: string })

export type DiffMode = 'unified' | 'split'

export type Reveal = { path: string; threadId: number } | { path: string; line: number }

export interface FilesModel {
  files: readonly ChangedFile[]
  moreFiles: boolean
  filter: string
  selected: ChangedFile | null
  collapsed: ReadonlySet<string>
  viewed: Readonly<Record<string, string>>
  diff: DiffState | null
  mode: DiffMode
  /** Unchanged lines shown around each change in the selected file. */
  context: number
  /** Line counts, once read; null while they load or when they can't be read. */
  stats: PrStats | null
  threads: readonly ReviewThread[]
  /** The open box for a new comment on the selected file; line null for the whole file. */
  composer: { path: string; line: number | null } | null
  /** A thread, or a new-side line, to scroll to once its file shows. */
  reveal: Reveal | null
  /** Changes whenever threads, drafts or writes change, so the diff redraws its comments. */
  commentsVersion: number
}

export interface FilesHandlers {
  select(path: string): void
  filter(text: string): void
  toggleFolder(path: string): void
  toggleViewed(path: string): void
  retry(path: string): void
  setMode(mode: DiffMode): void
  /** Asks for the selected file's diff again with more unchanged lines, keeping `focus` in view. */
  expand(path: string, context: number, focus: DiffFocus | null): void
  threads: ThreadHandlers
  openComposer(path: string, line: number | null): void
  closeComposer(): void
  /** The asked-for thread is in view. */
  revealed(): void
}

/** What a diff table puts under its lines: comments, and the gutter that starts a new one. */
export interface Inline {
  /** The side whose line numbers start a comment, or null for none. */
  gutter: 'old' | 'new' | null
  comment(line: number): void
  /** Content for under a row with these line numbers, or null. */
  under(old: number | null, fresh: number | null): HTMLElement | null
}

export const DEFAULT_CONTEXT = 3
export const MORE_CONTEXT = 25
/** More than any file the worker diffs; it keeps the number within the file. */
export const WHOLE_FILE = 50_000

const KIND_LETTER: Record<ChangeKind, string> = { added: 'A', edited: 'M', deleted: 'D', renamed: 'R' }
const KIND_LABEL: Record<ChangeKind, string> = { added: 'Added', edited: 'Edited', deleted: 'Deleted', renamed: 'Renamed' }
const SIGN: Record<DiffRow['kind'], string> = { add: '+', del: '−', context: '', hunk: '' }
const INDENT_PX = 14

function kindBadge(kind: ChangeKind): HTMLElement {
  const badge = el('span', `kind ${kind}`, KIND_LETTER[kind])
  badge.title = KIND_LABEL[kind]
  return badge
}

/** The order j and k follow: the files the filter matches, as the tree shows them. */
export function orderedFiles(files: readonly ChangedFile[], filter: string): ChangedFile[] {
  return filesInOrder(buildTree(matchingFiles(files, filter)))
}

/** `+12 −3`, or `≥ +12 −3` when some files in it aren't counted. */
export function statText(stat: { added: number; removed: number }, partial = false): string {
  return `${partial ? '≥ ' : ''}+${stat.added.toLocaleString('en-US')} −${stat.removed.toLocaleString('en-US')}`
}

/** The summed counts of a folder's files; `partial` when any is unknown or wasn't counted. */
export function folderStat(node: TreeNode, counts: Readonly<Record<string, LineStat>>): { added: number; removed: number; partial: boolean } {
  const sum = { added: 0, removed: 0, partial: false }
  const walk = (item: TreeNode) => {
    if (item.kind === 'folder') return item.children.forEach(walk)
    const stat = counts[item.file.path]
    if (!stat) sum.partial = true
    else {
      sum.added += stat.added
      sum.removed += stat.removed
    }
  }
  walk(node)
  return sum
}

function statNode(stats: PrStats | null, file: ChangedFile): HTMLElement | null {
  if (!stats) return null
  if (!(file.path in stats.counts)) return null
  const stat = stats.counts[file.path]
  if (!stat) {
    const unknown = el('span', 'stat muted', '?')
    unknown.title = "Line counts aren't known for this file."
    return unknown
  }
  return countsNode(stat, false)
}

function countsNode(stat: { added: number; removed: number }, partial: boolean): HTMLElement {
  const node = el('span', 'stat')
  if (partial) node.append(el('span', 'muted', '≥ '))
  node.append(el('span', 'plus', `+${stat.added.toLocaleString('en-US')}`), el('span', 'minus', ` −${stat.removed.toLocaleString('en-US')}`))
  node.title = `${statText(stat, partial)} lines${partial ? '; some files are not counted' : ''}`
  return node
}

/** Text split into coloured tokens, with changed words marked; plain unmarked text stays a text node. */
export function codeNodes(text: string, tokens: readonly Token[], marks: readonly Range[] | null): (HTMLElement | Text)[] {
  const out: (HTMLElement | Text)[] = []
  const cuts = new Set<number>()
  for (const [start, end] of marks ?? []) cuts.add(start).add(end)
  const marked = (at: number) => (marks ?? []).some(([start, end]) => at >= start && at < end)
  let offset = 0
  const pieces = tokens.length > 0 ? tokens : [{ kind: 'plain' as const, text }]
  for (const token of pieces) {
    const end = offset + token.text.length
    let from = offset
    for (let at = offset + 1; at <= end; at += 1) {
      if (at !== end && !cuts.has(at)) continue
      const piece = text.slice(from, at)
      const word = marked(from)
      if (token.kind === 'plain' && !word) out.push(document.createTextNode(piece))
      else out.push(el('span', [token.kind === 'plain' ? '' : `tok-${token.kind}`, word ? 'word' : ''].filter(Boolean).join(' '), piece))
      from = at
    }
    offset = end
  }
  return out
}

interface Painted {
  tokens: Token[][]
  marks: (readonly Range[] | null)[]
}

/** Colours each row, carrying open comments down each side, and marks changed words in paired rows. */
export function paintRows(rows: readonly DiffRow[], path: string): Painted {
  const language = languageOf(path)
  const tokens: Token[][] = []
  const marks: (readonly Range[] | null)[] = rows.map(() => null)
  let oldState = START
  let newState = START
  rows.forEach((row, index) => {
    if (row.kind === 'hunk') {
      oldState = START
      newState = START
      tokens.push([])
      return
    }
    if (row.kind === 'del') {
      const read = tokenize(row.text, language, oldState)
      oldState = read.state
      tokens.push(read.tokens)
      return
    }
    const read = tokenize(row.text, language, newState)
    newState = read.state
    tokens.push(read.tokens)
    if (row.kind === 'context') oldState = tokenize(row.text, language, oldState).state
  })
  for (const [index, partner] of partners(rows)) {
    if (rows[index].kind !== 'del') continue
    const words = wordDiff(rows[index].text, rows[partner].text)
    if (!words) continue
    marks[index] = words.old
    marks[partner] = words.new
  }
  return { tokens, marks }
}

function codeCell(className: string, row: DiffRow, index: number, painted: Painted): HTMLTableCellElement {
  const cell = el('td', className)
  cell.append(...codeNodes(row.text, painted.tokens[index], painted.marks[index]))
  return cell
}

export interface HunkControls {
  /** False once the whole file shows. */
  expandable: boolean
  more(focus: DiffFocus | null): void
  whole(focus: DiffFocus | null): void
  reset: (() => void) | null
}

/** True when every line of both sides is already on screen, so there is nothing to expand. */
export function showsWholeFile(rows: readonly DiffRow[], lines: FileDiff['lines']): boolean {
  if (typeof lines.old !== 'number' && lines.old !== null) return false
  if (typeof lines.new !== 'number' && lines.new !== null) return false
  const old = rows.filter(row => row.old !== null).length
  const fresh = rows.filter(row => row.new !== null).length
  return old === (lines.old ?? 0) && fresh === (lines.new ?? 0)
}

/** The line just under a hunk header, which stays in view when the hunk is expanded. */
export function focusOf(rows: readonly DiffRow[], hunk: number): DiffFocus | null {
  const first = rows[hunk + 1]
  if (!first || first.kind === 'hunk') return null
  return first.new !== null ? { side: 'new', line: first.new } : first.old !== null ? { side: 'old', line: first.old } : null
}

function hunkCell(text: string, span: number, focus: DiffFocus | null, controls: HunkControls | null): HTMLTableCellElement {
  const cell = el('td', 'hunk-cell')
  cell.colSpan = span
  cell.append(el('span', 'hunk-text', text))
  if (controls) {
    const buttons: HTMLElement[] = []
    if (controls.expandable) {
      const more = button('Show more context', () => controls.more(focus), 'link-button')
      more.title = `Show ${MORE_CONTEXT} more unchanged lines around each change`
      buttons.push(more, button('Whole file', () => controls.whole(focus), 'link-button'))
    }
    if (controls.reset) buttons.push(button('Less context', controls.reset, 'link-button'))
    if (buttons.length > 0) {
      const tools = el('span', 'hunk-tools')
      tools.append(...buttons)
      cell.append(tools)
    }
  }
  return cell
}

function numCell(className: string, line: number | null, side: 'old' | 'new', inline: Inline | null): HTMLTableCellElement {
  const cell = el('td', className, line === null ? '' : String(line))
  if (line !== null && inline?.gutter === side) {
    cell.classList.add('commentable')
    cell.title = `Comment on line ${line}`
    cell.addEventListener('click', () => inline.comment(line))
  }
  return cell
}

function appendUnder(body: HTMLElement, inline: Inline | null, old: number | null, fresh: number | null): void {
  const content = inline?.under(old, fresh)
  if (!content) return
  const tr = el('tr', 'row inline')
  const cell = el('td', 'inline-cell')
  cell.colSpan = 4
  cell.append(content)
  tr.append(cell)
  body.append(tr)
}

/** Tags a row with its line numbers, so an expanded diff can find the line it was asked to keep in view. */
function markLines(tr: HTMLElement, left: DiffRow | null, right: DiffRow | null): void {
  if (left?.old != null) tr.dataset.old = String(left.old)
  if (right?.new != null) tr.dataset.new = String(right.new)
}

export function diffTable(rows: readonly DiffRow[], path = '', controls: HunkControls | null = null, inline: Inline | null = null): HTMLTableElement {
  const painted = paintRows(rows, path)
  const table = el('table', 'diff unified')
  const body = el('tbody')
  rows.forEach((row, index) => {
    const tr = el('tr', `row ${row.kind}`)
    tr.dataset.at = String(index)
    markLines(tr, row, row)
    if (row.kind === 'hunk') tr.append(hunkCell(row.text, 4, focusOf(rows, index), controls))
    else tr.append(numCell('num', row.old, 'old', inline), numCell('num', row.new, 'new', inline), el('td', 'sign', SIGN[row.kind]), codeCell('code', row, index, painted))
    body.append(tr)
    if (row.kind !== 'hunk') appendUnder(body, inline, row.kind === 'add' ? null : row.old, row.kind === 'del' ? null : row.new)
  })
  table.append(body)
  return table
}

/** Side by side: removed lines on the left, added on the right; `starts` are the rows each change begins on. */
export function splitTable(rows: readonly DiffRow[], path = '', controls: HunkControls | null = null, inline: Inline | null = null): { table: HTMLTableElement; starts: number[] } {
  const painted = paintRows(rows, path)
  const table = el('table', 'diff split')
  const body = el('tbody')
  const starts: number[] = []
  const indexOf = new Map(rows.map((row, index) => [row, index]))
  let changing = false
  const side = (tr: HTMLElement, row: DiffRow | null, which: 'old' | 'new') => {
    if (row === null) {
      tr.append(el('td', 'num empty'), el('td', 'code empty'))
      return
    }
    const index = indexOf.get(row) ?? 0
    const kind = row.kind === 'context' ? 'context' : row.kind
    tr.append(numCell(`num ${kind}`, row[which], which, inline), codeCell(`code ${kind}`, row, index, painted))
  }
  splitRows(rows).forEach((split, index) => {
    const tr = el('tr', `row ${split.kind === 'hunk' ? 'hunk' : 'pair'}`)
    tr.dataset.at = String(index)
    if (split.kind === 'hunk') {
      tr.append(hunkCell(split.text, 4, focusOf(rows, split.at), controls))
      changing = false
    } else {
      const changed = split.left !== split.right
      markLines(tr, split.left, split.right)
      if (changed && !changing) starts.push(index)
      changing = changed
      side(tr, split.left, 'old')
      side(tr, split.right, 'new')
    }
    body.append(tr)
    if (split.kind !== 'hunk') {
      const old = split.left && split.left.kind !== 'add' ? split.left.old : null
      const fresh = split.right && split.right.kind !== 'del' ? split.right.new : null
      appendUnder(body, inline, old, fresh)
    }
  })
  table.append(body)
  return { table, starts }
}

export function createFilesView(handlers: FilesHandlers) {
  const node = el('div', 'files')
  const side = el('aside', 'tree-pane')
  const filter = el('input', 'filter')
  filter.type = 'search'
  filter.placeholder = 'Filter files'
  filter.setAttribute('aria-label', 'Filter files')
  filter.addEventListener('input', () => handlers.filter(filter.value))
  const counts = el('div', 'tree-counts muted small')
  const tree = el('div', 'tree')
  tree.setAttribute('role', 'tree')
  tree.setAttribute('aria-label', 'Changed files')
  const help = el('p', 'key-help muted small', KEY_HELP)
  side.append(filter, counts, tree, help)
  const pane = el('section', 'diff-pane')
  const head = el('div', 'file-head')
  const diffBody = el('div', 'diff-body')
  pane.append(head, diffBody)
  node.append(side, pane)

  let shownDiff: DiffState | null | undefined
  let shownMode: DiffMode | undefined
  let readyPath: string | null = null
  let shownComments = -1
  let keep: { path: string; focus: DiffFocus | null } | null = null
  let rows: DiffRow[] = []
  let starts: number[] = []
  let current: number | null = null

  let threads = new Map<string, { total: number; open: number }>()
  let countedThreads: readonly ReviewThread[] | null = null

  function treeRows(nodes: readonly TreeNode[], depth: number, model: FilesModel, out: HTMLElement[]): void {
    for (const item of nodes) {
      if (item.kind === 'folder') {
        const open = !model.collapsed.has(item.path)
        const row = button('', () => handlers.toggleFolder(item.path), 'tree-row folder')
        row.dataset.key = `folder:${item.path}`
        row.setAttribute('role', 'treeitem')
        row.setAttribute('aria-expanded', String(open))
        row.style.paddingLeft = `${8 + depth * INDENT_PX}px`
        const chevron = icon('chevron')
        chevron.setAttribute('class', open ? 'chev' : 'chev shut')
        row.append(chevron, el('span', 'name', item.name))
        if (model.stats) {
          const sum = folderStat(item, model.stats.counts)
          row.append(countsNode(sum, sum.partial))
        }
        out.push(row)
        if (open) treeRows(item.children, depth + 1, model, out)
        continue
      }
      const { file } = item
      const row = button('', () => handlers.select(file.path), 'tree-row file')
      row.dataset.key = `file:${file.path}`
      row.title = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path
      row.setAttribute('role', 'treeitem')
      row.setAttribute('aria-selected', String(model.selected?.path === file.path))
      row.style.paddingLeft = `${8 + depth * INDENT_PX + 14}px`
      const viewed = isViewed(model.viewed, file)
      if (viewed) row.classList.add('viewed')
      row.append(kindBadge(file.kind), el('span', 'name', item.name))
      const stat = statNode(model.stats, file)
      if (stat) row.append(stat)
      const talk = (threads.get(file.path)?.total ?? 0) + (file.originalPath && file.originalPath !== file.path ? (threads.get(file.originalPath)?.total ?? 0) : 0)
      if (talk > 0) {
        const open = (threads.get(file.path)?.open ?? 0) + (file.originalPath && file.originalPath !== file.path ? (threads.get(file.originalPath)?.open ?? 0) : 0)
        const marker = el('span', `talk${open > 0 ? ' open' : ''}`, `💬${talk}`)
        marker.title = `${talk} comment thread${talk === 1 ? '' : 's'}${open > 0 ? `, ${open} unresolved` : ''}`
        row.append(marker)
      }
      if (viewed) row.append(el('span', 'tick', '✓'))
      out.push(row)
    }
  }

  function paintTree(model: FilesModel): void {
    const focused = (document.activeElement as HTMLElement | null)?.closest?.('.tree') === tree ? (document.activeElement as HTMLElement).dataset.key : undefined
    if (countedThreads !== model.threads) {
      countedThreads = model.threads
      threads = threadCounts(model.threads)
    }
    const matching = matchingFiles(model.files, model.filter)
    const out: HTMLElement[] = []
    treeRows(buildTree(matching), 0, model, out)
    if (out.length === 0) out.push(el('p', 'muted small pad-s', model.files.length === 0 ? 'No files changed.' : 'No files match.'))
    tree.replaceChildren(...out)
    if (focused) (out.find(child => child.dataset.key === focused) ?? null)?.focus()
    const viewed = viewedCount(model.viewed, model.files)
    const total = `${model.files.length}${model.moreFiles ? '+' : ''}`
    counts.textContent = model.filter.trim() === '' ? `${viewed} of ${total} viewed` : `${matching.length} of ${total} files match · ${viewed} viewed`
  }

  function paintHead(model: FilesModel): void {
    const file = model.selected
    if (!file) {
      head.replaceChildren()
      head.hidden = true
      return
    }
    head.hidden = false
    const path = el('div', 'file-path')
    path.append(kindBadge(file.kind))
    if (file.originalPath && file.originalPath !== file.path) path.append(el('span', 'muted', file.originalPath), el('span', 'muted', '→'))
    path.append(el('span', 'path-text', file.path))
    const viewed = isViewed(model.viewed, file)
    const toggle = button(viewed ? '✓ Viewed' : 'Mark viewed', () => handlers.toggleViewed(file.path), 'toggle')
    toggle.dataset.key = 'viewed'
    toggle.setAttribute('aria-pressed', String(viewed))
    toggle.title = 'Mark this file as viewed (v)'
    if (file.revision === undefined) toggle.disabled = true
    const focusedKey = (document.activeElement as HTMLElement | null)?.dataset?.key
    const modes = el('div', 'modes')
    modes.setAttribute('role', 'group')
    modes.setAttribute('aria-label', 'Diff layout')
    for (const mode of ['unified', 'split'] as const) {
      const choice = button(mode === 'unified' ? 'Unified' : 'Split', () => handlers.setMode(mode), 'mode')
      choice.dataset.key = `mode:${mode}`
      choice.setAttribute('aria-pressed', String(model.mode === mode))
      modes.append(choice)
    }
    const parts: HTMLElement[] = [path]
    const stat = statNode(model.stats, file)
    if (stat) parts.push(stat)
    const talk = button('Comment', () => handlers.openComposer(file.path, null), 'button secondary small')
    talk.dataset.key = 'comment-file'
    talk.title = 'Comment on the whole file; to comment on a line, click its number'
    parts.push(modes, talk, toggle)
    head.replaceChildren(...parts)
    if (focusedKey) parts.flatMap(part => [part, ...part.querySelectorAll<HTMLElement>('[data-key]')]).find(part => part.dataset.key === focusedKey)?.focus()
  }

  function controlsOf(model: FilesModel, diff: FileDiff): HunkControls | null {
    const file = model.selected
    if (!file) return null
    return {
      expandable: !showsWholeFile(rows, diff.lines),
      more: focus => {
        keep = { path: file.path, focus }
        handlers.expand(file.path, model.context + MORE_CONTEXT, focus)
      },
      whole: focus => {
        keep = { path: file.path, focus }
        handlers.expand(file.path, WHOLE_FILE, focus)
      },
      reset: model.context > DEFAULT_CONTEXT ? () => handlers.expand(file.path, DEFAULT_CONTEXT, null) : null
    }
  }

  /** Threads under their lines; those on the whole file, or on lines not shown, go above the diff. */
  function inlineOf(model: FilesModel, shown: readonly DiffRow[], hasLines: boolean): { inline: Inline | null; top: HTMLElement | null } {
    const file = model.selected
    if (!file) return { inline: null, top: null }
    const side = commentSide(file)
    const oldLines = new Set(shown.flatMap(row => (row.kind !== 'add' && row.old !== null ? [row.old] : [])))
    const newLines = new Set(shown.flatMap(row => (row.kind !== 'del' && row.new !== null ? [row.new] : [])))
    const at = new Map<string, ReviewThread[]>()
    const above: ReviewThread[] = []
    for (const thread of threadsOf(model.threads, file)) {
      const anchor = thread.anchor
      const line = anchor?.line ?? null
      if (!anchor || line === null || !(anchor.side === 'old' ? oldLines : newLines).has(line)) {
        above.push(thread)
        continue
      }
      const key = `${anchor.side}:${line}`
      at.set(key, [...(at.get(key) ?? []), thread])
    }
    const box = model.composer?.path === file.path ? model.composer : null
    const lineBox = box && box.line !== null && (side === 'old' ? oldLines : newLines).has(box.line) ? box.line : null
    const close = () => handlers.closeComposer()
    const newBox = (line: number | null) =>
      composer(lineSlot(file.path, line), line === null ? `Comment on ${file.path}…` : `Comment on line ${line}…`, line === null ? { path: file.path } : { path: file.path, line }, handlers.threads, close)
    const top = el('div', 'file-threads')
    if (above.length > 0) {
      top.append(el('h3', 'group-title', 'Comments on the file or on lines not shown'))
      top.append(...above.map(thread => threadCard(thread, handlers.threads)))
    }
    if (box && (box.line === null || lineBox === null)) top.append(newBox(box.line === null ? null : box.line))
    const inline: Inline | null = hasLines
      ? {
          gutter: side,
          comment: line => handlers.openComposer(file.path, line),
          under: (old, fresh) => {
            const here = [...(fresh !== null ? (at.get(`new:${fresh}`) ?? []) : []), ...(old !== null ? (at.get(`old:${old}`) ?? []) : [])]
            const mine = lineBox !== null && (side === 'old' ? old : fresh) === lineBox
            if (here.length === 0 && !mine) return null
            const node = el('div', 'line-threads')
            node.append(...here.map(thread => threadCard(thread, handlers.threads)))
            if (mine) node.append(newBox(lineBox))
            return node
          }
        }
      : null
    return { inline, top: top.children.length > 0 ? top : null }
  }

  function revealThread(model: FilesModel): void {
    const reveal = model.reveal
    if (!reveal || readyPath !== reveal.path) return
    if ('line' in reveal) {
      if (model.diff?.status !== 'ready' || model.diff.path !== reveal.path) return
      const row = diffBody.querySelector<HTMLElement>(`tr[data-new="${reveal.line}"]`)
      row?.scrollIntoView?.({ block: 'center' })
      row?.classList.add('flash-row')
      handlers.revealed()
      return
    }
    const card = diffBody.querySelector<HTMLElement>(`[data-thread="${reveal.threadId}"]`)
    card?.scrollIntoView?.({ block: 'center' })
    card?.classList.add('flash')
    handlers.revealed()
  }

  function paintDiff(model: FilesModel): void {
    if (shownDiff === model.diff && shownMode === model.mode && shownComments === model.commentsVersion) return
    shownComments = model.commentsVersion
    const sameFile = readyPath !== null && readyPath === model.diff?.path
    const scroll = diffBody.scrollTop
    shownDiff = model.diff
    shownMode = model.mode
    // While a wider diff of the same file loads, the old one stays put rather than jumping to the top.
    if (sameFile && model.diff?.status === 'loading' && model.selected?.path === model.diff.path) {
      diffBody.setAttribute('aria-busy', 'true')
      return
    }
    diffBody.removeAttribute('aria-busy')
    readyPath = null
    rows = []
    starts = []
    current = null
    const state = model.diff
    if (!model.selected) {
      diffBody.replaceChildren(el('p', 'muted pad', model.files.length === 0 ? 'This pull request changes no files.' : 'Pick a file to see its changes, or press j.'))
      return
    }
    if (!state || state.status === 'loading') {
      diffBody.replaceChildren(el('p', 'muted pad', 'Loading the diff…'))
      return
    }
    if (state.status === 'failed') {
      const failure = el('div', 'pad failure')
      failure.append(el('p', '', state.message), button('Try again', () => handlers.retry(state.path), 'button small'))
      diffBody.replaceChildren(failure)
      return
    }
    const parts: HTMLElement[] = []
    if (state.diff.message) parts.push(el('p', 'diff-note muted', state.diff.message))
    if (state.diff.text !== null) rows = parseDiff(state.diff.text)
    const inline = inlineOf(model, rows, state.diff.text !== null)
    if (inline.top) parts.push(inline.top)
    if (state.diff.text !== null) {
      const controls = controlsOf(model, state.diff)
      if (model.mode === 'split') {
        const split = splitTable(rows, state.path, controls, inline.inline)
        starts = split.starts
        parts.push(split.table)
      } else {
        starts = changeStarts(rows)
        parts.push(diffTable(rows, state.path, controls, inline.inline))
      }
    }
    keepingFocus(diffBody, () => diffBody.replaceChildren(...parts))
    readyPath = state.path
    diffBody.scrollTop = sameFile ? scroll : 0
    const kept = keep?.path === state.path ? keep.focus : null
    keep = null
    if (kept) diffBody.querySelector<HTMLElement>(`tr[data-${kept.side}="${kept.line}"]`)?.scrollIntoView?.({ block: 'center' })
  }

  return {
    node,
    update(model: FilesModel): void {
      if (filter.value !== model.filter) filter.value = model.filter
      paintTree(model)
      paintHead(model)
      paintDiff(model)
      revealThread(model)
    },
    /** Moves to the next or previous change in the shown diff; false when there is none that way. */
    jump(direction: 1 | -1): boolean {
      const next = nextChange(starts, current, direction)
      if (next === null) return false
      const table = diffBody.querySelector('tbody')
      if (current !== null) table?.querySelector(`tr[data-at="${current}"]`)?.classList.remove('current')
      current = next
      const row = table?.querySelector<HTMLElement>(`tr[data-at="${next}"]`) ?? undefined
      row?.classList.add('current')
      row?.scrollIntoView?.({ block: 'center' })
      return true
    }
  }
}

export type FilesView = ReturnType<typeof createFilesView>
