import { icon } from '../board/icons'
import type { ChangeKind, ChangedFile, FileDiff } from '../shared/reviews'
import { changeStarts, nextChange, parseDiff, type DiffRow } from './diff-model'
import { KEY_HELP } from './keys'
import { buildTree, filesInOrder, matchingFiles, type TreeNode } from './tree'
import { button, el } from './view'
import { isViewed, viewedCount } from './viewed'

export type DiffState = { path: string } & ({ status: 'loading' } | { status: 'ready'; diff: FileDiff } | { status: 'failed'; message: string })

export interface FilesModel {
  files: readonly ChangedFile[]
  moreFiles: boolean
  filter: string
  selected: ChangedFile | null
  collapsed: ReadonlySet<string>
  viewed: Readonly<Record<string, string>>
  diff: DiffState | null
}

export interface FilesHandlers {
  select(path: string): void
  filter(text: string): void
  toggleFolder(path: string): void
  toggleViewed(path: string): void
  retry(path: string): void
}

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

export function diffTable(rows: readonly DiffRow[]): HTMLTableElement {
  const table = el('table', 'diff')
  const body = el('tbody')
  for (const row of rows) {
    const tr = el('tr', `row ${row.kind}`)
    if (row.kind === 'hunk') {
      const cell = el('td', 'hunk-text', row.text)
      cell.colSpan = 4
      tr.append(cell)
    } else {
      tr.append(el('td', 'num', row.old === null ? '' : String(row.old)), el('td', 'num', row.new === null ? '' : String(row.new)), el('td', 'sign', SIGN[row.kind]), el('td', 'code', row.text))
    }
    body.append(tr)
  }
  table.append(body)
  return table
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
  let rows: DiffRow[] = []
  let starts: number[] = []
  let current: number | null = null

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
      if (viewed) row.append(el('span', 'tick', '✓'))
      out.push(row)
    }
  }

  function paintTree(model: FilesModel): void {
    const focused = (document.activeElement as HTMLElement | null)?.closest?.('.tree') === tree ? (document.activeElement as HTMLElement).dataset.key : undefined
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
    const focusedViewed = (document.activeElement as HTMLElement | null)?.dataset?.key === 'viewed'
    head.replaceChildren(path, toggle)
    if (focusedViewed) toggle.focus()
  }

  function paintDiff(model: FilesModel): void {
    if (shownDiff === model.diff) return
    shownDiff = model.diff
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
    if (state.diff.text !== null) {
      rows = parseDiff(state.diff.text)
      starts = changeStarts(rows)
      parts.push(diffTable(rows))
    }
    diffBody.replaceChildren(...parts)
    diffBody.scrollTop = 0
  }

  return {
    node,
    update(model: FilesModel): void {
      if (filter.value !== model.filter) filter.value = model.filter
      paintTree(model)
      paintHead(model)
      paintDiff(model)
    },
    /** Moves to the next or previous change in the shown diff; false when there is none that way. */
    jump(direction: 1 | -1): boolean {
      const next = nextChange(starts, current, direction)
      if (next === null) return false
      const table = diffBody.querySelector('tbody')
      table?.children[current ?? -1]?.classList.remove('current')
      current = next
      const row = table?.children[next] as HTMLElement | undefined
      row?.classList.add('current')
      row?.scrollIntoView?.({ block: 'center' })
      return true
    }
  }
}

export type FilesView = ReturnType<typeof createFilesView>
