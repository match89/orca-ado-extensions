import { assert, test } from 'orca/testing'
import { workItemsMarkdown, type WalkItem } from './walkthrough-items'

function item(id: number, type: string, over: Partial<WalkItem> = {}): WalkItem {
  return { id, type, state: 'Active', title: `Item ${id}`, url: `https://dev.azure.com/contoso/p/_workitems/edit/${id}`, description: `About ${id}.`, acceptance: '', parentId: null, childIds: [], ...over }
}

test('a linked Task comes first, then its PBI with criteria, then the PBI\'s other tasks with their state', () => {
  const task = item(11, 'Task', { parentId: 10, acceptance: 'Saves the draft.' })
  const pbi = item(10, 'Product Backlog Item', { acceptance: '- Users can search\n- Results page', childIds: [11, 12, 13, 14] })
  const text = workItemsMarkdown(4110, {
    linked: [task],
    parents: [pbi],
    others: [{ id: 12, type: 'Task', state: 'Done', title: 'Index' }, { id: 13, type: 'Task', state: '', title: 'Docs' }],
    more: 2
  })
  const order = ['## Task #11: Item 11', 'Saves the draft.', '## Product Backlog Item #10: Item 10', '- Role: the PBI of the tasks above', '- Users can search', '### Other tasks of #10', '- #12 Index (Task, Done)', '- #13 Docs (Task)', '- … and 1 more in Azure DevOps', '_2 more linked work items in Azure DevOps._']
  let at = -1
  for (const part of order) {
    const next = text.indexOf(part)
    assert.ok(next > at, part)
    at = next
  }
  assert.ok(text.startsWith('# Work items of !4110'))
  assert.ok(!text.includes('- #11 '), 'the linked task is not listed again')
})

test('a linked PBI or Bug is the PBI itself; a parentless Task and an unreadable parent are said so', () => {
  const bug = item(20, 'Bug', { childIds: [21] })
  const text = workItemsMarkdown(1, {
    linked: [bug, item(21, 'Task', { parentId: 20 }), item(30, 'Task'), item(40, 'Task', { parentId: 41 })],
    parents: [],
    others: [],
    more: 0
  })
  assert.equal(text.match(/## Bug #20/g)?.length, 1)
  assert.ok(text.includes('- Role: linked to the pull request'))
  assert.ok(text.includes('### Other tasks of #20\n\n_None._'))
  assert.ok(text.includes('## Task #30: Item 30') && text.includes('_This Task has no parent PBI._'))
  assert.ok(text.includes("_Its parent #41 couldn't be read._"))
  assert.equal(workItemsMarkdown(5, { linked: [], parents: [], others: [], more: 0 }), '# Work items of !5\n\nNo linked work items.')
})
