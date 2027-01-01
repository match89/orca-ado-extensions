import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { PrCheck, PrCommit, PrCommits, PrContext, PrWorkItem, PrWorkItemRef } from '../shared/reviews'
import { checksCard, checksChip, commitsSection, orderedChecks, workItemsCard, type ContextHandlers, type Loaded } from './context-view'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byText = (root: FakeNode, text: string) => find(root, node => node.tagName === 'button' && textOf(node) === text)
const hasText = (root: FakeNode, text: string) => findAll(root, node => textOf(node) === text).length > 0

function handlers(open: Record<number, boolean> = {}) {
  const calls: string[] = []
  const value: ContextHandlers = {
    open: url => calls.push(`open ${url}`),
    copy: (text, what) => calls.push(`copy ${text} ${what}`),
    retry: () => calls.push('retry'),
    now: () => Date.parse('2026-11-06T10:00:00Z'),
    locale: 'en-US',
    isOpen: id => open[id] ?? false,
    setOpen: (id, isOpen) => calls.push(`setOpen ${id} ${isOpen}`)
  }
  return { handlers: value, calls }
}

const ref = (id: number, over: Partial<PrWorkItemRef> = {}): PrWorkItemRef => ({
  id,
  type: 'Task',
  title: `Item ${id}`,
  state: 'Active',
  url: `https://dev.azure.com/contoso/Web/_workitems/edit/${id}`,
  description: '',
  ...over
})
const item = (id: number, over: Partial<PrWorkItem> = {}): PrWorkItem => ({ ...ref(id), acceptance: '', parent: null, ...over })
const check = (name: string, status: PrCheck['status'], blocking = true, over: Partial<PrCheck> = {}): PrCheck => ({ name, kind: 'build', status, blocking, url: null, evaluationId: null, requeue: null, ...over })
const ready = (context: Partial<PrContext>): Loaded<PrContext> => ({ status: 'ready', value: { workItems: { value: [] }, checks: { value: [] }, ...context } })
const commit = (n: number, over: Partial<PrCommit> = {}): PrCommit => ({ id: `${String(n).padStart(2, '0')}abcdef${'0'.repeat(30)}`, message: `Commit ${n}`, author: 'Ada', date: null, ...over })

test('the work items card shows loading, a failure with Try again, a part error and the empty text', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    assert.ok(hasText(fake(workItemsCard({ status: 'loading' }, h)), 'Loading…'))
    const failed = fake(workItemsCard({ status: 'failed', message: 'Offline.' }, h))
    assert.ok(hasText(failed, 'Offline.'))
    fire(byText(failed, 'Try again')!, 'click')
    assert.deepEqual(calls, ['retry'])
    const partError = fake(workItemsCard(ready({ workItems: { error: "Couldn't read the work items." }, checks: { value: [check('Build', 'approved')] } }), h))
    assert.ok(hasText(partError, "Couldn't read the work items."))
    fire(byText(partError, 'Try again')!, 'click')
    assert.deepEqual(calls, ['retry', 'retry'])
    assert.ok(hasText(fake(workItemsCard(ready({}), h)), 'No work items are linked to this pull request.'))
  }))

test('a work item shows its type, id, title, state and parent, and Details only when there is text', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    const parent = ref(1204, { type: 'Product Backlog Item', title: 'Login redirect', description: 'Parent text' })
    const node = fake(workItemsCard(ready({ workItems: { value: [item(1207, { title: 'Write tests', parent }), item(1208, { title: 'Bare', parent: null })] } }), h))
    const items = findAll(node, n => n.className === 'work-item')
    assert.equal(items.length, 2)
    const [first, second] = items
    assert.equal(textOf(find(first, n => n.className === 'wi-line')!), 'Task#1207Write testsActive')
    assert.equal(find(first, n => n.className.startsWith('wi-type'))!.className, 'wi-type task')
    assert.equal(textOf(find(first, n => n.className === 'wi-parent')!), 'Part ofProduct Backlog Item#1204Login redirectActive')
    assert.equal(find(first, n => n.className === 'wi-parent')!.children[1].children[0].className, 'wi-type pbi')
    const details = find(first, n => n.tagName === 'details')!
    assert.ok(hasText(details, 'Details'))
    assert.ok(hasText(details, 'Product Backlog Item description'))
    assert.equal(find(second, n => n.tagName === 'details'), undefined, 'no text, no Details')

    fire(byText(first, 'Write tests')!, 'click')
    fire(byText(first, 'Login redirect')!, 'click')
    assert.deepEqual(calls, ['open https://dev.azure.com/contoso/Web/_workitems/edit/1207', 'open https://dev.azure.com/contoso/Web/_workitems/edit/1204'])
  }))

test('a work item keeps its Details open across redraws and reports toggles', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers({ 7: true })
    const node = fake(workItemsCard(ready({ workItems: { value: [item(7, { description: 'Seven' }), item(8, { acceptance: 'Eight' })] } }), h))
    const [seven, eight] = findAll(node, n => n.tagName === 'details') as (FakeNode & { open: boolean })[]
    assert.deepEqual([seven.open, eight.open], [true, false])
    eight.open = true
    fire(eight, 'toggle')
    seven.open = false
    fire(seven, 'toggle')
    assert.deepEqual(calls, ['setOpen 8 true', 'setOpen 7 false'])
  }))

test('checks are ordered required first, failing first, then by name', () => {
  const checks = [check('b ok', 'approved'), check('opt fail', 'rejected', false), check('a ok', 'approved'), check('run', 'running'), check('fail', 'rejected'), check('na', 'notApplicable')]
  assert.deepEqual(orderedChecks(checks).map(c => c.name), ['fail', 'run', 'a ok', 'b ok', 'na', 'opt fail'])
})

