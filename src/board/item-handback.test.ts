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
  state: {
    status: 'ready',
    hash: 'h1',
    posted: [],
    draft: { kind: 'pullRequestDraft', pullRequests: [{ repo: null, title: 'Add vehicle search filters', description: 'Adds filters.', targetBranch: null, draft: true, workItems: [STORY, 4300] }] },
  },
  places: [{ repo: 'web-app', workspace: 'feature/4211-add-vehicle-search-filters', defaultTarget: 'main', created: null }],
}
const spec = (repo: string, title: string) => ({ repo, title, description: `${title}.`, targetBranch: null, draft: false, workItems: [] })
const MULTI: Handback = {
  ...PR,
  id: 'hb-3',
  state: { status: 'ready', hash: 'h3', posted: [], draft: { kind: 'pullRequestDraft', pullRequests: [spec('web-app', 'Web filters'), spec('api', 'Api filters'), spec('docs', 'Docs')] } },
  places: [
    { repo: 'web-app', workspace: 'feature/4211-add-vehicle-search-filters', defaultTarget: 'main', created: null },
    { repo: 'api', workspace: 'feature/4211-add-vehicle-search-filters', defaultTarget: 'develop', created: { prId: 12, url: 'https://dev.azure.com/pr/12' } },
    { repo: 'docs', workspace: null, defaultTarget: null, created: null },
  ],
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
  assert.deepEqual(edits, { 'hb-1': { hash: 'h1', prs: [{ on: true, title: 'Add vehicle search filters', description: 'Adds filters.', target: 'main', draft: true }] } })
  const typed = { 'hb-1': { ...edits['hb-1'], prs: [{ ...edits['hb-1'].prs[0], title: 'Filters' }] } }
  assert.equal(prEditsOf([PR], typed)['hb-1'].prs[0].title, 'Filters')
  const redrafted: Handback = { ...PR, state: { ...PR.state, hash: 'h2' } as Handback['state'] }
  assert.equal(prEditsOf([redrafted], typed)['hb-1'].prs[0].title, 'Add vehicle search filters')
})

test('a draft for several repositories ticks only the pull requests that can still be created', () => {
  const { prs } = prEditsOf([MULTI], {})['hb-3']
  assert.deepEqual(prs.map(({ on, target }) => ({ on, target })), [
    { on: true, target: 'main' },
    { on: false, target: 'develop' },
    { on: false, target: '' },
  ])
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
  t.handback.edit('hb-1', 0, { title: 'Vehicle search filters', target: 'release', draft: false })
  t.handback.edit('hb-1', 3, { title: 'ignored' })
  assert.equal(t.handback.state().rev, rev, 'typing repaints nothing')
  assert.equal(t.calls.changed, changed)
  await t.handback.create('hb-1')
  assert.deepEqual(t.calls.create, [{ target: TARGET, id: 'hb-1', hash: 'h1', pullRequests: [{ index: 0, title: 'Vehicle search filters', description: 'Adds filters.', targetBranch: 'release', draft: false }] }])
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
    edit: (id, index, change) => calls.push(`edit ${id} ${index} ${JSON.stringify(change)}`),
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
    assert.ok(!textOf(node).includes('web-app'), 'one pull request in the workspace repository needs no repository line')
    const title = marked(node, 'title:hb-1:0')
    const create = named(node, HANDBACK_LABELS.create)
    assert.equal(title.value, 'Add vehicle search filters')
    assert.equal(marked(node, 'target:hb-1:0').value, 'main')
    assert.equal(create.disabled, false)
    title.value = ' '
    fire(title, 'input')
    assert.equal(create.disabled, true)
    const draft = marked(node, 'draft:hb-1:0')
    draft.checked = false
    fire(draft, 'change')
    fire(named(node, HANDBACK_LABELS.dismiss), 'click')
    assert.deepEqual(calls, ['edit hb-1 0 {"title":" ","description":"Adds filters.","target":"main"}', 'edit hb-1 0 {"draft":false}', 'dismiss hb-1'])
  })
})

test('a draft for several repositories names each one, keeps created ones openable and counts what Create makes', () => {
  withFakeDom(() => {
    const { node, calls } = view({ listing: { status: 'ready', list: [MULTI] }, edits: prEditsOf([MULTI], {}) })
    const text = textOf(node)
    assert.ok(text.includes('web-app, from feature/4211-add-vehicle-search-filters'))
    assert.ok(text.includes("docs: none of this item's worktrees is in this repository"))
    assert.ok(text.includes('Created !12'))
    assert.equal(marked(node, 'on:hb-3:1').disabled, true)
    assert.equal(marked(node, 'on:hb-3:2').disabled, true)
    assert.equal(marked(node, 'title:hb-3:2').disabled, true)
    const create = marked(node, 'create:hb-3')
    assert.equal(textOf(create), 'Create pull request')
    assert.equal(create.disabled, false)
    const on = marked(node, 'on:hb-3:0')
    on.checked = false
    fire(on, 'change')
    assert.equal(create.disabled, true, 'nothing ticked')
    fire(marked(node, 'open:hb-3:1'), 'click')
    assert.deepEqual(calls, ['edit hb-3 0 {"on":false}', 'open https://dev.azure.com/pr/12'])
  })
})

test('Create sends every ticked pull request that is not created yet', async () => {
  const t = harness([[MULTI]])
  await settle()
  t.handback.edit('hb-3', 2, { on: true, target: 'main' })
  t.handback.edit('hb-3', 1, { on: true })
  await t.handback.create('hb-3')
  assert.deepEqual(t.calls.create[0].pullRequests.map(pr => [pr.index, pr.targetBranch]), [[0, 'main'], [2, 'main']])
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
