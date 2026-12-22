import { assert, test } from 'orca/testing'
import { createPrMemory, KEEP_MS, MAX_KEPT, memoKey } from './tab-memory'

const DAY = 24 * 60 * 60_000

function storeOf(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial))
  const writes: string[] = []
  return {
    data,
    writes,
    store: {
      get: async (key: string) => (data.has(key) ? structuredClone(data.get(key)) : null),
      set: async (key: string, value: never) => {
        writes.push(key)
        data.set(key, structuredClone(value))
      },
      delete: async (key: string) => {
        data.delete(key)
      },
      keys: async () => [...data.keys()]
    }
  }
}

function fakeTimers() {
  const pending = new Map<number, { run: () => void; ms: number }>()
  let next = 0
  return {
    pending,
    fire: () => {
      const due = [...pending.values()]
      pending.clear()
      for (const timer of due) timer.run()
    },
    timers: {
      setTimeout: ((run: () => void, ms: number) => {
        next += 1
        pending.set(next, { run, ms })
        return next
      }) as unknown as typeof setTimeout,
      clearTimeout: ((id: number) => {
        pending.delete(id)
      }) as unknown as typeof clearTimeout
    }
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('pr memory: a reopened pull request gets back its section, written once after a pause', async () => {
  const { store, data, writes } = storeOf()
  const clock = fakeTimers()
  const key = memoKey('contoso', 4110)
  assert.equal(key, 'prTab:contoso:4110')
  const memory = createPrMemory(store, { now: () => 5, timers: clock.timers })
  memory.remember(key, { section: 'files' })
  memory.remember(key, { section: 'comments' })
  assert.deepEqual(await memory.recall(key), { section: 'comments' }, 'a pending change is recalled before it is written')
  assert.deepEqual([...clock.pending.values()].map(timer => timer.ms), [400])
  assert.deepEqual(writes, [])
  clock.fire()
  await settle()
  assert.deepEqual(writes, [key])
  assert.deepEqual(data.get(key), { section: 'comments', at: 5 })
  const reopened = createPrMemory(store, { now: () => 5, timers: clock.timers })
  assert.deepEqual(await reopened.recall(key), { section: 'comments' })
  assert.equal(await reopened.recall(memoKey('contoso', 4111)), null)
})

test('pr memory: flush writes now and cancels the pending write', async () => {
  const { store, writes } = storeOf()
  const clock = fakeTimers()
  const memory = createPrMemory(store, { now: () => 5, timers: clock.timers })
  memory.remember(memoKey('contoso', 1), { section: 'commits' })
  await memory.flush()
  assert.deepEqual(writes, ['prTab:contoso:1'])
  assert.equal(clock.pending.size, 0)
})

test('pr memory: a stored memo that is not a valid one is ignored', async () => {
  const { store } = storeOf({
    'prTab:contoso:1': { section: 'logs', at: 1 },
    'prTab:contoso:2': { section: 'files' },
    'prTab:contoso:3': 'files',
    'prTab:contoso:4': { section: 'overview', at: 1, extra: true }
  })
  const memory = createPrMemory(store, { now: () => 5 })
  for (const id of [1, 2, 3]) assert.equal(await memory.recall(memoKey('contoso', id)), null, String(id))
  assert.deepEqual(await memory.recall(memoKey('contoso', 4)), { section: 'overview' })
})

test('pr memory: sweep drops old and surplus memos and leaves other keys alone', async () => {
  const now = 1000 * DAY
  const stored: Record<string, unknown> = {
    'prTab:contoso:old': { section: 'files', at: now - KEEP_MS - 1 },
    'prTab:contoso:broken': { section: 'files' },
    'runTabs': { 'contoso:run:p:1': {} },
    'other:key': { section: 'files', at: 0 }
  }
  for (let id = 0; id <= MAX_KEPT; id += 1) stored[`prTab:contoso:${id}`] = { section: 'overview', at: now - KEEP_MS + id }
  const { store, data } = storeOf(stored)
  await createPrMemory(store, { now: () => now }).sweep()
  const left = [...data.keys()]
  assert.deepEqual(left.filter(key => !key.startsWith('prTab:')), ['runTabs', 'other:key'])
  const memos = left.filter(key => key.startsWith('prTab:'))
  assert.equal(memos.length, MAX_KEPT)
  assert.deepEqual(['prTab:contoso:0', 'prTab:contoso:old', 'prTab:contoso:broken'].filter(key => memos.includes(key)), [], 'the oldest, expired and unreadable go')
})
