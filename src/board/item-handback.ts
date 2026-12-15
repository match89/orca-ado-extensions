import { createPrsLabel, fromWorkspace, HANDBACK_LABELS, linksLine, prCreatedLine, prDraftTitle, prRepoLine, unreadableTitle, waitingLine } from '../shared/action-flow'
import { sameTarget, type CreatePrInput, type Handback, type HandbackResult, type HandbackTarget, type ItemTarget, type PrDraft, type PrPlace } from '../shared/handback'
import { messageOf } from '../shared/messages'
import { marked } from './item-paint'
import { button, el } from './render'

export interface HandbackRequests {
  handbacks(input: { target: HandbackTarget }): Promise<Handback[]>
  createPr(input: CreatePrInput): Promise<HandbackResult>
  dismissHandback(input: { target: HandbackTarget; id: string }): Promise<{ ok: true }>
}

/** What the user made of one of a draft's pull requests; `on` picks it for Create. */
export interface PrFields {
  on: boolean
  title: string
  description: string
  target: string
  draft: boolean
}

export interface PrEdit {
  hash: string
  prs: PrFields[]
}

export type PrChange = Partial<PrFields>

export interface HandbackNotice {
  tone: 'success' | 'warning' | 'danger'
  text: string
  url?: string
}

export type HandbackListing = { status: 'loading' } | { status: 'ready'; list: Handback[] } | { status: 'failed'; message: string }

export interface HandbackState {
  /** Changes with each change worth repainting, unique across items; typing in a draft's fields doesn't change it. */
  rev: number
  listing: HandbackListing
  edits: Record<string, PrEdit>
  busy: boolean
  notice: HandbackNotice | null
}

export interface ItemHandback {
  state(): HandbackState
  reload(): Promise<void>
  /** The worker says a draft for some object appeared or changed. */
  changed(target: HandbackTarget): void
  edit(id: string, index: number, change: PrChange): void
  create(id: string): Promise<void>
  dismiss(id: string): Promise<void>
  dispose(): void
}

export interface HandbackDeps {
  org: string
  itemId: number
  requests: HandbackRequests
  changed(): void
}

export interface HandbackHandlers {
  reload(): void
  edit(id: string, index: number, change: PrChange): void
  create(id: string): void
  dismiss(id: string): void
  open(url: string): void
}

const TITLE_MAX = 400
const DESCRIPTION_MAX = 4000

// Shared by every item's drafts, so a repaint keyed on `rev` never mistakes one item's for another's.
let revs = 0

/** The fields of each ready pull request draft; what the user typed survives while the draft itself is unchanged. */
export function prEditsOf(list: Handback[], kept: Record<string, PrEdit>): Record<string, PrEdit> {
  const edits: Record<string, PrEdit> = {}
  for (const handback of list) {
    if (handback.state.status !== 'ready' || handback.state.draft.kind !== 'pullRequestDraft') continue
    const { hash, draft } = handback.state
    const before = kept[handback.id]
    const places = handback.places ?? []
    edits[handback.id] =
      before?.hash === hash
        ? before
        : {
            hash,
            prs: draft.pullRequests.map((spec, index) => ({
              on: places[index]?.created == null && places[index]?.workspace !== null,
              title: spec.title,
              description: spec.description,
              target: spec.targetBranch ?? places[index]?.defaultTarget ?? '',
              draft: spec.draft,
            })),
          }
  }
  return edits
}

export function prReady(edit: Pick<PrFields, 'title' | 'target'>): boolean {
  return edit.title.trim() !== '' && edit.target.trim() !== ''
}

/** The pull requests Create sends: those ticked and not yet created; null when one of them isn't filled in. */
export function chosenPrs(edit: PrEdit, places: readonly PrPlace[] = []): number[] | null {
  const chosen = edit.prs.flatMap((fields, index) => (fields.on && !places[index]?.created ? [index] : []))
  return chosen.every(index => prReady(edit.prs[index])) ? chosen : null
}

export function resultNotice(result: HandbackResult): HandbackNotice {
  const tone = result.status === 'done' ? 'success' : result.status === 'partial' ? 'warning' : 'danger'
  return { tone, text: result.message, ...(result.status === 'done' && result.url ? { url: result.url } : {}) }
}