test('the checks card lists checks with status and View run for linked runs', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    const node = fake(checksCard(ready({ checks: { value: [check('Lint', 'approved', false), check('CI', 'rejected', true, { url: 'https://run/1' })] } }), h))
    const rows = findAll(node, n => n.tagName === 'li')
    assert.deepEqual(rows.map(row => row.className), ['check rejected', 'check approved'])
    assert.equal(textOf(rows[0]), '✕CIFailed · RequiredView run')
    assert.equal(textOf(rows[1]), '✓LintPassed · Optional')
    fire(byText(node, 'View run')!, 'click')
    assert.deepEqual(calls, ['open https://run/1'])
    assert.ok(hasText(fake(checksCard(ready({}), h)), 'No policies apply to this pull request.'))
    assert.ok(hasText(fake(checksCard(ready({ checks: { error: 'No checks.' } }), h)), 'No checks.'))
  }))

test('the checks card offers Re-queue or Queue only on eligible rows of an active pull request, busy per row', () =>
  withFakeDom(() => {
    const { handlers: h } = handlers()
    const asked: string[] = []
    const busy = new Set<string>()
    const checks = [
      check('CI', 'rejected', true, { evaluationId: 'e1', requeue: 'requeue' }),
      check('Manual', 'queued', true, { evaluationId: 'e2', requeue: 'queue' }),
      check('Web', 'running', true, { evaluationId: 'e3' }),
      check('Reviewers', 'approved', true, { kind: 'policy', evaluationId: 'e4' })
    ]
    const actions = { requeue: (id: string) => asked.push(id), busy: (id: string) => busy.has(id) }
    const buttonsOf = (node: FakeNode) => findAll(node, n => n.tagName === 'button').map(n => [textOf(n), n.dataset.key, n.attributes.get('aria-disabled') ?? null])

    const node = fake(checksCard(ready({ checks: { value: checks } }), { ...h, checks: actions }))
    assert.deepEqual(buttonsOf(node), [
      ['Re-queue', 'requeue:e1', null],
      ['Queue', 'requeue:e2', null]
    ])
    fire(byText(node, 'Queue')!, 'click')
    assert.deepEqual(asked, ['e2'])

    busy.add('e1')
    assert.deepEqual(buttonsOf(fake(checksCard(ready({ checks: { value: checks } }), { ...h, checks: actions })))[0], ['Queuing…', 'requeue:e1', 'true'])
    assert.deepEqual(buttonsOf(fake(checksCard(ready({ checks: { value: checks } }), h))), [], 'no buttons once the pull request is closed')
  }))

test('the checks chip sums the required checks, and is null when unknown or none are required', () => {
  const chip = (checks: PrCheck[]) => checksChip(ready({ checks: { value: checks } }))
  assert.equal(checksChip(null), null)
  assert.equal(checksChip({ status: 'loading' }), null)
  assert.equal(checksChip({ status: 'failed', message: 'x' }), null)
  assert.equal(checksChip(ready({ checks: { error: 'x' } })), null)
  assert.equal(chip([check('opt', 'rejected', false), check('na', 'notApplicable')]), null)
  assert.deepEqual(chip([check('a', 'rejected'), check('b', 'running')]), { text: '1 check failed', tone: 'rejected' })
  assert.deepEqual(chip([check('a', 'rejected'), check('b', 'rejected')]), { text: '2 checks failed', tone: 'rejected' })
  assert.deepEqual(chip([check('a', 'approved'), check('b', 'queued'), check('c', 'running')]), { text: 'Checks running · 1/3', tone: 'waiting' })
  assert.deepEqual(chip([check('a', 'approved'), check('opt', 'rejected', false)]), { text: 'Checks passed', tone: 'approved' })
})

test('the commits section shows loading, a failure, no commits, and rows with Copy SHA', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    const draw = (loaded: Loaded<PrCommits>) => fake(commitsSection(loaded, h))
    assert.ok(hasText(draw({ status: 'loading' }), 'Loading the commits…'))
    const failed = draw({ status: 'failed', message: 'Offline.' })
    assert.ok(hasText(failed, 'Offline.'))
    fire(byText(failed, 'Try again')!, 'click')
    assert.ok(hasText(draw({ status: 'ready', value: { commits: [], more: false } }), 'This pull request has no commits.'))

    const first = commit(1, { date: Date.parse('2026-11-06T09:00:00Z') })
    const node = draw({ status: 'ready', value: { commits: [first, commit(2, { message: '', author: 'Bo' })], more: false } })
    const rows = findAll(node, n => n.className === 'commit')
    assert.equal(rows.length, 2)
    const sha = find(rows[0], n => n.tagName === 'code')!
    assert.deepEqual([textOf(sha), sha.title], ['01abcdef', first.id])
    assert.match(textOf(rows[0]), /^01abcdefCommit 1Ada · .+Copy SHA$/)
    assert.equal(textOf(rows[1]), '02abcdef(no message)BoCopy SHA')
    assert.ok(hasText(node, '2 commits, newest first'))
    assert.equal(findAll(node, n => textOf(n).startsWith('Showing the newest')).length, 0)
    fire(find(node, n => n.dataset.key === `copy-sha:${first.id}`)!, 'click')
    assert.deepEqual(calls, ['retry', `copy ${first.id} the commit SHA`])

    const more = draw({ status: 'ready', value: { commits: [commit(1)], more: true } })
    assert.ok(hasText(more, '1+ commits, newest first'))
    assert.ok(hasText(more, 'Showing the newest 1. Open the pull request in Azure DevOps for the rest.'))
    assert.ok(hasText(draw({ status: 'ready', value: { commits: [commit(1)], more: false } }), '1 commit, newest first'))
  }))
