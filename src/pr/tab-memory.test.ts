import { assert, test } from 'orca/testing'
import { createPrMemory, fitViewed, KEEP_MS, MAX_KEPT, MAX_MEMO_BYTES, memoKey, recallAlsoRun, rememberAlsoRun } from './tab-memory'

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
  memory.remember(key, { section: 'files', file: null, viewed: {}, mode: 'unified' })
  memory.remember(key, { section: 'comments', file: null, viewed: {}, mode: 'unified' })
  assert.deepEqual(await memory.recall(key), { section: 'comments', file: null, viewed: {}, mode: 'unified' }, 'a pending change is recalled before it is written')
  assert.deepEqual([...clock.pending.values()].map(timer => timer.ms), [400])
  assert.deepEqual(writes, [])
  clock.fire()
  await settle()
  assert.deepEqual(writes, [key])
  assert.deepEqual(data.get(key), { section: 'comments', file: null, viewed: {}, mode: 'unified', at: 5 })
  const reopened = createPrMemory(store, { now: () => 5, timers: clock.timers })
  assert.deepEqual(await reopened.recall(key), { section: 'comments', file: null, viewed: {}, mode: 'unified' })
  assert.equal(await reopened.recall(memoKey('contoso', 4111)), null)
})

test('pr memory: flush writes now and cancels the pending write', async () => {
  const { store, writes } = storeOf()
  const clock = fakeTimers()
  const memory = createPrMemory(store, { now: () => 5, timers: clock.timers })
  memory.remember(memoKey('contoso', 1), { section: 'commits', file: null, viewed: {}, mode: 'unified' })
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
  assert.deepEqual(await memory.recall(memoKey('contoso', 4)), { section: 'overview', file: null, viewed: {}, mode: 'unified' })
})

test('pr memory: an older memo with only a section recalls no file and no ticks, and odd ticks are dropped', async () => {
  const { store } = storeOf({
    'prTab:contoso:1': { section: 'files', at: 1 },
    'prTab:contoso:2': { section: 'files', at: 1, file: 7, viewed: { '/a.ts': 'r1', '/b.ts': 2, '/c.ts': null } },
    'prTab:contoso:3': { section: 'files', at: 1, file: '/a.ts', viewed: ['/a.ts'] }
  })
  const memory = createPrMemory(store, { now: () => 5 })
  assert.deepEqual(await memory.recall(memoKey('contoso', 1)), { section: 'files', file: null, viewed: {}, mode: 'unified' })
  assert.deepEqual(await memory.recall(memoKey('contoso', 2)), { section: 'files', file: null, viewed: { '/a.ts': 'r1' }, mode: 'unified' })
  assert.deepEqual(await memory.recall(memoKey('contoso', 3)), { section: 'files', file: '/a.ts', viewed: {}, mode: 'unified' })
})

test('pr memory: ticks past 64 KB lose the oldest first, and a small set is kept as it is', async () => {
  const small = { '/a.ts': 'r1' }
  assert.equal(fitViewed(small), small)
  const huge: Record<string, string> = {}
  for (let n = 0; n < 2_000; n += 1) huge[`/src/some/fairly/deep/folder/file-${n}.ts`] = `b10b${n}00000000:c10b${n}00000000:edited`
  assert.ok(JSON.stringify(huge).length > MAX_MEMO_BYTES)
  const fitted = fitViewed(huge)
  const kept = Object.keys(fitted)
  const bytes = new TextEncoder().encode(JSON.stringify(fitted)).length
  assert.ok(bytes <= MAX_MEMO_BYTES && bytes > MAX_MEMO_BYTES * 0.95, `${bytes} bytes kept`)
  assert.deepEqual(kept, Object.keys(huge).slice(-kept.length), 'the newest ticks are kept, in order')
  const { store, data } = storeOf()
  const memory = createPrMemory(store, { now: () => 5 })
  memory.remember(memoKey('contoso', 1), { section: 'files', file: null, viewed: huge, mode: 'unified' })
  await memory.flush()
  assert.deepEqual((data.get('prTab:contoso:1') as { viewed: unknown }).viewed, fitted)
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

test('the "Also run it" choice is kept for every pull request, and the sweep leaves it', async () => {
  const { store, data } = storeOf()
  assert.equal(await recallAlsoRun(store), false)
  await rememberAlsoRun(store, true)
  await createPrMemory(store, { now: () => 10 * KEEP_MS }).sweep()
  assert.equal(await recallAlsoRun(store), true)
  assert.equal(data.size, 1)
})