export function createItemHandback(deps: HandbackDeps): ItemHandback {
  const { requests } = deps
  const target: ItemTarget = { kind: 'workItem', org: deps.org, id: deps.itemId }
  let current: HandbackState = { rev: ++revs, listing: { status: 'loading' }, edits: {}, busy: false, notice: null }
  let ticket = 0
  let disposed = false

  function update(patch: Partial<Omit<HandbackState, 'rev'>>): void {
    if (disposed) return
    current = { ...current, ...patch, rev: ++revs }
    deps.changed()
  }

  async function reload(): Promise<void> {
    const mine = ++ticket
    let listing: HandbackListing
    try {
      listing = { status: 'ready', list: await requests.handbacks({ target }) }
    } catch (error) {
      listing = { status: 'failed', message: messageOf(error) }
    }
    if (mine !== ticket) return
    update({ listing, edits: listing.status === 'ready' ? prEditsOf(listing.list, current.edits) : current.edits })
  }

  async function act(work: () => Promise<HandbackResult | null>): Promise<void> {
    update({ busy: true, notice: null })
    try {
      const result = await work()
      if (result) update({ notice: resultNotice(result) })
    } catch (error) {
      update({ notice: { tone: 'danger', text: messageOf(error) } })
    } finally {
      update({ busy: false })
    }
    await reload()
  }

  void reload()

  return {
    state: () => current,
    reload,
    changed(changed) {
      if (sameTarget(changed, target)) void reload()
    },
    edit(id, index, change) {
      const before = current.edits[id]
      if (!before?.prs[index]) return
      const prs = before.prs.map((fields, at) => (at === index ? { ...fields, ...change } : fields))
      current = { ...current, edits: { ...current.edits, [id]: { ...before, prs } } }
    },
    create(id) {
      const edited = current.edits[id]
      const listed = current.listing.status === 'ready' ? current.listing.list.find(each => each.id === id) : undefined
      const chosen = edited ? chosenPrs(edited, listed?.places) : null
      if (!edited || !chosen || chosen.length === 0 || current.busy) return Promise.resolve()
      const pullRequests = chosen.map(index => {
        const { title, description, target: targetBranch, draft } = edited.prs[index]
        return { index, title, description, targetBranch, draft }
      })
      return act(() => requests.createPr({ target, id, hash: edited.hash, pullRequests }))
    },
    dismiss(id) {
      if (current.busy) return Promise.resolve()
      return act(async () => {
        await requests.dismissHandback({ target, id })
        return null
      })
    },
    dispose() {
      disposed = true
    },
  }
}

/**
 * The drafts an agent handed back for the item: a pull request to check, edit and create.
 * Nothing while the list is on its way, or when there are none and nothing was just created.
 */
export function handbackSection(state: HandbackState, itemId: number, handlers: HandbackHandlers, disabled: boolean): HTMLElement | null {
  const { listing } = state
  if (listing.status === 'loading') return null
  if (listing.status === 'failed') return notice('warning', listing.message)
  if (listing.list.length === 0 && state.notice === null) return null
  const off = disabled || state.busy
  const node = el('section', 'item-handbacks')
  for (const handback of listing.list) {
    const shown = handbackOf(handback, state.edits[handback.id], itemId, off, handlers)
    if (shown) node.append(shown)
  }
  if (state.notice) node.append(resultOf(state.notice, handlers))
  return node
}

function handbackOf(handback: Handback, edited: PrEdit | undefined, itemId: number, off: boolean, handlers: HandbackHandlers): HTMLElement | null {
  const { state, id } = handback
  if (state.status === 'waiting') {
    const row = el('div', 'handback-waiting')
    row.append(
      el('span', 'muted', waitingLine(handback.actionTitle, handback.workspace.name)),
      marked(`reload:${id}`, button(HANDBACK_LABELS.reload, () => handlers.reload(), 'button secondary'), off),
      marked(`forget:${id}`, button(HANDBACK_LABELS.forget, () => handlers.dismiss(id), 'button secondary'), off)
    )
    return row
  }
  if (state.status === 'invalid') {
    const box = el('div', 'notice warning')
    box.setAttribute('role', 'status')
    const row = el('div', 'action-buttons')
    row.append(
      marked(`reload:${id}`, button(HANDBACK_LABELS.reload, () => handlers.reload(), 'button secondary'), off),
      marked(`dismiss:${id}`, button(HANDBACK_LABELS.dismiss, () => handlers.dismiss(id), 'button secondary'), off)
    )
    box.append(el('strong', '', unreadableTitle(handback.actionTitle)), el('p', '', state.message), el('p', 'muted', HANDBACK_LABELS.invalidHint), row)
    return box
  }
  if (state.draft.kind !== 'pullRequestDraft' || !edited) return null
  return prCard(handback, state.draft, edited, itemId, off, handlers)
}

