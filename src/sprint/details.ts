import { messageOf } from '../shared/messages'
import type { SprintItemChanges, SprintItemDetail } from '../shared/sprints'
import type { Assignee } from '../shared/work'
import { icon, openIcon, type IconName } from '../board/icons'
import { itemRequests } from '../board/item-requests'
import { renderRich } from '../board/rich-text'
import type { SprintRef } from './ref'
import { typeIcon } from './type-icon'
import { workSection, type WorkSection } from './work-section'

export interface DetailsHost {
  ref(): SprintRef | null
  members(): Assignee[]
  openExternal(url: string): void
  saved(detail: SprintItemDetail): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const OPEN_IN_ADO = 'Open in Azure DevOps'

function iconButton(label: string, name: IconName, onPress: () => void): HTMLButtonElement {
  const node = el('button', 'icon-button')
  node.type = 'button'
  node.title = label
  node.setAttribute('aria-label', label)
  node.append(icon(name))
  node.addEventListener('click', onPress)
  return node
}

function field(label: string, control: HTMLElement): HTMLElement {
  const wrap = el('label', 'field')
  wrap.append(el('span', 'muted', label), control)
  return wrap
}

const NONE = ''

export function splitTags(text: string): string[] {
  const tags: string[] = []
  for (const raw of text.split(';')) {
    const tag = raw.trim()
    if (tag && !tags.some(each => each.toLowerCase() === tag.toLowerCase())) tags.push(tag)
  }
  return tags
}

// Pills with × to remove and + to type new ones; several can be typed at once, separated by `;`.
function tagEditor(initial: string): { node: HTMLElement; value: () => string } {
  let tags = splitTags(initial)
  const list = el('div', 'tag-list')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', 'Tags')
  const input = el('input', 'tag-input')
  input.setAttribute('aria-label', 'New tag')
  input.placeholder = 'Tag'
  input.hidden = true
  const add = el('button', 'tag-add', '+')
  add.type = 'button'
  add.title = 'Add tag'
  add.setAttribute('aria-label', 'Add tag')
  const draw = () => {
    const pills = tags.map(tag => {
      const pill = el('span', 'pill tag', tag)
      const remove = el('button', 'tag-remove', '×')
      remove.type = 'button'
      remove.title = `Remove ${tag}`
      remove.setAttribute('aria-label', `Remove tag ${tag}`)
      remove.addEventListener('click', () => {
        tags = tags.filter(each => each !== tag)
        draw()
        add.focus()
      })
      pill.append(remove)
      return pill
    })
    list.replaceChildren(...pills, input, add)
  }
  const close = (keep: boolean) => {
    if (input.hidden) return
    const typed = input.value
    input.hidden = true
    input.value = ''
    add.hidden = false
    if (keep) tags = splitTags([...tags, typed].join(';'))
    draw()
  }
  add.addEventListener('click', () => {
    add.hidden = true
    input.hidden = false
    input.focus()
  })
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    // Escape here cancels the tag, not the whole dialog.
    event.stopPropagation()
    close(event.key === 'Enter')
    add.focus()
  })
  input.addEventListener('blur', () => close(true))
  draw()
  return { node: list, value: () => tags.join('; ') }
}

// Shows rendered markdown, with a switch to the textarea that holds the source.
function markdownField(label: string, area: HTMLTextAreaElement, open: (url: string) => void): HTMLElement {
  const wrap = el('div', 'field')
  const head = el('div', 'field-head')
  const modes = el('div', 'segmented')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', `${label} mode`)
  const preview = el('div', 'preview rich')
  const buttons = (['View', 'Edit'] as const).map(name => {
    const button = el('button', '', name)
    button.type = 'button'
    return button
  })
  const show = (editing: boolean) => {
    area.hidden = !editing
    preview.hidden = editing
    buttons[0].setAttribute('aria-pressed', String(!editing))
    buttons[1].setAttribute('aria-pressed', String(editing))
    if (editing) area.focus()
    else {
      preview.replaceChildren(area.value.trim() === '' ? el('p', 'empty', `No ${label.toLowerCase()} yet. Switch to Edit to add one.`) : renderRich(area.value, open))
    }
  }
  buttons[0].addEventListener('click', () => show(false))
  buttons[1].addEventListener('click', () => show(true))
  preview.addEventListener('dblclick', () => show(true))
  modes.append(...buttons)
  head.append(el('span', 'muted', label), modes)
  wrap.append(head, preview, area)
  show(false)
  return wrap
}

