import { followDocument, remember } from './follow'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import { isCompleted, isRemoved, REMAINING_WORK, supportedStates, type Sprint, type SprintItem, type SprintItems, type TypeStates, type WorkChange } from '../shared/sprints'
import { showDetails } from './details'
import type { Assignee } from '../shared/work'
import type { OrgStatus } from '../shared/types'
import { attachDrag } from '../board/drag'
import { isFiltering, matchesFilter, NO_FILTER, type SprintFilter, type Who } from './filter'
import { typeIcon, typeKind } from './type-icon'
import { bucketHours, hoursText, splitBuckets, taskHours, type SprintBuckets } from './buckets'
import { bucketChip, hoursControl, showBucket, type ChangeWork } from './hours'
import { initials, layoutSprint, LOOSE_GROUP, treeRows, type SprintLanes, type TreeRow } from './layout'
import { sprintFileText, type SprintRef } from './ref'
import { MAX_NUDGES, moreNudges, NUDGES_FRESH_MS, sameNudge, suggestionsOf, type Suggestion } from './nudges'

type Named = { id: string; name: string }

const root = document.getElementById('app') as HTMLElement
const NO_LINK_OPENER = "This version of Orca can't open links from here."

let ref: SprintRef | null = null
let doc: Parameters<typeof remember>[0] | null = null
let projects: Named[] = []
let teams: Named[] = []
let sprints: Sprint[] = []
let sprintId: string | null = null
let items: SprintItems | null = null
let lanes: SprintLanes = 'story'
let view: 'board' | 'list' = 'board'
const collapsed = new Set<number>()
const collapsedLanes = new Set<string>()
let lastLanes: string[] = []
const statesCache = new Map<string, TypeStates>()
let typeStates: TypeStates = {}
let loading = false
let failure: string | null = null
let note: string | null = null
let seq = 0
let filter: SprintFilter = NO_FILTER
let me: string | null = null
let members: Assignee[] = []
let banner: string | null = null
let suggestions: Suggestion[] = []
const nudging = new Set<string>()
let deferred = false
const pending = new Set<number>()
const laneOf = new Map<number, string>()
const board = el('main', 'board')
board.setAttribute('aria-label', 'Sprint board')
board.tabIndex = -1
const search = el('input')
search.type = 'search'
search.placeholder = 'Filter by name or text'
search.setAttribute('aria-label', 'Filter by name or text')
search.addEventListener('input', () => {
  filter = { ...filter, text: search.value }
  paintBoard()
})
const drag = attachDrag(board, {
  canDrag: id => !pending.has(id),
  accepts: (id, cell) => moveOf(id, cell) !== null,
  drop: (id, cell) => {
    const state = cell ? moveOf(id, cell) : null
    if (state) void move(id, state)
  },
  pressed: id => {
    const item = items?.items.find(entry => entry.id === id)
    if (item) details(item)
  },
  ended: () => {
    if (deferred) paint()
  }
})

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function select(label: string, value: string, options: { value: string; label: string }[], onChange: (value: string) => void): HTMLSelectElement {
  const node = el('select')
  node.setAttribute('aria-label', label)
  node.append(...options.map(option => new Option(option.label, option.value)))
  node.value = value
  node.addEventListener('change', () => onChange(node.value))
  return node
}

function openExternal(url: string): void {
  const shell = orca.shell
  if (!shell) {
    note = NO_LINK_OPENER
    paint()
    return
  }
  shell.openExternal(url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') note = OPEN_LINK_UNAVAILABLE
      else return
      paint()
    },
    error => {
      note = messageOf(error)
      paint()
    }
  )
}

function current(): Sprint | null {
  return (
    sprints.find(sprint => sprint.id === sprintId) ??
    sprints.find(sprint => sprint.timeFrame === 'current') ??
    sprints.find(sprint => sprint.timeFrame === 'future') ??
    sprints[sprints.length - 1] ??
    null
  )
}

