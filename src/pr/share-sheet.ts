import { messageOf, OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import type { PrReview } from '../shared/reviews'
import { MAX_INTRO, MAX_SHARE_PEOPLE, TOO_MANY_PEOPLE } from '../shared/share/limits'
import { buildMessage, toMarkdown } from '../shared/share/message'
import { destinationsOf, everyoneChosen, identityOf, LINK_KINDS, LINK_TEXTS, linkUrls, NO_CHOICES, rememberedChoices, type Choices, type LinkKind, type Offers } from '../shared/share/plan'
import { prShareItem } from '../shared/share/pr-items'
import { PR_TEMPLATE, PR_VARS } from '../shared/share/template'
import type { Channel, Person, ShareRequest, ShareResult, SharePrefsView } from '../shared/share/types'
import type { Identity } from '../shared/types'
import { renderRich } from '../board/rich-text'
import { keepingFocus } from './threads-view'
import { button, el } from './view'

/** What the share sheet needs from Orca, so tests can stand in for it. */
export interface ShareHost {
  prefs(org: string): Promise<SharePrefsView>
  people(org: string, query: string, groups: boolean): Promise<Identity[]>
  send(request: ShareRequest): Promise<{ results: ShareResult[] }>
  openExternal(url: string): Promise<{ opened: boolean; reason?: string }>
  openUrl(url: string): void
}

export interface LinkResult {
  ok: boolean
  text: string
  reason?: string
  retry?: string
  waiting?: boolean
}

interface Search {
  query: string
  status: 'idle' | 'searching' | 'ready' | 'failed'
  results: Identity[]
  message?: string
  id: number
}

type PeopleList = 'chatPeople' | 'reviewerPeople'

interface Sheet {
  org: string
  review: PrReview
  prefs: { status: 'loading' } | { status: 'ready'; value: SharePrefsView } | { status: 'failed'; message: string }
  intro: string
  choices: Choices
  searches: Partial<Record<PeopleList, Search>>
  sending: boolean
  linkOpening: boolean
  sent: { results: ShareResult[]; error?: string } | null
  links: Partial<Record<LinkKind, LinkResult>>
}

export interface ShareSheet {
  node: HTMLElement
  open(org: string, review: PrReview): void
  close(): void
  isOpen(): boolean
}

const OFFERS: Offers = { email: false, reviewers: true }
const MAX_CHANNELS_SHOWN = 20
const MAX_RESULTS = 20
const MAX_SUGGESTIONS = 10
const MAX_RESULT_TEXT = 2000
const CHAT_HINT = "Orca asks before opening Teams. Tick 'Always allow' to skip this next time."
const LINK_BUTTONS: Record<LinkKind, string> = { chat: 'Open Teams chat', email: 'Open email' }
const LINK_TITLES: Record<LinkKind, string> = { chat: 'Message in Teams', email: 'Email' }

const clip = (text: string): string => (text.length > MAX_RESULT_TEXT ? `${text.slice(0, MAX_RESULT_TEXT)}…` : text)

/** Reviewers to suggest, leaving out the author. */
export function shareSuggestions(review: PrReview): Identity[] {
  const author = review.pr.createdBy.id.toLowerCase()
  const byId = new Map<string, Identity>()
  for (const reviewer of review.pr.reviewers) {
    if (reviewer.id.toLowerCase() !== author && !byId.has(reviewer.id)) {
      byId.set(reviewer.id, { id: reviewer.id, displayName: reviewer.name, uniqueName: reviewer.uniqueName, kind: reviewer.isGroup ? 'group' : 'user' })
    }
  }
  return [...byId.values()]
}

/** The message, its destinations and whether Share can go. */
export function sharePlanOf(sheet: Pick<Sheet, 'review' | 'intro' | 'choices'>, prefs: SharePrefsView) {
  const item = prShareItem(sheet.review.pr)
  const built = buildMessage({ template: prefs.template, fallback: PR_TEMPLATE, vars: PR_VARS, intro: sheet.intro, items: [item] })
  const destinations = destinationsOf(sheet.choices, prefs.channels.slice(0, MAX_CHANNELS_SHOWN), OFFERS)
  const ready = destinations.length > 0 && everyoneChosen(destinations)
  return { ...built, keys: [item.key], destinations, ready }
}

export function createShareSheet(host: ShareHost): ShareSheet {
  const node = el('div', 'share-backdrop')
  node.hidden = true
  let sheet: Sheet | null = null
  let runs = 0
  let searchIds = 0
  let chatHintShown = false
  let chatHint = false

  node.addEventListener('click', event => {
    if (event.target === node) close()
  })
  node.addEventListener('keydown', event => {
    if ((event as KeyboardEvent).key === 'Escape') {
      event.preventDefault()
      close()
    }
  })

  function open(org: string, review: PrReview): void {
    runs += 1
    sheet = { org, review, prefs: { status: 'loading' }, intro: '', choices: NO_CHOICES, searches: {}, sending: false, linkOpening: false, sent: null, links: {} }
    node.hidden = false
    paint()
    node.querySelector<HTMLElement>('[data-key="share-close"]')?.focus()
    void loadPrefs(runs)
  }

  function close(): void {
    runs += 1
    sheet = null
    node.hidden = true
    node.replaceChildren()
  }

  async function loadPrefs(run: number): Promise<void> {
    const current = sheet
    if (!current) return
    current.prefs = { status: 'loading' }
    paint()
    try {
      const value = await host.prefs(current.org)
      if (run !== runs) return
      current.choices = rememberedChoices(value, OFFERS)
      chatHint = !chatHintShown
      chatHintShown = true
      current.prefs = { status: 'ready', value }
    } catch (error) {
      if (run !== runs) return
      current.prefs = { status: 'failed', message: messageOf(error) }
    }
    paint()
  }

  function choose(patch: Partial<Choices>): void {
    if (!sheet) return
    sheet.choices = { ...sheet.choices, ...patch }
    paint()
  }

  const notOpened = (kind: LinkKind, url: string, reason?: string): LinkResult => ({ ok: false, text: LINK_TEXTS[kind].notOpened, retry: url, ...(reason ? { reason } : {}) })

  function openLink(kind: LinkKind, url: string): Promise<LinkResult> {
    let opening: Promise<{ opened: boolean; reason?: string }>
    try {
      opening = host.openExternal(url)
    } catch (error) {
      return Promise.resolve(notOpened(kind, url, messageOf(error)))
    }
    return opening.then(
      result => (result.opened ? { ok: true, text: LINK_TEXTS[kind].opened } : notOpened(kind, url, result.reason === 'consent-unavailable' ? OPEN_LINK_UNAVAILABLE : undefined)),
      error => notOpened(kind, url, messageOf(error))
    )
  }

  /** Runs inside the click, so the first link opens on the user's gesture. */
  function share(): void {
    const current = sheet
    if (!current || current.prefs.status !== 'ready' || current.sending) return
    const plan = sharePlanOf(current, current.prefs.value)
    if (!plan.ready) return
    const urls = linkUrls(plan.destinations, plan.message, '', current.prefs.value.tenantId)
    const held: Partial<Record<LinkKind, LinkResult>> = {}
    let opening: Promise<Partial<Record<LinkKind, LinkResult>>> | null = null
    for (const kind of LINK_KINDS) {
      const url = urls[kind]
      if (url === undefined) continue
      if (url === null) held[kind] = { ok: false, text: LINK_TEXTS[kind].tooLong }
      else if (!opening) opening = openLink(kind, url).then(result => ({ [kind]: result }))
      else held[kind] = { ...notOpened(kind, url), waiting: true }
    }
    const run = runs
    const request: ShareRequest = { org: current.org, kind: 'pr', keys: plan.keys, intro: current.intro, destinations: plan.destinations }
    const answered = host.send(request).then(
      ({ results }) => ({ results }),
      error => ({ results: [], error: messageOf(error) })
    )
    current.sending = true
    current.sent = null
    current.links = held
    paint()
    void Promise.all([
      answered.then(answer => {
        if (run === runs) current.sent = answer
      }),
      opening?.then(opened => {
        if (run !== runs) return
        current.links = { ...current.links, ...opened }
        paint()
      })
    ]).then(() => {
      if (run !== runs) return
      current.sending = false
      paint()
    })
  }

  function retryLink(kind: LinkKind): void {
    const current = sheet
    const url = current?.links[kind]?.retry
    if (!current || !url || current.linkOpening || current.sending) return
    const run = runs
    current.linkOpening = true
    const opening = openLink(kind, url)
    paint()
    void opening.then(result => {
      if (run !== runs) return
      current.links = { ...current.links, [kind]: result }
      current.linkOpening = false
      paint()
    })
  }

  async function find(list: PeopleList, groups: boolean): Promise<void> {
    const current = sheet
    const search = current?.searches[list]
    const query = search?.query.trim() ?? ''
    if (!current || !search || query === '') return
    const id = (searchIds += 1)
    current.searches[list] = { ...search, status: 'searching', id }
    paint()
    const land = (patch: Partial<Search>) => {
      const now = current.searches[list]
      if (sheet !== current || now?.id !== id) return
      current.searches[list] = { ...now, ...patch }
      paint()
    }
    try {
      land({ status: 'ready', results: await host.people(current.org, query, groups), message: undefined })
    } catch (error) {
      land({ status: 'failed', results: [], message: messageOf(error) })
    }
  }

  function checkbox(key: string, label: string, checked: boolean, change: (on: boolean) => void): HTMLElement {
    const row = el('label', 'share-check')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = checked
    box.dataset.key = key
    box.addEventListener('change', () => change(box.checked))
    row.append(box, el('span', '', label))
    return row
  }

  function picker(current: Sheet, list: PeopleList, label: string, groups: boolean, required: boolean): HTMLElement {
    const wrap = el('div', 'share-people')
    const people = current.choices[list]
    const search = current.searches[list] ?? { query: '', status: 'idle', results: [], id: 0 }
    const chosen = new Set(people.map(person => person.id))
    const full = people.length >= MAX_SHARE_PEOPLE
    const set = (next: Person[]) => choose({ [list]: next } as Partial<Choices>)
    const add = (identity: Identity) => {
      if (!full && !chosen.has(identity.id)) set([...people, { ...identityOf(identity), required: false }])
    }
    const offered = (identities: readonly Identity[], cap: number) =>
      identities.filter(identity => (groups || identity.kind === 'user') && !chosen.has(identity.id)).slice(0, cap)

    const row = el('div', 'share-search')
    const input = el('input', 'share-input')
    input.type = 'search'
    input.placeholder = 'Name or email'
    input.setAttribute('aria-label', label)
    input.value = search.query
    input.dataset.key = `search:${list}`
    input.addEventListener('input', () => {
      current.searches[list] = { ...(current.searches[list] ?? search), query: input.value }
    })
    input.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key === 'Enter') {
        event.preventDefault()
        void find(list, groups)
      }
    })
    const go = button(search.status === 'searching' ? 'Searching…' : 'Search', () => void find(list, groups), 'button secondary small')
    go.dataset.key = `find:${list}`
    if (search.status === 'searching') go.setAttribute('aria-disabled', 'true')
    row.append(input, go)
    wrap.append(row)
    if (search.status === 'failed') wrap.append(el('p', 'share-note danger', search.message ?? ''))
    if (search.status === 'ready' && search.results.length === 0) wrap.append(el('p', 'share-note', 'No one found.'))
    const offers = (title: string, identities: Identity[]) => {
      if (identities.length === 0) return
      const box = el('div', 'share-offers')
      box.setAttribute('role', 'group')
      box.setAttribute('aria-label', title)
      box.append(el('span', 'share-offers-title', title))
      for (const identity of identities) {
        const offer = button('', () => add(identity), 'share-offer')
        offer.dataset.key = `add:${list}:${identity.id}`
        offer.disabled = full
        offer.append(el('span', 'name', identity.displayName), el('span', 'unique', identity.uniqueName))
        box.append(offer)
      }
      wrap.append(box)
    }
    offers('Search results', offered(search.results, MAX_RESULTS))
    offers('Suggestions', offered(shareSuggestions(current.review), MAX_SUGGESTIONS))
    const chips = el('div', 'share-chosen')
    for (const person of people) {
      const chip = el('span', 'share-person')
      chip.append(el('span', 'name', person.displayName))
      if (required) {
        const toggle = checkbox(`required:${list}:${person.id}`, 'Required', person.required, on =>
          set(people.map(other => (other.id === person.id ? { ...other, required: on } : other)))
        )
        chip.append(toggle)
      }
      const remove = button('×', () => set(people.filter(other => other.id !== person.id)), 'share-remove')
      remove.setAttribute('aria-label', `Remove ${person.displayName}`)
      remove.dataset.key = `remove:${list}:${person.id}`
      chip.append(remove)
      chips.append(chip)
    }
    if (people.length > 0) wrap.append(chips)
    else wrap.append(el('p', 'share-note', 'Choose at least one person.'))
    if (full) wrap.append(el('p', 'share-note', TOO_MANY_PEOPLE))
    return wrap
  }

  function results(current: Sheet): HTMLElement | null {
    const box = el('div', 'share-results')
    box.setAttribute('role', 'status')
    const channels = current.prefs.status === 'ready' ? current.prefs.value.channels : []
    const titleOf = (destination: string): string => {
      if (destination === 'copy') return 'Copy as rich text'
      if (destination === 'reviewers') return 'Add as reviewers'
      const channel = channels.find(item => `channel:${item.id}` === destination)
      return channel ? `Post to ${channel.name}` : destination
    }
    const callout = (tone: string, title: string, ...children: (Node | string)[]) => {
      const node = el('div', `share-result ${tone}`)
      node.append(el('strong', '', title), ...children)
      box.append(node)
    }
    if (current.sent?.error) callout('danger', 'Share failed', el('p', '', current.sent.error))
    for (const result of current.sent?.results ?? []) {
      const extra: HTMLElement[] = [el('p', '', clip(result.text))]
      if (result.plain) {
        const plain = el('textarea', 'share-plain')
        plain.readOnly = true
        plain.value = result.plain
        plain.setAttribute('aria-label', 'Copy this text instead')
        extra.push(plain)
      }
      callout(result.ok ? 'success' : 'danger', titleOf(result.destination), ...extra)
    }
    for (const kind of LINK_KINDS) {
      const result = current.links[kind]
      if (!result) continue
      const extra: HTMLElement[] = [el('p', '', result.text)]
      if (result.reason) extra.push(el('p', 'share-note', result.reason))
      if (result.retry) {
        const retry = button(LINK_BUTTONS[kind], () => retryLink(kind), 'button secondary small')
        retry.dataset.key = `retry:${kind}`
        if (current.linkOpening || current.sending) retry.setAttribute('aria-disabled', 'true')
        extra.push(retry)
      }
      callout(result.ok ? 'success' : result.waiting ? 'neutral' : 'danger', LINK_TITLES[kind], ...extra)
    }
    return box.children.length > 0 ? box : null
  }

  function form(current: Sheet, prefs: SharePrefsView): HTMLElement[] {
    const plan = sharePlanOf(current, prefs)
    const parts: HTMLElement[] = []
    const introLabel = el('label', 'share-field')
    introLabel.append(el('span', 'share-label', 'Intro (optional)'))
    const intro = el('textarea', 'share-intro')
    intro.maxLength = MAX_INTRO
    intro.value = current.intro
    intro.dataset.key = 'share-intro'
    intro.rows = 3
    intro.addEventListener('input', () => {
      current.intro = intro.value
      repaintPreview()
    })
    introLabel.append(intro)
    parts.push(introLabel)

    const preview = el('div', 'share-preview')
    preview.dataset.role = 'preview'
    const fillPreview = () => {
      const next = sharePlanOf(current, prefs)
      preview.replaceChildren(el('span', 'share-label', 'Preview'))
      if (next.warning) preview.append(el('p', 'share-note warning', next.warning))
      const text = el('div', 'share-message')
      text.append(renderRich(toMarkdown(next.message), host.openUrl))
      preview.append(text)
    }
    const repaintPreview = fillPreview
    fillPreview()
    parts.push(preview)

    const where = el('fieldset', 'share-destinations')
    where.append(el('legend', 'share-label', 'Send to'))
    const chosen = current.choices
    where.append(checkbox('dest:copy', 'Copy as rich text', chosen.copy, copy => choose({ copy })))
    for (const channel of prefs.channels.slice(0, MAX_CHANNELS_SHOWN) as Channel[]) {
      where.append(
        checkbox(`dest:channel:${channel.id}`, `Post to ${channel.name}`, chosen.channels.includes(channel.id), on =>
          choose({ channels: [...chosen.channels.filter(id => id !== channel.id), ...(on ? [channel.id] : [])] })
        )
      )
    }
    where.append(checkbox('dest:chat', 'Message in Teams', chosen.chat, chat => choose({ chat })))
    if (chatHint) where.append(el('p', 'share-note', CHAT_HINT))
    if (chosen.chat) where.append(picker(current, 'chatPeople', 'Find people', false, false))
    where.append(checkbox('dest:reviewers', 'Add as reviewers', chosen.reviewers, reviewers => choose({ reviewers })))
    if (chosen.reviewers) where.append(picker(current, 'reviewerPeople', 'Find people or groups', true, true))
    if (prefs.channels.length === 0) where.append(el('p', 'share-note', 'Add Teams channels from the Azure DevOps panel → Share → Manage channels.'))
    parts.push(where)

    const go = button(current.sending ? 'Sharing…' : 'Share', share, 'button')
    go.dataset.key = 'share-send'
    if (!plan.ready || current.sending) go.setAttribute('aria-disabled', 'true')
    const actions = el('div', 'share-actions')
    actions.append(go)
    parts.push(actions)
    const shown = results(current)
    if (shown) parts.push(shown)
    return parts
  }

  function paint(): void {
    const current = sheet
    if (!current) return
    keepingFocus(node, () => {
      const dialog = el('div', 'share-sheet')
      dialog.setAttribute('role', 'dialog')
      dialog.setAttribute('aria-modal', 'true')
      dialog.setAttribute('aria-label', 'Share pull request')
      const head = el('div', 'share-head')
      const closer = button('×', close, 'share-close')
      closer.dataset.key = 'share-close'
      closer.setAttribute('aria-label', 'Close')
      head.append(el('h2', '', 'Share pull request'), closer)
      dialog.append(head, el('p', 'share-subject', `Pull Request ${current.review.pr.prId} → ${current.review.pr.target}`))
      if (current.prefs.status === 'loading') dialog.append(el('p', 'share-note', 'Loading share options…'))
      else if (current.prefs.status === 'failed') {
        const retry = button('Try again', () => void loadPrefs(runs), 'button secondary small')
        retry.dataset.key = 'share-retry'
        const failed = el('div', 'share-result danger')
        failed.append(el('p', '', current.prefs.message), retry)
        dialog.append(failed)
      } else dialog.append(...form(current, current.prefs.value))
      node.replaceChildren(dialog)
    })
    const lost = document.activeElement === null || document.activeElement === document.body
    if (lost) node.querySelector<HTMLElement>('[data-key="share-close"]')?.focus()
  }

  return { node, open, close, isOpen: () => sheet !== null }
}
