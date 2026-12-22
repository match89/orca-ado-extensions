import { assert, test } from 'orca/testing'
import { keyAction, type KeyEventLike } from './keys'

const press = (key: string, over: Partial<KeyEventLike> = {}): KeyEventLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, typing: false, ...over })

test('j, k, n, p, v and r map to their actions', () => {
  assert.deepEqual(['j', 'k', 'n', 'p', 'v', 'r'].map(key => keyAction(press(key))), ['nextFile', 'previousFile', 'nextChange', 'previousChange', 'toggleViewed', 'refresh'])
})

test('keys do nothing while typing, with a modifier, or when unknown', () => {
  for (const over of [{ typing: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }]) assert.equal(keyAction(press('j', over)), null, JSON.stringify(over))
  for (const key of ['x', 'J', 'Enter']) assert.equal(keyAction(press(key)), null, key)
})