function details(item: Pick<SprintItem, 'id' | 'url'>): void {
  showDetails(
    {
      ref: () => ref,
      members: () => members,
      openExternal,
      saved: detail => {
        if (!items) return
        items = {
          ...items,
          items: items.items.map(entry =>
            entry.id === detail.id
              ? {
                  ...entry,
                  rev: detail.rev,
                  title: detail.title,
                  state: detail.state,
                  assignedTo: detail.assignee?.displayName ?? null,
                  remaining: detail.numbers.find(number => number.ref === REMAINING_WORK)?.value ?? entry.remaining
                }
              : entry
          )
        }
        paint()
      }
    },
    item.id,
    item.url
  )
}

function card(item: SprintItem): HTMLElement {
  const node = el('div', 'card')
  node.tabIndex = 0
  node.dataset.id = String(item.id)
  if (pending.has(item.id)) node.classList.add('busy')
  node.setAttribute('role', 'listitem')
  node.setAttribute('aria-label', `${item.type} ${item.id}: ${item.title}`)
  const meta = el('div', 'meta')
  const label = el('span', 'type')
  label.append(typeIcon(item.type), `#${item.id}`)
  meta.append(label)
  if (item.assignedTo) {
    const who = el('span', 'who', initials(item.assignedTo))
    who.title = item.assignedTo
    who.dataset.name = item.assignedTo
    meta.append(who)
  }
  if (typeKind(item.type) === 'task') meta.append(hoursControl(item, editHours))
  node.append(meta, el('div', 'card-title', item.title))
  node.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    details(item)
  })
  return node
}

function shown(all: SprintItems): SprintItem[] {
  return all.items.filter(item => !isRemoved(item, typeStates))
}

async function changeWork(id: number, change: WorkChange): Promise<void> {
  const here = ref
  if (!here) return
  pending.add(id)
  paint()
  try {
    const { rev, remaining } = await orca.plugin.request('sprint.work', { org: here.org, projectId: here.projectId, id, change })
    if (items && ref === here) items = { ...items, items: items.items.map(entry => (entry.id === id ? { ...entry, rev, remaining } : entry)) }
  } finally {
    pending.delete(id)
    paint()
  }
}

// Inline edits report failures in the banner; the bucket dialog shows its own.
const editHours: ChangeWork = (id, change) => {
  banner = null
  return changeWork(id, change).catch(error => {
    banner = messageOf(error)
    paint()
    throw error
  })
}

function openBucket(bucket: SprintItem): void {
  showBucket(bucket, { change: changeWork, details })
}

function bucketChips(buckets: readonly SprintItem[]): HTMLElement[] {
  return buckets.map(bucket => bucketChip(bucket, isCompleted(bucket, typeStates), () => openBucket(bucket)))
}

// Remaining hours of the tasks under `parentId` (or without a parent in the sprint, for null), filter or not.
function hoursUnder(split: SprintBuckets, parentId: number | null): number | null {
  const ids = new Set(split.work.map(item => item.id))
  return taskHours(split.work.filter(item => (parentId === null ? item.parentId === null || !ids.has(item.parentId) : item.parentId === parentId)))
}

// Left empty when none of the tasks has hours set.
function hoursTotal(hours: number | null): HTMLElement {
  const node = el('span', 'hours-total muted', hours === null ? '' : hoursText(hours))
  if (hours !== null) node.title = 'Remaining work of the tasks'
  return node
}

