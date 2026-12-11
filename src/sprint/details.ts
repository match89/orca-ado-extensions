import { messageOf } from '../shared/messages'
import type { SprintItemChanges, SprintItemDetail } from '../shared/sprints'
import type { Assignee } from '../shared/work'
import { renderRich } from '../board/rich-text'
import type { SprintRef } from './ref'
import { typeIcon } from './type-icon'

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

function field(label: string, control: HTMLElement): HTMLElement {
  const wrap = el('label', 'field')
  wrap.append(el('span', 'muted', label), control)
  return wrap
}

const NONE = ''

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
  if (form.tags.trim() !== before.tags.trim()) changes.tags = form.tags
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

  const close = () => {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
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
  const openLink = button('Open in Azure DevOps', 'icon', () => host.openExternal(fallbackUrl))

  dialog.append(el('p', 'muted', `Loading #${id}…`), footer(openLink, button('Close', 'icon', close)))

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
    const tags = el('input')
    tags.value = detail.tags
    tags.placeholder = 'Tag1; Tag2'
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
          tags: tags.value,
          texts: Object.fromEntries(Object.entries(texts).map(([ref, area]) => [ref, area.value])),
          numbers: Object.fromEntries(Object.entries(numbers).map(([ref, input]) => [ref, input.value]))
        },
        members
      )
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
    const grid = el('div', 'fields')
    grid.append(field('State', state), field('Assigned to', who), ...detail.numbers.map(entry => field(entry.label, numbers[entry.ref])), field('Tags', tags))
    const heading = el('div', 'meta')
    heading.classList.add('heading')
    heading.append(typeIcon(detail.type), el('span', '', `${detail.type} #${detail.id}`))
    const parts: HTMLElement[] = [heading, field('Title', title), grid]
    parts.unshift(alert)
    for (const entry of detail.texts) parts.push(markdownField(entry.label, texts[entry.ref], host.openExternal))
    if (detail.texts.length > 0) parts.push(el('p', 'muted small', 'Text fields use markdown. Saving one converts it back to HTML, so formatting beyond markdown in an edited field is lost.'))
    parts.push(footer(openLink, button('Cancel', 'icon', close), save))
    dialog.replaceChildren(...parts)
    title.focus()
  }

  orca.plugin.request('sprint.item', { org: ref.org, projectId: ref.projectId, id }).then(
    detail => {
      if (overlay.isConnected) render(detail)
    },
    error => {
      if (overlay.isConnected) dialog.replaceChildren(el('p', 'banner', messageOf(error)), footer(openLink, button('Close', 'icon', close)))
    }
  )
}