export function changesOf(before: SprintItemDetail, form: {
  title: string
  state: string
  assignee: string
  tags: string
  texts: Record<string, string>
  numbers: Record<string, string>
}, members: Assignee[]): SprintItemChanges {
  const changes: SprintItemChanges = {}
  if (form.title !== before.title) changes.title = form.title
  if (form.state !== before.state) changes.state = form.state
  if ((before.assignee?.uniqueName ?? NONE) !== form.assignee) {
    changes.assignee = form.assignee === NONE ? null : (members.find(member => member.uniqueName === form.assignee) ?? null)
  }
  if (splitTags(form.tags).join(';') !== splitTags(before.tags).join(';')) changes.tags = form.tags
  const texts = before.texts.filter(entry => form.texts[entry.ref] !== entry.text)
  if (texts.length > 0) changes.texts = Object.fromEntries(texts.map(entry => [entry.ref, form.texts[entry.ref]]))
  const numbers = before.numbers.flatMap(entry => {
    const raw = form.numbers[entry.ref].trim()
    const value = raw === '' ? null : Number(raw)
    return value === entry.value || Number.isNaN(value) ? [] : [[entry.ref, value] as const]
  })
  if (numbers.length > 0) changes.numbers = Object.fromEntries(numbers)
  return changes
}

