import { assert, test } from 'orca/testing'
import { HANDBACK_LABELS } from '../shared/action-flow'
import type { CreatePrInput, Handback, HandbackResult, HandbackTarget } from '../shared/handback'
import { find, fire, textOf, withFakeDom, type FakeNode } from './fake-dom'
import { createItemHandback, handbackSection, prEditsOf, type HandbackHandlers, type HandbackState } from './item-handback'

const ORG = 'contoso'
const STORY = 4211
const TARGET: HandbackTarget = { kind: 'workItem', org: ORG, id: STORY }
const PR: Handback = {
  id: 'hb-1',
  actionTitle: 'Implement the story',
  output: 'pullRequestDraft',
  workspace: { id: 'wt-4211', name: 'feature/4211-add-vehicle-search-filters' },
  startedAt: 0,
  state: { status: 'ready', hash: 'h1', posted: [], draft: { kind: 'pullRequestDraft', title: 'Add vehicle search filters', description: 'Adds filters.', targetBranch: null, draft: true, workItems: [STORY, 4300] } },
  defaultTarget: 'main',
}
const WAITING: Handback = { ...PR, id: 'hb-2', state: { status: 'waiting' } }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const fake = (node: HTMLElement | null) => node as unknown as FakeNode

function harness(lists: Handback[][] = [[PR]]) {
  const calls = { list: [] as HandbackTarget[], create: [] as CreatePrInput[], dismiss: [] as string[], changed: 0 }
  let result: HandbackResult | Error = { status: 'done', message: 'Created pull request !12.', url: 'https://dev.azure.com/pr/12' }
  const handback = createItemHandback({
    org: ORG,
    itemId: STORY,
    requests: {
      handbacks: ({ target }) => {
        calls.list.push(target)
        return Promise.resolve(lists.length > 1 ? lists.shift()! : lists[0])
      },
      createPr: input => {
        calls.create.push(input)
        return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
      },
      dismissHandback: ({ id }) => {
        calls.dismiss.push(id)
        return Promise.resolve({ ok: true })
      },
    },
    changed: () => calls.changed++,
  })
  return { handback, calls, resultWith: (next: HandbackResult | Error) => (result = next) }
}

test('a draft with no target branch starts on the default one, and typed fields survive until the draft changes', () => {
  const edits = prEditsOf([PR, WAITING], {})
  assert.deepEqual(edits, { 'hb-1': { hash: 'h1', title: 'Add vehicle search filters', description: 'Adds filters.', target: 'main', draft: true } })
  const typed = { 'hb-1': { ...edits['hb-1'], title: 'Filters' } }
  assert.equal(prEditsOf([PR], typed)['hb-1'].title, 'Filters')
  const redrafted: Handback = { ...PR, state: { ...PR.state, hash: 'h2' } as Handback['state'] }
  assert.equal(prEditsOf([redrafted], typed)['hb-1'].title, 'Add vehicle search filters')
})

test('the drafts load at once and again when the worker says this item has a new one', async () => {
  const t = harness()
  await settle()
  assert.deepEqual(t.calls.list, [TARGET])
  t.handback.changed({ kind: 'workItem', org: ORG, id: 4300 })
  t.handback.changed({ kind: 'workItem', org: 'fabrikam', id: STORY })
  assert.equal(t.calls.list.length, 1)
  t.handback.changed({ kind: 'workItem', org: ORG, id: STORY, repo: 'web-app' })
  assert.equal(t.calls.list.length, 2)
})