function grid(all: SprintItems): HTMLElement {
  const split = splitBuckets(shown(all))
  const layout = layoutSprint(split.work, lanes, isFiltering(filter) ? item => matchesFilter(item, filter, me) : undefined, typeStates)
  laneOf.clear()
  lastLanes = layout.lanes.filter(lane => lane.title).map(lane => lane.id)
  const node = el('div', 'lanes')
  node.style.setProperty('--columns', String(Math.max(1, layout.columns.length)))
  const head = el('div', 'grid column-heads')
  for (const column of layout.columns) {
    const count = layout.lanes.reduce((total, lane) => total + lane.cells[column].length, 0)
    head.append(el('div', 'column-head', `${column} (${count})`))
  }
  node.append(head)
  for (const lane of layout.lanes) {
    const section = el('section', 'lane')
    if (lane.title) {
      const head = el('div', 'lane-head')
      const folded = collapsedLanes.has(lane.id)
      const twisty = el('button', 'twisty', folded ? '▸' : '▾')
      twisty.type = 'button'
      twisty.setAttribute('aria-label', folded ? 'Expand' : 'Collapse')
      twisty.setAttribute('aria-expanded', String(!folded))
      twisty.addEventListener('click', event => {
        event.stopPropagation()
        if (collapsedLanes.has(lane.id)) collapsedLanes.delete(lane.id)
        else collapsedLanes.add(lane.id)
        paintBoard()
      })
      head.append(twisty)
      if (lane.item) head.append(typeIcon(lane.item.type), el('span', 'muted', `#${lane.item.id}`))
      head.append(el('span', 'lane-title', lane.title))
      if (lane.item) {
        head.append(el('span', 'pill', lane.item.state))
        if (lane.item.assignedTo) head.append(el('span', 'muted', lane.item.assignedTo))
      }
      head.append(el('span', 'muted lane-count', `${Object.values(lane.cells).reduce((total, list) => total + list.length, 0)} tasks`))
      head.append(hoursTotal(hoursUnder(split, lane.item?.id ?? null)))
      if (lane.item) {
        const chips = bucketChips(split.byParent.get(lane.item.id) ?? [])
        if (chips.length > 0) {
          const strip = el('span', 'lane-buckets')
          strip.append(...chips)
          head.append(strip)
        }
      }
      const story = lane.item
      if (story) {
        head.classList.add('link')
        head.tabIndex = 0
        head.setAttribute('role', 'button')
        head.setAttribute('aria-label', `Open ${story.type} ${story.id}: ${story.title}`)
        head.addEventListener('click', () => details(story))
        head.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          details(story)
        })
      }
      section.append(head)
    }
    const columns = el('div', 'grid')
    columns.hidden = Boolean(lane.title) && collapsedLanes.has(lane.id)
    columns.style.setProperty('--columns', String(Math.max(1, layout.columns.length)))
    for (const column of layout.columns) {
      const cell = el('div', 'cell')
      cell.dataset.column = column
      cell.dataset.lane = lane.id
      for (const entry of lane.cells[column]) laneOf.set(entry.id, lane.id)
      cell.setAttribute('role', 'list')
      cell.setAttribute('aria-label', lane.title ? `${column}, ${lane.title}` : column)
      cell.append(...lane.cells[column].map(card))
      columns.append(cell)
    }
    section.append(columns)
    node.append(section)
  }
  return node
}

