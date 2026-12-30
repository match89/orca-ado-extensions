import { assert, test } from 'orca/testing'
import type { ReviewKey } from '../../src/shared/reviews'
import type { Walkthrough } from '../../src/shared/walkthrough'
import { memoryStore } from '../test-support'
import { createWalkthroughStore, MAX_SAVED_WALKTHROUGHS, walkthroughState, type WalkthroughRun } from './walkthrough-store'

const KEY: ReviewKey = { org: 'contoso', projectId: 'p1', repoId: 'r1', prId: 4110 }
const step = { title: 'T', what: 'W', why: '', ties: '', hunks: [] }
const WALK: Walkthrough = { kind: 'walkthrough', summary: 'S', criteria: [], steps: [step, step, step], flags: [] }
const run = (madeAt: string | null): WalkthroughRun => ({ agent: 'codex', workspaceId: 'ws-1', workspaceName: 'web-app', madeAt, startedAt: 1 })

test('a run is waited for, then its walkthrough replaces the last one and clears the understood steps', async () => {
  const { store, data } = memoryStore()
  const walks = await createWalkthroughStore(store, () => 1)
  assert.equal(walkthroughState(walks.get(KEY), null, null).status, 'none')
  await walks.started(KEY, run('aaa'))
  assert.deepEqual(walkthroughState(walks.get(KEY), 'aaa', null), { status: 'running', madeAt: null, outdated: false, understood: [], agent: 'codex', workspaceName: 'web-app' })
  await walks.arrived(KEY, WALK)
  assert.deepEqual(await walks.understood(KEY, 2, true), [2])
  assert.deepEqual(await walks.understood(KEY, 0, true), [0, 2])
  assert.deepEqual(await walks.understood(KEY, 2, false), [0])
  assert.equal(await walks.understood(KEY, 3, true), null)
  await walks.started(KEY, run('bbb'))
  const running = walkthroughState(walks.get(KEY), 'bbb', null)
  assert.equal(running.status, 'running')
  assert.equal(running.walkthrough, WALK, 'the last walkthrough stays while the next is written')
  assert.deepEqual(running.understood, [0])
  await walks.failed(KEY, 'bad')
  assert.equal(walkthroughState(walks.get(KEY), null, null).status, 'failed')
  await walks.arrived(KEY, WALK)
  assert.deepEqual(walkthroughState(walks.get(KEY), 'bbb', null), { status: 'ready', walkthrough: WALK, madeAt: 'bbb', outdated: false, understood: [], agent: 'codex', workspaceName: 'web-app' })
  const again = await createWalkthroughStore(store, () => 2)
  assert.equal(again.get(KEY)?.walkthrough?.summary, 'S', 'it survives a restart')
  assert.ok(Array.isArray(data['reviews.walkthroughs.v1']))
  await again.started(KEY, run('ccc'))
  await again.cancelled(KEY)
  assert.equal(walkthroughState(again.get(KEY), 'bbb', null).status, 'ready')
})

test('a walkthrough made for an older commit is out of date, with the new commits counted', async () => {
  const walks = await createWalkthroughStore(memoryStore().store, () => 1)
  await walks.started(KEY, run('BBB'))
  await walks.arrived(KEY, WALK)
  const state = walkthroughState(walks.get(KEY), 'ddd', ['ddd', 'ccc', 'bbb', 'aaa'])
  assert.equal(state.outdated, true)
  assert.equal(state.newCommits, 2)
  assert.equal(walkthroughState(walks.get(KEY), 'ddd', null).newCommits, undefined)
  assert.equal(walkthroughState(walks.get(KEY), 'bbb', ['bbb']).outdated, false)
  assert.equal(walkthroughState(walks.get(KEY), null, null).outdated, false, 'unknown when the pull request is not read')
})

test('at most 30 pull requests are kept, the least recently touched dropped', async () => {
  let clock = 0
  const walks = await createWalkthroughStore(memoryStore().store, () => ++clock)
  for (let prId = 1; prId <= MAX_SAVED_WALKTHROUGHS + 1; prId++) await walks.started({ ...KEY, prId }, run(null))
  assert.equal(walks.get({ ...KEY, prId: 1 }), null)
  assert.ok(walks.get({ ...KEY, prId: 2 }))
  await walks.started({ ...KEY, prId: 2 }, run(null))
  await walks.started({ ...KEY, prId: 99 }, run(null))
  assert.ok(walks.get({ ...KEY, prId: 2 }))
  assert.equal(walks.get({ ...KEY, prId: 3 }), null)
})