export function showDetails(host: DetailsHost, id: number, fallbackUrl: string): void {
  const ref = host.ref()
  if (!ref) return
  const overlay = el('div', 'overlay')
  const dialog = el('div', 'dialog')
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', `Work item ${id}`)
  overlay.append(dialog)
  document.body.append(overlay)

  let work: WorkSection | null = null
  // Whether the shown copy has unsaved edits; a newer read replaces it only when it has none.
  let edited = () => false
  const listening = [
    orca.plugin.on('sprint.itemChanged', change => {
      if (change.org !== ref.org || change.id !== id || edited()) return
      orca.plugin.request('sprint.item', { org: ref.org, projectId: ref.projectId, id }).then(
        detail => {
          if (overlay.isConnected && !edited()) render(detail)
        },
        () => {}
      )
    }),
    orca.plugin.on('work.workspaceReady', event => work?.work.start.workspaceReady(event)),
    orca.plugin.on('work.agentWorking', event => work?.work.start.agentWorking(event)),
    orca.plugin.on('work.siblingsChanged', event => work?.work.start.siblingsChanged(event)),
    orca.plugin.on('actions.handbackChanged', target => work?.work.handback.changed(target)),
  ]
  const close = () => {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
    work?.dispose()
    work = null
    for (const each of listening) each.dispose()
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close()
  }
  document.addEventListener('keydown', onKey)
  overlay.addEventListener('mousedown', event => {
    if (event.target === overlay) close()
  })

  const footer = (...buttons: HTMLElement[]) => {
    const bar = el('div', 'dialog-actions')
    bar.append(...buttons)
    return bar
  }
  const button = (label: string, className: string, onPress: () => void) => {
    const node = el('button', className, label)
    node.type = 'button'
    node.addEventListener('click', onPress)
    return node
  }
  // Same icons, in the same place, as the board's item panel.
  const chrome = (url: string, ...before: HTMLElement[]) => {
    const row = el('div', 'dialog-chrome')
    const icons = el('div', 'dialog-icons')
    icons.append(openIcon(url, OPEN_IN_ADO, host.openExternal), iconButton('Close', 'close', close))
    row.append(...before, icons)
    return row
  }
  const pending = (message: HTMLElement) => {
    const top = el('div', 'dialog-top')
    top.append(el('div', 'meta heading', `#${id}`), chrome(fallbackUrl))
    dialog.replaceChildren(top, message)
  }

  pending(el('p', 'muted', `Loading #${id}…`))

  const render = (detail: SprintItemDetail) => {
    const members = [...host.members()]
    if (detail.assignee && !members.some(member => member.uniqueName === detail.assignee?.uniqueName)) members.unshift(detail.assignee)
    const title = el('input')
    title.value = detail.title
    title.setAttribute('aria-label', 'Title')
    const state = el('select')
    state.append(...detail.states.map(name => new Option(name, name)))
    state.value = detail.state
    const who = el('select')
    who.append(new Option('Unassigned', NONE), ...members.map(member => new Option(member.displayName, member.uniqueName)))
    who.value = detail.assignee?.uniqueName ?? NONE
    const tags = tagEditor(detail.tags)
    const numbers = Object.fromEntries(
      detail.numbers.map(entry => {
        const input = el('input')
        input.type = 'number'
        input.step = 'any'
        input.value = entry.value === null ? '' : String(entry.value)
        return [entry.ref, input]
      })
    )
    const texts = Object.fromEntries(
      detail.texts.map(entry => {
        const area = el('textarea')
        area.rows = 7
        area.value = entry.text
        return [entry.ref, area]
      })
    )
    const read = () =>
      changesOf(
        detail,
        {
          title: title.value,
          state: state.value,
          assignee: who.value,
          tags: tags.value(),
          texts: Object.fromEntries(Object.entries(texts).map(([ref, area]) => [ref, area.value])),
          numbers: Object.fromEntries(Object.entries(numbers).map(([ref, input]) => [ref, input.value]))
        },
        members
      )
    edited = () => Object.keys(read()).length > 0
    const alert = el('p', 'banner')
    alert.setAttribute('role', 'alert')
    alert.hidden = true
    const save = button('Save', 'button', () => void submit())
    const submit = async () => {
      const changes = read()
      if (Object.keys(changes).length === 0) return close()
      save.disabled = true
      save.textContent = 'Saving…'
      try {
        const next = await orca.plugin.request('sprint.save', { org: ref.org, projectId: ref.projectId, id: detail.id, rev: detail.rev, changes })
        host.saved(next)
        close()
      } catch (error) {
        save.disabled = false
        save.textContent = 'Save'
        alert.textContent = messageOf(error)
        alert.hidden = false
      }
    }
    title.className = 'title-input'
    const heading = el('div', 'meta')
    heading.classList.add('heading')
    heading.append(typeIcon(detail.type), el('span', '', `${detail.type} #${detail.id}`))
    const top = el('div', 'dialog-top')
    top.append(heading, chrome(detail.url || fallbackUrl, tags.node))
    const head = el('div', 'dialog-head')
    head.append(alert, top, title)
    const main = el('div', 'dialog-main')
    for (const entry of detail.texts) main.append(markdownField(entry.label, texts[entry.ref], host.openExternal))
    if (detail.texts.length > 0) main.append(el('p', 'muted small', 'Text fields use markdown. Saving one converts it back to HTML, so formatting beyond markdown in an edited field is lost.'))
    const side = el('div', 'dialog-side')
    side.append(field('State', state), field('Assigned to', who), ...detail.numbers.map(entry => field(entry.label, numbers[entry.ref])))
    work?.dispose()
    work = workSection({ org: ref.org, itemId: detail.id, url: detail.url || fallbackUrl, requests: itemRequests(), timers: globalThis, open: host.openExternal })
    side.append(work.node)
    const body = el('div', 'dialog-body')
    body.append(main, side)
    dialog.replaceChildren(head, body, footer(button('Cancel', 'icon', close), save))
    title.focus()
  }

  orca.plugin.request('sprint.item', { org: ref.org, projectId: ref.projectId, id }).then(
    detail => {
      if (overlay.isConnected) render(detail)
    },
    error => {
      if (overlay.isConnected) pending(el('p', 'banner', messageOf(error)))
    }
  )
}
