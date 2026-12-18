import { messageOf } from '../shared/messages'
import type { SprintItem, WorkChange } from '../shared/sprints'
import { icon } from '../board/icons'
import { hoursText, parseHours } from './buckets'
import { typeIcon } from './type-icon'

/** Changes an item's Remaining Work; rejects with the reason it couldn't. */
export type ChangeWork = (id: number, change: WorkChange) => Promise<void>

export const HOURS_INVALID = 'Type hours as a number, such as 2 or 1.5.'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

// A press on these controls neither drags the card nor opens the item under them.
function contain(node: HTMLElement): void {
  for (const type of ['pointerdown', 'click', 'keydown'] as const) node.addEventListener(type, event => event.stopPropagation())
}

/** A task's remaining hours; a click edits them in place, Enter or leaving the field saves, Escape cancels. */
export function hoursControl(item: Pick<SprintItem, 'id' | 'remaining'>, change: ChangeWork): HTMLElement {
  const wrap = el('span', 'hours')
  const show = () => {
    const button = el('button', item.remaining === null ? 'hours-button unset' : 'hours-button', hoursText(item.remaining))
    button.type = 'button'
    button.title = 'Remaining work. Click to change it.'
    button.setAttribute('aria-label', `Remaining work on #${item.id}: ${item.remaining === null ? 'not set' : hoursText(item.remaining)}. Change`)
    button.addEventListener('click', edit)
    wrap.replaceChildren(button)
  }
  const edit = () => {
    const input = el('input', 'hours-input')
    input.type = 'text'
    input.inputMode = 'decimal'
    input.value = item.remaining === null ? '' : String(item.remaining)
    input.setAttribute('aria-label', `Remaining work on #${item.id}, in hours`)
    let settled = false
    const finish = async (save: boolean, leaving: boolean) => {
      if (settled) return
      const hours = save ? parseHours(input.value) : item.remaining
      if (hours === undefined) {
        if (leaving) return show()
        input.classList.add('invalid')
        input.title = HOURS_INVALID
        return
      }
      settled = true
      if (hours === item.remaining) return show()
      input.disabled = true
      await change(item.id, { set: hours }).catch(() => show())
    }
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') void finish(true, false)
      else if (event.key === 'Escape') {
        event.preventDefault()
        void finish(false, false)
      }
    })
    input.addEventListener('blur', () => void finish(true, true))
    wrap.replaceChildren(input)
    input.focus()
    input.select()
  }
  contain(wrap)
  show()
  return wrap
}

/** A bucket as a chip: its title and the hours left; `done` dims it. */
export function bucketChip(bucket: SprintItem, done: boolean, open: () => void): HTMLButtonElement {
  const chip = el('button', done ? 'bucket done' : 'bucket')
  chip.type = 'button'
  chip.dataset.id = String(bucket.id)
  chip.title = `#${bucket.id} · ${bucket.state}`
  chip.setAttribute('aria-label', `${bucket.title}: ${bucket.remaining === null ? 'no hours set' : `${hoursText(bucket.remaining)} left`}${done ? `, ${bucket.state}` : ''}`)
  chip.append(el('span', 'bucket-name', bucket.title), el('span', 'bucket-hours', hoursText(bucket.remaining)))
  contain(chip)
  chip.addEventListener('click', open)
  return chip
}

export interface BucketHost {
  change: ChangeWork
  details(bucket: SprintItem): void
}

/** A small dialog to deduct hours from a bucket, or set what is left. */
export function showBucket(bucket: SprintItem, host: BucketHost): void {
  const overlay = el('div', 'overlay')
  const dialog = el('div', 'dialog bucket-dialog')
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', bucket.title)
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

  const alert = el('p', 'banner')
  alert.setAttribute('role', 'alert')
  alert.hidden = true
  const fail = (message: string) => {
    alert.textContent = message
    alert.hidden = false
  }
  const form = (label: string, action: string, className: string, value: string, run: (text: string) => WorkChange | null) => {
    const node = el('form', 'bucket-form')
    const input = el('input')
    input.type = 'text'
    input.inputMode = 'decimal'
    input.value = value
    input.setAttribute('aria-label', label)
    const submit = el('button', className, action)
    submit.type = 'submit'
    const field = el('label', 'field')
    field.append(el('span', 'muted', label), input)
    node.append(field, submit)
    node.addEventListener('submit', event => {
      event.preventDefault()
      const change = run(input.value)
      if (!change) return fail(HOURS_INVALID)
      submit.disabled = true
      host.change(bucket.id, change).then(close, error => {
        submit.disabled = false
        fail(messageOf(error))
      })
    })
    return { node, input }
  }
  const deduct = form('Deduct hours', 'Deduct', 'button', '', text => {
    const hours = parseHours(text)
    return typeof hours === 'number' && hours > 0 ? { deduct: hours } : null
  })
  const set = form('Set remaining to', 'Set', 'icon', bucket.remaining === null ? '' : String(bucket.remaining), text => {
    const hours = parseHours(text)
    return hours === undefined ? null : { set: hours }
  })

  const top = el('div', 'dialog-top')
  const heading = el('div', 'meta heading')
  heading.append(typeIcon(bucket.type), el('span', '', `#${bucket.id}`), el('span', 'pill', bucket.state))
  const closeButton = el('button', 'icon-button')
  closeButton.type = 'button'
  closeButton.title = 'Close'
  closeButton.setAttribute('aria-label', 'Close')
  closeButton.append(icon('close'))
  closeButton.addEventListener('click', close)
  top.append(heading, closeButton)
  const left = el('p', 'bucket-left', bucket.remaining === null ? 'No hours set' : `${hoursText(bucket.remaining)} left`)
  const open = el('button', 'icon', 'Open item')
  open.type = 'button'
  open.addEventListener('click', () => {
    close()
    host.details(bucket)
  })
  const actions = el('div', 'bucket-actions')
  actions.append(open)
  dialog.append(top, el('h3', 'bucket-title', bucket.title), left, alert, deduct.node, set.node, actions)
  deduct.input.focus()
}