function listView(all: SprintItems): HTMLElement {
  const split = splitBuckets(shown(all))
  const rows = treeRows(split.work, collapsed, isFiltering(filter) ? item => matchesFilter(item, filter, me) : undefined)
  const node = el('div', 'tree')
  node.setAttribute('role', 'tree')
  const fold = (key: number) => {
    if (collapsed.has(key)) collapsed.delete(key)
    else collapsed.add(key)
    paintBoard()
  }
  const twisty = (row: TreeRow, key: number, enabled: boolean) => {
    const toggle = el('button', 'twisty', enabled ? (row.collapsed ? '▸' : '▾') : '')
    toggle.type = 'button'
    toggle.tabIndex = -1
    toggle.setAttribute('aria-label', row.collapsed ? 'Expand' : 'Collapse')
    toggle.disabled = !enabled
    toggle.addEventListener('click', event => {
      event.stopPropagation()
      fold(key)
    })
    return toggle
  }
  for (const row of rows) {
    const line = el('div', 'row')
    line.tabIndex = 0
    line.setAttribute('role', 'treeitem')
    if (row.kind === 'group') {
      line.classList.add('group')
      line.setAttribute('aria-level', '1')
      line.setAttribute('aria-label', row.title)
      line.setAttribute('aria-expanded', String(!row.collapsed))
      line.style.paddingLeft = '8px'
      line.append(twisty(row, LOOSE_GROUP, true), el('span', 'row-title', row.title), el('span', 'muted', `${row.count} tasks`), hoursTotal(hoursUnder(split, null)))
      line.addEventListener('click', () => fold(LOOSE_GROUP))
      line.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        fold(LOOSE_GROUP)
      })
      node.append(line)
      continue
    }
    line.setAttribute('aria-level', String(row.depth + 1))
    line.setAttribute('aria-label', `${row.item.type} ${row.item.id}: ${row.item.title}`)
    if (row.hasChildren) line.setAttribute('aria-expanded', String(!row.collapsed))
    if (row.dim) line.classList.add('dim')
    line.style.paddingLeft = `${8 + row.depth * 20}px`
    const toggle = twisty(row, row.item.id, row.hasChildren)
    const title = el('span', 'row-title', row.item.title)
    const state = el('span', 'pill', row.item.state)
    const who = el('span', 'row-who muted', row.item.assignedTo ?? 'Unassigned')
    line.append(toggle, typeIcon(row.item.type), el('span', 'muted', `#${row.item.id}`), title)
    const buckets = split.byParent.get(row.item.id) ?? []
    if (buckets.length > 0) {
      const strip = el('span', 'row-buckets')
      strip.append(...bucketChips(buckets))
      line.append(strip)
    }
    if (pending.has(row.item.id)) line.classList.add('busy')
    line.append(state, typeKind(row.item.type) === 'task' ? hoursControl(row.item, editHours) : row.hasChildren ? hoursTotal(hoursUnder(split, row.item.id)) : el('span', 'hours'), who)
    line.addEventListener('click', () => details(row.item))
    line.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      details(row.item)
    })
    node.append(line)
  }
  return node
}

