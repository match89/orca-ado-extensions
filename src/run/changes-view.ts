import type { ChangeCommit, ChangesView, ChangeWorkItem } from '../shared/changes'
import { messageOf } from '../shared/messages'
import type { SprintItemDetail } from '../shared/sprints'
import { renderRich } from '../board/rich-text'
import { button, el } from './render'

/** What the Changes view reads; a run tab and a release tab each supply their own. */
export interface ChangesSource {
  key: string
  changes(): Promise<ChangesView>
  item(id: number): Promise<SprintItemDetail>
  openUrl(url: string): void
}

export function changesLabel(view: ChangesView | null): string | undefined {
  if (!view) return undefined
  return view.commits.length > 0 ? `Changes · ${view.commits.length}${view.moreCommits ? '+' : ''}` : undefined
}

function dateText(at: number | null): string {
  return at === null ? '' : new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function createChangesView() {
  const node = el('div', 'files-view changes')
  const popup = createItemPopup()
  let source: ChangesSource | null = null
  let view: ChangesView | null = null
  let error: string | null = null
  let loading = false
  let changed: () => void = () => {}

  async function load(): Promise<void> {
    const from = source
    if (!from || loading) return
    loading = true
    error = null
    paint()
    try {
      const next = await from.changes()
      if (source === from) view = next
    } catch (failure) {
      if (source === from) error = messageOf(failure)
    } finally {
      loading = false
      if (source === from) {
        paint()
        changed()
      }
    }
  }

  function workItemRow(item: ChangeWorkItem): HTMLElement {
    const row = button('', () => source && popup.show(source, item), 'change-row change-item')
    row.title = 'Show details'
    const kind = el('span', 'change-kind', `${item.type || 'Work item'} ${item.id}`)
    row.append(kind, el('span', 'change-text', item.title || `Work item ${item.id}`))
    const meta = [item.state, item.assignedTo ?? ''].filter(Boolean).join(' · ')
    if (meta) row.append(el('span', 'muted small change-meta', meta))
    return row
  }

  function commitRow(commit: ChangeCommit): HTMLElement {
    const row = el('div', 'change-row')
    const sha = commit.id.slice(0, 8)
    const id = commit.url ? button(sha, () => commit.url && source?.openUrl(commit.url), 'link change-sha') : el('span', 'change-sha', sha)
    if (commit.url) id.title = 'Open the commit in Azure DevOps'
    row.append(id, el('span', 'change-text', commit.message || '(no message)'))
    const meta = [commit.author, dateText(commit.at)].filter(Boolean).join(' · ')
    if (meta) row.append(el('span', 'muted small change-meta', meta))
    return row
  }

  function section(title: string, rows: HTMLElement[], more: boolean, empty: string): HTMLElement[] {
    const parts: HTMLElement[] = [el('h3', 'changes-title', title)]
    if (rows.length === 0) parts.push(el('p', 'muted small', empty))
    else {
      const list = el('div', 'change-list')
      list.append(...rows)
      parts.push(list)
    }
    if (more) parts.push(el('p', 'muted small', 'Showing the first 50.'))
    return parts
  }

  function paint(): void {
    const parts: HTMLElement[] = []
    if (loading && !view) parts.push(el('p', 'muted', 'Loading changes…'))
    if (error) {
      const head = el('div', 'files-head')
      head.append(el('span', 'grow warning-text', error), button('Try again', () => void load(), 'button secondary small'))
      parts.push(head)
    }
    if (view) {
      if (view.note) parts.push(el('p', 'muted small', view.note))
      parts.push(
        ...section(`Work items · ${view.workItems.length}${view.moreWorkItems ? '+' : ''}`, view.workItems.map(workItemRow), view.moreWorkItems, 'No work items are linked to these changes.'),
        ...section(`Commits · ${view.commits.length}${view.moreCommits ? '+' : ''}`, view.commits.map(commitRow), view.moreCommits, 'No commits.')
      )
    }
    node.replaceChildren(...parts)
  }

  return {
    node,
    popup: popup.node,
    get view() {
      return view
    },
    onChange(listener: () => void) {
      changed = listener
    },
    show(next: ChangesSource) {
      if (source?.key !== next.key) {
        view = null
        error = null
        popup.close()
      }
      source = next
      if (!view) void load()
      else paint()
    }
  }
}

/** A work item's details over the tab: its fields and texts, and a way to open it in Azure DevOps. */
function createItemPopup() {
  const node = el('dialog', 'item-popup')
  const heading = el('span', 'grow item-popup-kind')
  const open = button('Open in Azure DevOps', () => shown && source?.openUrl(shown.url), 'button secondary small')
  const close = button('Close', () => node.close(), 'button secondary small')
  const bar = el('div', 'item-popup-bar')
  bar.append(heading, open, close)
  const body = el('div', 'item-popup-body')
  node.append(bar, body)
  node.addEventListener('click', event => {
    if (event.target === node) node.close()
  })
  let source: ChangesSource | null = null
  let shown: ChangeWorkItem | null = null
  let seq = 0

  function paint(item: ChangeWorkItem, detail: SprintItemDetail | null, failure: string | null): void {
    heading.textContent = `${detail?.type || item.type || 'Work item'} ${item.id}`
    const parts: Node[] = [el('h2', 'item-popup-title', detail?.title || item.title || `Work item ${item.id}`)]
    const meta = [detail?.state ?? item.state, detail ? (detail.assignee?.displayName ?? 'Unassigned') : (item.assignedTo ?? ''), detail?.tags ?? '']
      .filter(Boolean)
      .join(' · ')
    if (meta) parts.push(el('p', 'muted small', meta))
    if (failure) parts.push(el('p', 'warning-text small', failure))
    else if (!detail) parts.push(el('p', 'muted small', 'Loading details…'))
    for (const text of detail?.texts ?? []) {
      if (text.text.trim() === '') continue
      const block = el('section', 'item-popup-text')
      block.append(el('h4', '', text.label), renderRich(text.text, url => source?.openUrl(url)))
      parts.push(block)
    }
    for (const number of detail?.numbers ?? []) {
      if (number.value !== null) parts.push(el('p', 'small', `${number.label}: ${number.value}`))
    }
    body.replaceChildren(...parts)
  }

  return {
    node,
    close() {
      seq++
      if (node.open) node.close()
    },
    show(from: ChangesSource, item: ChangeWorkItem) {
      const mine = ++seq
      source = from
      shown = item
      paint(item, null, null)
      if (!node.open) node.showModal()
      from.item(item.id).then(
        detail => mine === seq && paint(item, detail, null),
        failure => mine === seq && paint(item, null, messageOf(failure))
      )
    }
  }
}