function prCard(handback: Handback, draft: PrDraft, kept: PrEdit, itemId: number, off: boolean, handlers: HandbackHandlers): HTMLElement {
  const { id } = handback
  // The card's own copy follows the typing, which the state takes in without a repaint.
  const edited: PrEdit = { ...kept, prs: kept.prs.map(fields => ({ ...fields })) }
  const places = handback.places ?? []
  const box = el('div', 'notice accent handback')
  const create = marked(`create:${id}`, button(HANDBACK_LABELS.create, () => handlers.create(id)), off)
  // Create counts and checks the ticked pull requests as the user types, without a repaint.
  const refresh = () => {
    const chosen = chosenPrs(edited, places)
    create.textContent = createPrsLabel(chosen?.length ?? 0)
    create.disabled = off || chosen === null || chosen.length === 0
  }
  box.append(el('strong', '', prDraftTitle(handback.actionTitle)), el('p', 'muted', fromWorkspace(handback.workspace.name)))
  const many = draft.pullRequests.length > 1 || draft.pullRequests[0]?.repo !== null
  draft.pullRequests.forEach((spec, index) => {
    const fields = edited.prs[index]
    if (fields) box.append(prFields({ id, index, itemId, spec, fields, place: places[index] ?? null, many, off, handlers, refresh }))
  })
  refresh()
  const row = el('div', 'action-buttons')
  row.append(create, marked(`dismiss:${id}`, button(HANDBACK_LABELS.dismiss, () => handlers.dismiss(id), 'button secondary'), off))
  box.append(row)
  return box
}

function prFields({ id, index, itemId, spec, fields, place, many, off, handlers, refresh }: {
  id: string
  index: number
  itemId: number
  spec: PrDraft['pullRequests'][number]
  fields: PrFields
  place: PrPlace | null
  many: boolean
  off: boolean
  handlers: HandbackHandlers
  refresh: () => void
}): HTMLElement {
  const key = `${id}:${index}`
  const created = place?.created ?? null
  const fixed = off || created !== null || place?.workspace === null
  const node = el('div', many ? 'handback-pr' : '')
  const change = (patch: PrChange) => {
    Object.assign(fields, patch)
    handlers.edit(id, index, patch)
    refresh()
  }
  if (many) {
    const head = el('label', 'check')
    const on = marked(`on:${key}`, el('input'), fixed)
    on.type = 'checkbox'
    on.checked = created === null && fields.on
    on.addEventListener('change', () => change({ on: on.checked }))
    head.append(on, el('strong', '', prRepoLine(place?.repo ?? spec.repo ?? '', place ? place.workspace : null)))
    node.append(head)
    if (created) {
      const done = el('div', 'action-buttons')
      done.append(el('span', 'muted', prCreatedLine(created.prId)), marked(`open:${key}`, button(HANDBACK_LABELS.openPr, () => handlers.open(created.url), 'button secondary')))
      node.append(done)
      return node
    }
  }
  const title = marked(`title:${key}`, el('input'), fixed)
  title.value = fields.title
  title.maxLength = TITLE_MAX
  const description = marked(`description:${key}`, el('textarea'), fixed)
  description.rows = many ? 5 : 8
  description.maxLength = DESCRIPTION_MAX
  description.value = fields.description
  const target = marked(`target:${key}`, el('input'), fixed)
  target.placeholder = 'main'
  target.value = fields.target
  const draftBox = marked(`draft:${key}`, el('input'), fixed)
  draftBox.type = 'checkbox'
  draftBox.checked = fields.draft
  const typed = () => change({ title: title.value, description: description.value, target: target.value })
  for (const input of [title, description, target]) input.addEventListener('input', typed)
  draftBox.addEventListener('change', () => change({ draft: draftBox.checked }))
  const check = el('label', 'check')
  check.append(draftBox, el('span', '', HANDBACK_LABELS.draft))
  node.append(
    field(HANDBACK_LABELS.title, title),
    field(HANDBACK_LABELS.description, description),
    field(HANDBACK_LABELS.target, target),
    check,
    el('p', 'muted', linksLine([...new Set([itemId, ...spec.workItems])]))
  )
  return node
}

function field(text: string, control: HTMLElement): HTMLElement {
  const label = el('label', 'field')
  label.append(el('span', 'muted', text), control)
  return label
}

function notice(tone: HandbackNotice['tone'], text: string): HTMLElement {
  const node = el('div', `notice ${tone}`)
  node.setAttribute('role', tone === 'danger' ? 'alert' : 'status')
  node.append(el('div', '', text))
  return node
}

function resultOf(shown: HandbackNotice, handlers: HandbackHandlers): HTMLElement {
  const node = notice(shown.tone, shown.text)
  const { url } = shown
  if (url) node.append(marked('open-pr', button(HANDBACK_LABELS.openPr, () => handlers.open(url), 'button secondary')))
  return node
}