function toolbar(): HTMLElement {
  const bar = el('header', 'toolbar')
  if (!ref) return bar
  const here = ref
  if (projects.length > 0) bar.append(select('Project', here.projectId, projects.map(project => ({ value: project.id, label: project.name })), value => void chooseProject(value)))
  if (teams.length > 0) bar.append(select('Team', here.teamId, teams.map(team => ({ value: team.id, label: team.name })), value => void chooseTeam(value)))
  const active = current()
  if (active) {
    bar.append(select('Sprint', active.id, sprints.map(sprint => ({ value: sprint.id, label: sprint.timeFrame === 'current' ? `${sprint.name} (current)` : sprint.name })), value => {
      sprintId = value
      void loadItems()
    }))
  }
  bar.append(el('span', 'muted', loading ? 'Loading…' : ''))
  if (items && !loading) {
    const split = splitBuckets(shown(items))
    const left = taskHours(split.work)
    const buckets = [...split.loose, ...[...split.byParent.values()].flat()]
    const parts = [left === null ? '' : `Tasks ${hoursText(left)} left`, buckets.length > 0 ? `Buckets ${hoursText(bucketHours(buckets))}` : ''].filter(Boolean)
    if (parts.length > 0) {
      const totals = el('span', 'totals', parts.join(' · '))
      totals.title = 'Remaining work in this sprint'
      bar.append(totals)
    }
  }
  const who = el('div', 'segmented')
  who.setAttribute('role', 'group')
  who.setAttribute('aria-label', 'Assignee')
  for (const [value, label] of [['all', 'Everyone'], ['mine', 'Only mine'], ['unassigned', 'Unassigned']] as const) {
    const button = el('button', '', label)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(filter.who === value))
    button.addEventListener('click', () => {
      filter = { ...filter, who: value as Who }
      paint()
    })
    who.append(button)
  }
  bar.append(search, who)
  const modes = el('div', 'segmented')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'View')
  for (const [value, label] of [['board', 'Board'], ['list', 'List']] as const) {
    const button = el('button', '', label)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(view === value))
    button.addEventListener('click', () => {
      view = value
      paint()
    })
    modes.append(button)
  }
  bar.append(modes)
  const fold = (label: string, expand: boolean) => {
    const button = el('button', 'icon', label)
    button.type = 'button'
    button.addEventListener('click', () => {
      collapsed.clear()
      collapsedLanes.clear()
      if (!expand && items) {
        for (const item of items.items) if (item.parentId !== null) collapsed.add(item.parentId)
        collapsed.add(LOOSE_GROUP)
        for (const lane of lastLanes) collapsedLanes.add(lane)
      }
      paintBoard()
    })
    return button
  }
  bar.append(fold('Expand all', true), fold('Collapse all', false))
  const segmented = el('div', 'segmented')
  segmented.setAttribute('role', 'group')
  segmented.setAttribute('aria-label', 'Lanes')
  segmented.hidden = view === 'list'
  for (const [value, label] of [['story', 'By story'], ['flat', 'Flat']] as const) {
    const button = el('button', '', label)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(lanes === value))
    button.addEventListener('click', () => {
      lanes = value
      paint()
    })
    segmented.append(button)
  }
  const refresh = el('button', 'icon', 'Refresh')
  refresh.type = 'button'
  refresh.addEventListener('click', () => void loadSprints(true, true))
  bar.append(segmented, refresh)
  return bar
}

function paintBoard(): void {
  if (drag.dragging()) {
    deferred = true
    return
  }
  deferred = false
  if (failure) {
    board.replaceChildren(el('p', 'muted', failure))
  } else if (items) {
    if (items.items.length === 0) board.replaceChildren(el('p', 'muted', sprints.length === 0 ? 'This team has no sprints.' : 'Nothing in this sprint.'))
    else board.replaceChildren(view === 'list' ? listView(items) : grid(items))
    if (items.items.length > 0 && isFiltering(filter) && !board.querySelector('.card, .row')) board.replaceChildren(el('p', 'muted', 'No items match the filter.'))
  } else {
    board.replaceChildren(el('p', 'muted', loading ? 'Loading sprint…' : 'No sprint to show.'))
  }
}

const nudgeKey = (suggestion: Suggestion): string => `${suggestion.nudge.itemId}:${suggestion.nudge.prId}`

function nudgeButton(label: string, className: string, suggestion: Suggestion, act: () => Promise<unknown>): HTMLButtonElement {
  const button = el('button', className, label)
  button.type = 'button'
  button.disabled = nudging.has(nudgeKey(suggestion))
  button.addEventListener('click', () => void settleNudge(suggestion, act))
  return button
}

// Moves suggested for my items whose PR merged, as the board's Suggest moves rules set them up.
function nudgeSection(): HTMLElement | null {
  const here = ref
  if (!here || suggestions.length === 0) return null
  const section = el('section', 'nudges')
  section.setAttribute('aria-label', 'Suggested moves')
  for (const suggestion of suggestions.slice(0, MAX_NUDGES)) {
    const { nudge } = suggestion
    const row = el('div', 'nudge')
    const text = el('div', 'nudge-text')
    text.append(el('strong', '', `#${nudge.itemId} — PR ${nudge.prId} merged into ${nudge.branch}`), el('span', 'muted', suggestion.title))
    row.append(
      text,
      nudgeButton(`Move to ${nudge.toColumn}`, 'button', suggestion, () =>
        orca.plugin.request('work.move', { org: here.org, id: suggestion.id, rev: suggestion.rev, to: { column: nudge.toColumn } })
      ),
      nudgeButton('Dismiss', 'icon', suggestion, () => orca.plugin.request('work.dismissNudge', { org: here.org, itemId: nudge.itemId, prId: nudge.prId }))
    )
    section.append(row)
  }
  if (suggestions.length > MAX_NUDGES) section.append(el('p', 'muted', moreNudges(suggestions.length - MAX_NUDGES)))
  return section
}

