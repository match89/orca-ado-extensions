import { assert, test } from 'orca/testing'
import type { BoardConfig, WorkItemSummary, WorkSnapshot } from '../shared/work'
import { NO_FAMILIES } from '../shared/work'
import { moreNudges, suggestionsOf } from './nudges'

const board = { projectId: 'proj-web' } as BoardConfig
const mine = [{ id: 7, rev: 4, title: 'Fix login' }] as WorkItemSummary[]
const snapshot = (over: Partial<WorkSnapshot>): WorkSnapshot => ({
  org: 'contoso', board, mine, other: [], families: NO_FAMILIES, updatedAt: 0, stale: false,
  nudges: [{ itemId: 7, prId: 31, branch: 'main', toColumn: 'Resolved' }, { itemId: 9, prId: 32, branch: 'main', toColumn: 'Resolved' }],
  ...over
})

test('a suggestion carries the item it moves, and one for an item not among mine is left out', () => {
  assert.deepEqual(suggestionsOf(snapshot({}), 'proj-web'), [{ nudge: { itemId: 7, prId: 31, branch: 'main', toColumn: 'Resolved' }, id: 7, rev: 4, title: 'Fix login' }])
})

test("a sprint of another project, or no board, shows no suggestions", () => {
  assert.deepEqual(suggestionsOf(snapshot({}), 'proj-api'), [])
  assert.deepEqual(suggestionsOf(snapshot({ board: null }), 'proj-web'), [])
})

test('the count of hidden suggestions reads naturally', () => {
  assert.equal(moreNudges(1), '1 more suggestion not shown.')
  assert.equal(moreNudges(3), '3 more suggestions not shown.')
})
