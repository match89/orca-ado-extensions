import { startControl } from './start'

const painted = new WeakMap<HTMLElement, string>()
const stateKeys = new WeakMap<object, number>()
let stateSerial = 0

/** A number per state object, for repainting only when a controller replaced its state. */
export function stateKey(state: object): number {
  const known = stateKeys.get(state)
  if (known !== undefined) return known
  stateKeys.set(state, ++stateSerial)
  return stateSerial
}

/** Rebuilds a slot when its key changes, and gives focus back to the control that had it. */
export function paintSlot(slot: HTMLElement, key: string, build: () => (HTMLElement | null)[]): void {
  if (painted.get(slot) === key) return
  const active = document.activeElement as HTMLElement | null
  const act = active?.dataset?.act
  const start = active?.dataset?.start
  slot.replaceChildren(...build().filter((node): node is HTMLElement => node !== null))
  painted.set(slot, key)
  let control: HTMLElement | null = null
  if (act !== undefined) control = controlOf(slot, act)
  else if (start !== undefined) control = startControl(slot, start) ?? (start === 'change' ? startControl(slot, 'repo') : null)
  if (control && control !== document.activeElement) control.focus()
}

/** The control in `root` marked with `data-act="key"`. */
export function controlOf(root: Element, key: string): HTMLElement | null {
  const pending = [...root.children]
  for (let node = pending.pop(); node; node = pending.pop()) {
    if ((node as HTMLElement).dataset?.act === key) return node as HTMLElement
    pending.push(...node.children)
  }
  return null
}

/** Marks a control so focus can find it again after a repaint. */
export function marked<T extends HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(key: string, node: T, disabled = false): T {
  node.dataset.act = key
  node.disabled = disabled
  return node
}
