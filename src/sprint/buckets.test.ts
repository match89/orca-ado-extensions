import { assert, test } from 'orca/testing'
import type { SprintItem, WorkChange } from '../shared/sprints'
import { find, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { isBucket, parseHours, splitBuckets, taskHours } from './buckets'
import { bucketChip, hoursControl } from './hours'

const task = (id: number, title: string, parentId: number | null = null, remaining: number | null = null): SprintItem => ({
  id, rev: 1, type: 'Task', title, state: 'To Do', assignedTo: null, parentId, remaining, url: ''
})
const story = (id: number): SprintItem => ({ ...task(id, `Story ${id}`), type: 'Product Backlog Item' })
const fake = (node: HTMLElement) => node as unknown as FakeNode
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('a bucket is a task with "bucket" anywhere in its title, in any case', () => {
  assert.equal(isBucket(task(1, 'AI bucket [21 HRS]')), true)
  assert.equal(isBucket(task(1, 'Unplanned Bucket')), true)
  assert.equal(isBucket(task(1, 'Fix login')), false)
  assert.equal(isBucket({ type: 'Product Backlog Item', title: 'Bucket list' }), false)
})

test('buckets go under their parent when it is in the sprint, else into the loose strip, and leave the work', () => {
  const split = splitBuckets([story(1), task(2, 'Bucket', 1), task(3, 'AI bucket'), task(4, 'Bucket', 99), task(5, 'Code', 1)])
  assert.deepEqual(split.loose.map(item => item.id), [3, 4])
  assert.deepEqual([...split.byParent].map(([parent, list]) => [parent, list.map(item => item.id)]), [[1, [2]]])
  assert.deepEqual(split.work.map(item => item.id), [1, 5])
})

test('task hours add up the remaining work of tasks only, without buckets', () => {
  assert.equal(taskHours([story(1), task(2, 'A', 1, 1.5), task(3, 'B', 1, null), task(4, 'Bucket', 1, 40), { ...story(5), remaining: 8 }]), 1.5)
  assert.equal(taskHours([task(3, 'B', 1, null), task(4, 'Bucket', 1, 40)]), null)
})

test('typed hours accept a decimal comma and blank for none, and reject anything else', () => {
  assert.equal(parseHours(' 1,5 '), 1.5)
  assert.equal(parseHours(''), null)
  for (const text of ['abc', '-1', '1e3', '10001', '2h']) assert.equal(parseHours(text), undefined, text)
})

function editor(remaining: number | null) {
  const calls: WorkChange[] = []
  const control = fake(hoursControl({ id: 7, remaining }, async (_id, change) => void calls.push(change)))
  const parent = fake(document.createElement('div'))
  ;(parent as unknown as HTMLElement).append(control as unknown as HTMLElement)
  const seen: string[] = []
  for (const type of ['pointerdown', 'click', 'keydown']) parent.listeners.set(type, [() => seen.push(type)])
  fire(find(control, node => node.tagName === 'button')!, 'click')
  const input = find(control, node => node.tagName === 'input')!
  return { calls, control, input, seen }
}

test('clicking the hours edits them in place; Enter saves the typed value and the card never sees the press', () =>
  withFakeDom(async () => {
    const { calls, input, seen } = editor(4)
    assert.equal(input.value, '4')
    fire(input, 'pointerdown')
    input.value = '2,5'
    fire(input, 'keydown', { key: 'Enter' })
    await settle()
    assert.deepEqual(calls, [{ set: 2.5 }])
    assert.deepEqual(seen, [])
  }))

test('Escape and an unchanged value save nothing; an invalid value stays open and is marked', () =>
  withFakeDom(async () => {
    const escaped = editor(4)
    escaped.input.value = '9'
    fire(escaped.input, 'keydown', { key: 'Escape' })
    assert.equal(textOf(escaped.control), '4 h')
    const same = editor(null)
    fire(same.input, 'blur')
    const invalid = editor(4)
    invalid.input.value = 'lots'
    fire(invalid.input, 'keydown', { key: 'Enter' })
    await settle()
    assert.deepEqual([...escaped.calls, ...same.calls, ...invalid.calls], [])
    assert.equal(invalid.input.className, 'hours-input invalid')
  }))

test('a bucket chip shows what is left, dims when done, and opens without reaching the lane under it', () =>
  withFakeDom(() => {
    let opened = 0
    const chip = fake(bucketChip(task(3, 'AI bucket', null, 12), true, () => opened++))
    const lane = fake(document.createElement('div'))
    ;(lane as unknown as HTMLElement).append(chip as unknown as HTMLElement)
    let reached = 0
    lane.listeners.set('click', [() => reached++])
    fire(chip, 'click')
    assert.equal(opened, 1)
    assert.equal(reached, 0)
    assert.equal(chip.className, 'bucket done')
    assert.equal(textOf(chip), 'AI bucket12 h')
  }))