async function settleNudge(suggestion: Suggestion, act: () => Promise<unknown>): Promise<void> {
  const key = nudgeKey(suggestion)
  banner = null
  nudging.add(key)
  paint()
  try {
    await act()
    suggestions = suggestions.filter(entry => !sameNudge(entry.nudge, suggestion.nudge))
    nudging.delete(key)
    await loadItems()
    return
  } catch (error) {
    banner = messageOf(error)
  }
  nudging.delete(key)
  paint()
}

async function loadNudges(here: SprintRef): Promise<void> {
  try {
    const cached = await orca.plugin.request('work.snapshot', { org: here.org })
    const snapshot = Date.now() - cached.updatedAt > NUDGES_FRESH_MS ? await orca.plugin.request('work.refresh', { org: here.org }) : cached
    if (ref !== here) return
    suggestions = suggestionsOf(snapshot, here.projectId)
  } catch {
    // Suggestions are extras; the sprint works without them.
    if (ref !== here) return
    suggestions = []
  }
  paint()
}

// Buckets without a parent in the sprint, such as an AI or unplanned-work bucket.
function bucketStrip(): HTMLElement | null {
  if (!items || failure) return null
  const { loose } = splitBuckets(shown(items))
  if (loose.length === 0) return null
  const section = el('section', 'buckets')
  section.setAttribute('aria-label', 'Buckets')
  section.append(el('span', 'muted', 'Buckets'), ...bucketChips(loose))
  return section
}

function paint(): void {
  if (drag.dragging()) {
    deferred = true
    return
  }
  paintBoard()
  const parts: HTMLElement[] = [toolbar()]
  const notes = [note, items?.truncated ? 'Showing the first items only.' : null].filter(Boolean).join(' · ')
  if (banner) {
    const alert = el('p', 'banner', banner)
    alert.setAttribute('role', 'alert')
    parts.push(alert)
  }
  const nudges = nudgeSection()
  if (nudges) parts.push(nudges)
  const loose = bucketStrip()
  if (loose) parts.push(loose)
  if (notes) parts.push(el('p', 'note muted', notes))
  parts.push(board)
  root.replaceChildren(...parts)
}

function moveOf(id: number, cell: { column: string; lane: string }): string | null {
  const item = items?.items.find(entry => entry.id === id)
  if (!item || item.state === cell.column || laneOf.get(id) !== cell.lane) return null
  const allowed = supportedStates(item.type, typeStates)
  return allowed && !allowed.includes(cell.column) ? null : cell.column
}

async function move(id: number, state: string): Promise<void> {
  const here = ref
  const all = items
  const item = all?.items.find(entry => entry.id === id)
  if (!here || !all || !item) return
  const before = { state: item.state, rev: item.rev }
  const set = (patch: Partial<SprintItem>) => {
    if (items !== all) return
    items = { ...all, items: all.items.map(entry => (entry.id === id ? { ...entry, ...patch } : entry)) }
  }
  banner = null
  pending.add(id)
  set({ state })
  paint()
  try {
    const { rev } = await orca.plugin.request('sprint.move', { org: here.org, projectId: here.projectId, id, rev: before.rev, state })
    set({ rev })
  } catch (error) {
    set(before)
    banner = messageOf(error)
  }
  pending.delete(id)
  paint()
}

