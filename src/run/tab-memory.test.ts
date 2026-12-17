import { assert, test } from 'orca/testing'
import { createTabMemory, MAX_TABS, TAB_MEMORY_KEY, type TabMemo } from './tab-memory'

function storeOf() {
  const data = new Map<string, unknown>()
  let writes = 0
  return {
    data,
    writes: () => writes,
    store: {
      get: async (key: string) => (data.has(key) ? structuredClone(data.get(key)) : null),
      set: async (key: string, value: never) => {
        writes += 1
        data.set(key, structuredClone(value))
      }
    }
  }
}

const tests: TabMemo = { mode: 'tests', selection: { stageId: 's1', stepId: null }, pinned: true, tests: { ticked: ['1:2'], expanded: ['1:2'], scroll: 140 } }

test('tab memory: a reopened tab gets back its mode, selection and tests, written once per burst', async () => {
  const { store, writes } = storeOf()
  let clock = 0
  const memory = createTabMemory(store, { now: () => clock })
  memory.remember('contoso:run:p:7', { ...tests, mode: 'logs' })
  memory.remember('contoso:run:p:7', tests)
  assert.deepEqual(await memory.recall('contoso:run:p:7'), tests, 'a pending change is recalled before it is written')
  await memory.flush()
  assert.equal(writes(), 1)
  const reopened = createTabMemory(store, { now: () => clock })
  assert.deepEqual(await reopened.recall('contoso:run:p:7'), tests)
  assert.equal(await reopened.recall('contoso:release:p:7'), null)
})

test('tab memory: only the most recently used tabs are kept', async () => {
  const { store, data } = storeOf()
  let clock = 0
  const memory = createTabMemory(store, { now: () => clock })
  for (let id = 0; id <= MAX_TABS; id += 1) {
    clock += 1
    memory.remember(`contoso:run:p:${id}`, tests)
    await memory.flush()
  }
  const kept = Object.keys(data.get(TAB_MEMORY_KEY) as object)
  assert.equal(kept.length, MAX_TABS)
  assert.equal(await memory.recall('contoso:run:p:0'), null)
  assert.deepEqual(await memory.recall(`contoso:run:p:${MAX_TABS}`), tests)
})