test('creating sends what was typed, says how it went and reads the drafts again', async () => {
  const t = harness([[PR], []])
  await settle()
  const rev = t.handback.state().rev
  const changed = t.calls.changed
  t.handback.edit('hb-1', { title: 'Vehicle search filters', target: 'release', draft: false })
  assert.equal(t.handback.state().rev, rev, 'typing repaints nothing')
  assert.equal(t.calls.changed, changed)
  await t.handback.create('hb-1')
  assert.deepEqual(t.calls.create, [{ target: TARGET, id: 'hb-1', hash: 'h1', title: 'Vehicle search filters', description: 'Adds filters.', targetBranch: 'release', draft: false }])
  const state = t.handback.state()
  assert.deepEqual(state.notice, { tone: 'success', text: 'Created pull request !12.', url: 'https://dev.azure.com/pr/12' })
  assert.deepEqual(state.listing, { status: 'ready', list: [] })
  assert.equal(state.busy, false)
  assert.ok(state.rev > rev)
})

test('a partial or failed create says so, and dismissing reads the drafts again', async () => {
  const t = harness()
  await settle()
  t.resultWith({ status: 'partial', message: 'Created !12, but linking #4300 failed.' })
  await t.handback.create('hb-1')
  assert.deepEqual(t.handback.state().notice, { tone: 'warning', text: 'Created !12, but linking #4300 failed.' })
  t.resultWith(new Error('The branch has no commits.'))
  await t.handback.create('hb-1')
  assert.deepEqual(t.handback.state().notice, { tone: 'danger', text: 'The branch has no commits.' })
  const reads = t.calls.list.length
  await t.handback.dismiss('hb-1')
  assert.deepEqual(t.calls.dismiss, ['hb-1'])
  assert.equal(t.calls.list.length, reads + 1)
})

function view(state: Partial<HandbackState>) {
  const calls: string[] = []
  const handlers: HandbackHandlers = {
    reload: () => calls.push('reload'),
    edit: (id, change) => calls.push(`edit ${id} ${JSON.stringify(change)}`),
    create: id => calls.push(`create ${id}`),
    dismiss: id => calls.push(`dismiss ${id}`),
    open: url => calls.push(`open ${url}`),
  }
  const full: HandbackState = { rev: 1, listing: { status: 'ready', list: [PR] }, edits: prEditsOf([PR], {}), busy: false, notice: null, ...state }
  return { node: fake(handbackSection(full, STORY, handlers, false)), calls }
}

const named = (root: FakeNode, text: string) => find(root, node => node.tagName === 'button' && textOf(node) === text)!
const marked = (root: FakeNode, key: string) => find(root, node => node.dataset.act === key)!

test('a pull request draft is a form whose Create waits for a title and a target branch', () => {
  withFakeDom(() => {
    const { node, calls } = view({})
    assert.ok(textOf(node).includes('Links #4211, #4300'))
    const title = marked(node, 'title:hb-1')
    const create = named(node, HANDBACK_LABELS.create)
    assert.equal(title.value, 'Add vehicle search filters')
    assert.equal(marked(node, 'target:hb-1').value, 'main')
    assert.equal(create.disabled, false)
    title.value = ' '
    fire(title, 'input')
    assert.equal(create.disabled, true)
    const draft = marked(node, 'draft:hb-1')
    draft.checked = false
    fire(draft, 'change')
    fire(named(node, HANDBACK_LABELS.dismiss), 'click')
    assert.deepEqual(calls, ['edit hb-1 {"title":" ","description":"Adds filters.","target":"main"}', 'edit hb-1 {"draft":false}', 'dismiss hb-1'])
  })
})

test('a waiting draft can be checked again or forgotten, and a created pull request can be opened', () => {
  withFakeDom(() => {
    const { node, calls } = view({ listing: { status: 'ready', list: [WAITING] }, notice: { tone: 'success', text: 'Created pull request !12.', url: 'https://dev.azure.com/pr/12' } })
    fire(named(node, HANDBACK_LABELS.reload), 'click')
    fire(named(node, HANDBACK_LABELS.forget), 'click')
    fire(named(node, HANDBACK_LABELS.openPr), 'click')
    assert.deepEqual(calls, ['reload', 'dismiss hb-2', 'open https://dev.azure.com/pr/12'])
    assert.equal(view({ listing: { status: 'ready', list: [] } }).node, null)
    assert.equal(view({ listing: { status: 'loading' } }).node, null)
  })
})