async function loadTypeStates(here: SprintRef, all: readonly SprintItem[]): Promise<void> {
  const key = `${here.org}/${here.projectId}`
  const known = statesCache.get(key) ?? {}
  const missing = [...new Set(all.map(item => item.type))].filter(type => type !== '' && !(type in known))
  if (missing.length > 0) {
    const found = await orca.plugin.request('sprint.states', { org: here.org, projectId: here.projectId, types: missing }).catch(() => ({}))
    statesCache.set(key, { ...known, ...found, ...Object.fromEntries(missing.filter(type => !(type in found)).map(type => [type, []])) })
  }
  typeStates = Object.fromEntries(Object.entries(statesCache.get(key) ?? {}).filter(([, list]) => list.length > 0))
}

async function loadItems(refresh = false): Promise<void> {
  const here = ref
  const sprint = current()
  if (!here || !sprint) {
    items = null
    paint()
    return
  }
  const mine = ++seq
  loading = true
  failure = null
  paint()
  void loadNudges(here)
  try {
    const next = await orca.plugin.request('sprint.items', { org: here.org, projectId: here.projectId, teamId: here.teamId, sprintId: sprint.id, ...(refresh ? { refresh } : {}) })
    if (mine !== seq) return
    await loadTypeStates(here, next.items)
    if (mine !== seq) return
    items = next
  } catch (error) {
    if (mine !== seq) return
    failure = messageOf(error)
  }
  loading = false
  paint()
}

async function loadSprints(keepSprint: boolean, refresh = false): Promise<void> {
  const here = ref
  if (!here) return
  const mine = ++seq
  loading = true
  failure = null
  me = null
  members = []
  void orca.plugin.request('work.assignees', { org: here.org, projectId: here.projectId, teamId: here.teamId }).then(
    result => {
      if (ref === here || (ref?.teamId === here.teamId && ref.projectId === here.projectId)) {
        me = result.me?.displayName ?? null
        members = result.members
        paintBoard()
      }
    },
    () => {}
  )
  if (!keepSprint) sprintId = null
  paint()
  try {
    const list = await orca.plugin.request('sprint.list', { org: here.org, projectId: here.projectId, teamId: here.teamId })
    if (mine !== seq) return
    sprints = list
  } catch (error) {
    if (mine !== seq) return
    sprints = []
    items = null
    failure = messageOf(error)
    loading = false
    paint()
    return
  }
  await loadItems(refresh)
}

async function loadTeams(projectId: string): Promise<Named[]> {
  const here = ref
  if (!here) return []
  try {
    const list = await orca.plugin.request('ado.teams', { org: here.org, projectId })
    if (ref === here || ref?.projectId === projectId) teams = list
    return list
  } catch {
    return []
  }
}

async function retarget(next: SprintRef): Promise<void> {
  ref = next
  suggestions = []
  const saved = doc ? await remember(doc, sprintFileText(next)) : null
  note = saved
  void loadSprints(false)
}

async function chooseProject(projectId: string): Promise<void> {
  const here = ref
  if (!here) return
  const list = await loadTeams(projectId)
  if (list.length > 0) await retarget({ ...here, projectId, teamId: list[0].id })
}

async function chooseTeam(teamId: string): Promise<void> {
  if (ref) await retarget({ ...ref, teamId })
}

function show(next: SprintRef): void {
  const same = ref && ref.org === next.org && ref.projectId === next.projectId && ref.teamId === next.teamId
  ref = next
  if (same) return
  note = null
  banner = null
  suggestions = []
  teams = []
  void loadSprints(false)
  void loadTeams(next.projectId)
  void orca.plugin
    .request('ado.projects', { org: next.org })
    .then(list => {
      projects = list
      paint()
    })
    .catch(() => {})
}

