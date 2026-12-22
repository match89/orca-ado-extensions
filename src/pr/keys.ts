export type KeyAction = 'nextFile' | 'previousFile' | 'nextChange' | 'previousChange' | 'toggleViewed' | 'refresh'

const KEYS: Record<string, KeyAction> = {
  j: 'nextFile',
  k: 'previousFile',
  n: 'nextChange',
  p: 'previousChange',
  v: 'toggleViewed',
  r: 'refresh'
}

export const KEY_HELP = 'j / k next or previous file · n / p next or previous change · v viewed · r refresh'

export interface KeyEventLike {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  /** True when typing in a field, where the keys type text instead. */
  typing: boolean
}

export function keyAction(event: KeyEventLike): KeyAction | null {
  if (event.typing || event.metaKey || event.ctrlKey || event.altKey) return null
  return KEYS[event.key] ?? null
}
