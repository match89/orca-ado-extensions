import { assert, test } from 'orca/testing'
import { detailOf, savePatch, markdownToHtml } from './sprint-item'

test('turns markdown into escaped HTML', () => {
  assert.equal(markdownToHtml('# T\n\n**a** <b> [x](https://e.com)\n\n- one\n- two'), '<h1>T</h1><div><b>a</b> &lt;b&gt; <a href="https://e.com/">x</a></div><ul><li>one</li><li>two</li></ul>')
  assert.equal(markdownToHtml('[bad](javascript:alert(1))'), '<div>bad</div>')
})

test('builds a revision-guarded patch of only what changed', () => {
  assert.deepEqual(savePatch(4, { title: ' New ', numbers: { 'Microsoft.VSTS.Common.Priority': 2 }, assignee: null }), [
    { op: 'test', path: '/rev', value: 4 },
    { op: 'add', path: '/fields/System.Title', value: 'New' },
    { op: 'add', path: '/fields/System.AssignedTo', value: '' },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.Priority', value: 2 }
  ])
  assert.deepEqual(savePatch(4, {}), [])
})

test('refuses an empty title and fields outside the allowed set', () => {
  assert.throws(() => savePatch(1, { title: '  ' }))
  assert.throws(() => savePatch(1, { texts: { 'System.AreaPath': 'x' } }))
  assert.throws(() => savePatch(1, { numbers: { 'System.Id': 3 } }))
})

test('picks fields by work item type', () => {
  const raw = { id: 1, rev: 2, url: '', fields: { 'System.WorkItemType': 'Task', 'System.Title': 'T', 'System.State': 'To Do', 'System.AssignedTo': { displayName: 'Ada', uniqueName: 'ada@x' } } }
  const detail = detailOf(raw, ['New', 'Done'], 'https://dev.azure.com/c', 'p')
  assert.deepEqual(detail.numbers.map(field => field.label), ['Priority', 'Remaining work', 'Completed work'])
  assert.deepEqual(detail.texts.map(field => field.label), ['Description'])
  assert.deepEqual(detail.states, ['To Do', 'New', 'Done'])
  assert.equal(detail.assignee?.uniqueName, 'ada@x')
})