function showPicker(): void {
  ref = null
  let orgs: OrgStatus[] = []
  const choice = { org: '', projectId: '', teamId: '' }
  let projectList: Named[] = []
  let teamList: Named[] = []
  let problem: string | null = null
  const draw = () => {
    const parts: HTMLElement[] = [el('h3', '', 'Choose a sprint board')]
    if (problem) parts.push(el('p', 'banner', problem))
    if (orgs.length === 0) parts.push(el('p', 'muted', 'No connected Azure DevOps organization. Connect one from the Azure DevOps panel first.'))
    else {
      const sel = (label: string, value: string, list: { value: string; label: string }[], onChange: (value: string) => void) => {
        const node = select(label, value, list, onChange)
        const wrap = el('label', 'field')
        wrap.append(el('span', 'muted', label), node)
        return wrap
      }
      parts.push(sel('Organization', choice.org, orgs.map(entry => ({ value: entry.org, label: entry.org })), value => void pickOrg(value)))
      if (projectList.length > 0) parts.push(sel('Project', choice.projectId, projectList.map(entry => ({ value: entry.id, label: entry.name })), value => void pickProject(value)))
      if (teamList.length > 0) parts.push(sel('Team', choice.teamId, teamList.map(entry => ({ value: entry.id, label: entry.name })), value => { choice.teamId = value }))
      const open = el('button', 'button', 'Open sprint board')
      open.type = 'button'
      open.disabled = !choice.teamId
      open.addEventListener('click', () => {
        const next = { org: choice.org, projectId: choice.projectId, teamId: choice.teamId }
        void (doc ? remember(doc, sprintFileText(next)) : Promise.resolve(null)).then(note => {
          show(next)
          if (note) sprintNote(note)
        })
      })
      parts.push(open)
    }
    const form = el('div', 'picker')
    form.append(...parts)
    root.replaceChildren(form)
  }
  const pickProject = async (projectId: string) => {
    choice.projectId = projectId
    choice.teamId = ''
    try {
      teamList = await orca.plugin.request('ado.teams', { org: choice.org, projectId })
      choice.teamId = teamList[0]?.id ?? ''
    } catch (error) {
      problem = messageOf(error)
    }
    draw()
  }
  const pickOrg = async (org: string) => {
    choice.org = org
    choice.projectId = ''
    choice.teamId = ''
    projectList = []
    teamList = []
    try {
      projectList = await orca.plugin.request('ado.projects', { org })
      const boards = orgs.find(entry => entry.org === org)?.boards
      const first = projectList.find(entry => entry.id === boards?.projectId) ?? projectList[0]
      if (first) await pickProject(first.id)
      const own = teamList.find(entry => entry.id === boards?.teamId)
      if (own && first?.id === boards?.projectId) choice.teamId = own.id
    } catch (error) {
      problem = messageOf(error)
    }
    draw()
  }
  orca.plugin.request('orgs.list', {}).then(
    list => {
      orgs = list.filter(entry => entry.state === 'connected')
      if (orgs.length > 0) void pickOrg(orgs[0].org)
      else draw()
    },
    error => {
      problem = messageOf(error)
      draw()
    }
  )
  draw()
}

function sprintNote(text: string): void {
  note = text
  paint()
}

function showInvalid(): void {
  ref = null
  root.replaceChildren(el('p', 'muted', 'Open this board with Open sprint in the Azure DevOps panel.'))
}

function applyTheme(colorScheme: 'light' | 'dark'): void {
  document.documentElement.style.colorScheme = colorScheme
}

async function start(): Promise<void> {
  applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  orca.on('theme', theme => applyTheme(theme.colorScheme))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ref) void loadItems()
  })
  orca.plugin.on('sprint.itemsChanged', change => {
    if (ref && change.org === ref.org && change.teamId === ref.teamId && change.sprintId === current()?.id) void loadItems()
  })
  const editing = orca.document
  if (!editing) {
    root.replaceChildren(el('p', 'muted', 'This view opens only as the Azure DevOps sprint editor.'))
    return
  }
  doc = editing
  await followDocument(editing, { sprint: show, invalid: showInvalid, picker: showPicker })
}

void start()
