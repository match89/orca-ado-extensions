import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { ChangedFile, ReviewResult, ReviewThread, ThreadAnchor, ThreadStatus } from '../shared/reviews'
import { anchorText, type CommentsModel, commentSide, commentsSection, composer, keepingFocus, orderedThreads, threadCard, threadCounts, threadsOf, type ThreadHandlers } from './threads-view'

const thread = (id: number, status: ThreadStatus, anchor: ThreadAnchor | null, at = id, over: Partial<ReviewThread> = {}): ReviewThread => ({
  id,
  status,
  anchor,
  comments: [{ id: 1, author: 'Ada', at, content: `note ${id}` }],
  hidden: 0,
  ...over
})
const on = (path: string, line: number | null = null, side: 'old' | 'new' = 'new'): ThreadAnchor => ({ path, line, side })
const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, originalPath: null, kind: 'edited', revision: 'r', ...over })

function handlers(over: { busy?: string[]; results?: Record<string, ReviewResult> } = {}) {
  const calls: string[] = []
  const value: ThreadHandlers = {
    draft: slot => `draft of ${slot}`,
    setDraft: (slot, text) => calls.push(`setDraft ${slot} ${text}`),
    busy: slot => over.busy?.includes(slot) ?? false,
    result: slot => over.results?.[slot] ?? null,
    reply: id => calls.push(`reply ${id}`),
    setStatus: (id, status) => calls.push(`status ${id} ${status}`),
    comment: (slot, target) => calls.push(`comment ${slot} ${JSON.stringify(target)}`),
    open: url => calls.push(`open ${url}`),
    now: () => 0,
    locale: 'en-US'
  }
  return { handlers: value, calls }
}

const model = (over: Partial<CommentsModel> = {}, chosen: boolean[] = []): CommentsModel => ({
  threads: [],
  threadCount: 0,
  resolvedOpen: null,
  setResolvedOpen: open => chosen.push(open),
  ...over
})

const fake = (node: HTMLElement) => node as unknown as FakeNode
const buttons = (node: FakeNode) => findAll(node, item => item.tagName === 'button')
const buttonOf = (node: FakeNode, label: string) => find(node, item => item.tagName === 'button' && textOf(item) === label)!

test('anchorText names the place a thread sits, marking the old side', () => {
  assert.equal(anchorText(null), 'General')
  assert.equal(anchorText(on('/a.ts')), '/a.ts')
  assert.equal(anchorText(on('/a.ts', 4)), '/a.ts:4')
  assert.equal(anchorText(on('/a.ts', 4, 'old')), '/a.ts:4 (old)')
})

test('a new line comment lands on the old side only for a deleted file', () => {
  assert.equal(commentSide(file('/a.ts', { kind: 'deleted' })), 'old')
  assert.equal(commentSide(file('/a.ts', { kind: 'renamed', originalPath: '/b.ts' })), 'new')
})

test('threadsOf picks the threads on a file or on the path it was renamed from', () => {
  const threads = [thread(1, 'active', on('/new.ts', 2)), thread(2, 'active', on('/old.ts', 3, 'old')), thread(3, 'active', on('/other.ts')), thread(4, 'active', null)]
  assert.deepEqual(threadsOf(threads, file('/new.ts', { kind: 'renamed', originalPath: '/old.ts' })).map(item => item.id), [1, 2])
  assert.deepEqual(threadsOf(threads, file('/new.ts')).map(item => item.id), [1])
})

test('threadCounts counts threads per path and how many are still open, skipping general ones', () => {
  const counts = threadCounts([thread(1, 'active', on('/a.ts', 1)), thread(2, 'fixed', on('/a.ts')), thread(3, 'closed', on('/b.ts', 2)), thread(4, 'pending', null)])
  assert.deepEqual([...counts], [
    ['/a.ts', { total: 2, open: 1 }],
    ['/b.ts', { total: 1, open: 0 }]
  ])
})

test('orderedThreads puts unresolved threads first, newest activity first within each group', () => {
  const ordered = orderedThreads([thread(1, 'fixed', null, 50), thread(2, 'active', null, 10), thread(3, 'wontFix', null, 90), thread(4, 'pending', null, 30)])
  assert.deepEqual(ordered.map(item => item.id), [4, 2, 3, 1])
})

test('a thread card replies, resolves an active thread and reactivates a resolved one', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    const active = fake(threadCard(thread(7, 'active', on('/a.ts', 3), 1, { hidden: 2 }), h))
    assert.equal(active.dataset.thread, '7')
    assert.ok(textOf(active).includes('note 7'))
    assert.ok(textOf(active).includes('2 more replies are in Azure DevOps.'))
    const box = find(active, item => item.tagName === 'textarea')!
    assert.equal(box.value, 'draft of thread:7')
    box.value = 'thanks'
    fire(box, 'input')
    fire(buttonOf(active, 'Reply'), 'click')
    fire(buttonOf(active, 'Resolve'), 'click')
    const resolved = fake(threadCard(thread(8, 'fixed', null), h))
    assert.ok(resolved.className.split(' ').includes('resolved'))
    fire(buttonOf(resolved, 'Reactivate'), 'click')
    assert.deepEqual(calls, ['setDraft thread:7 thanks', 'reply 7', 'status 7 fixed', 'status 8 active'])
  }))

test('a busy thread card marks its buttons aria-disabled and its box read-only, and a failed write shows as an alert', () =>
  withFakeDom(() => {
    const { handlers: h } = handlers({ busy: ['thread:7'], results: { 'thread:7': { ok: false, message: 'Could not reply.' } } })
    const card = fake(threadCard(thread(7, 'active', null), h))
    assert.deepEqual(buttons(card).map(item => [textOf(item), item.attributes.get('aria-disabled'), item.disabled]), [
      ['Sending…', 'true', false],
      ['Resolve', 'true', false]
    ])
    const box = find(card, item => item.tagName === 'textarea')!
    assert.deepEqual([box.readOnly, box.disabled], [true, false])
    assert.equal(buttons(fake(threadCard(thread(8, 'active', null), handlers().handlers)))[0].attributes.has('aria-disabled'), false)
    const result = find(card, item => item.className.includes('write-result'))!
    assert.deepEqual([textOf(result), result.className, result.attributes.get('role')], ['Could not reply.', 'write-result danger', 'alert'])
  }))

test('a thread card links to its place only when given reveal, and a general thread cannot be shown', () =>
  withFakeDom(() => {
    const { handlers: h } = handlers()
    const revealed: number[] = []
    const reveal = (item: ReviewThread) => revealed.push(item.id)
    assert.equal(find(fake(threadCard(thread(1, 'active', on('/a.ts', 2)), h)), item => item.className.includes('anchor')), undefined)
    const anchored = fake(threadCard(thread(1, 'active', on('/a.ts', 2)), h, { reveal }))
    fire(buttonOf(anchored, '/a.ts:2'), 'click')
    assert.deepEqual(revealed, [1])
    assert.equal(buttonOf(fake(threadCard(thread(2, 'active', null), h, { reveal })), 'General').disabled, true)
  }))

test('a composer sends its comment with the target, and Cancel closes it', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    let cancelled = 0
    const node = fake(composer('new:/a.ts:4', 'Comment on line 4…', { path: '/a.ts', line: 4 }, h, () => (cancelled += 1)))
    assert.equal(find(node, item => item.tagName === 'textarea')!.placeholder, 'Comment on line 4…')
    fire(buttonOf(node, 'Comment'), 'click')
    fire(buttonOf(node, 'Cancel'), 'click')
    assert.deepEqual(calls, ['comment new:/a.ts:4 {"path":"/a.ts","line":4}'])
    assert.equal(cancelled, 1)
    assert.deepEqual(buttons(fake(composer('general', 'x', {}, h))).map(textOf), ['Comment'], 'no Cancel without a cancel callback')
    const busy = fake(composer('general', 'x', {}, handlers({ busy: ['general'], results: { general: { ok: true, message: 'Saved.', warn: true } } }).handlers, () => (cancelled += 1)))
    assert.deepEqual(buttons(busy).map(item => [textOf(item), item.attributes.get('aria-disabled')]), [
      ['Sending…', 'true'],
      ['Cancel', 'true']
    ])
    assert.equal(find(busy, item => item.tagName === 'textarea')!.readOnly, true)
    fire(buttonOf(busy, 'Cancel'), 'click')
    assert.equal(cancelled, 1, 'Cancel is ignored while sending')
    assert.equal(find(busy, item => item.className.includes('write-result'))!.className, 'write-result warning')
  }))

test('the Comments section groups unresolved threads above a resolved group and notes threads not loaded', () =>
  withFakeDom(() => {
    const { handlers: h, calls } = handlers()
    const threads = [thread(1, 'fixed', null, 5), thread(2, 'active', on('/a.ts', 1), 1), thread(3, 'pending', null, 9)]
    const node = fake(commentsSection(model({ threads, threadCount: 5 }), h, () => {}))
    const titles = findAll(node, item => item.className === 'group-title').map(textOf)
    assert.deepEqual(titles, ['Unresolved · 2', 'Resolved · 1'])
    const group = find(node, item => item.className === 'resolved-group')!
    assert.deepEqual(findAll(group, item => item.tagName === 'article').map(item => item.dataset.thread), ['1'])
    assert.deepEqual(findAll(node, item => item.tagName === 'article').map(item => item.dataset.thread), ['3', '2', '1'])
    assert.equal((group as unknown as { open: boolean }).open, false, 'resolved threads stay folded while some are open')
    assert.ok(textOf(node).includes('Showing 3 of 5 comment threads.'))
    fire(buttonOf(node, 'Comment'), 'click')
    assert.deepEqual(calls, ['comment general {}'])

    const settled = fake(commentsSection(model({ threads: [thread(1, 'fixed', null)], threadCount: 1 }), h, () => {}))
    assert.equal((find(settled, item => item.className === 'resolved-group') as unknown as { open: boolean }).open, true)
    assert.ok(!textOf(settled).includes('Showing'))
    assert.ok(textOf(fake(commentsSection(model({ threads: [], threadCount: 0 }), h, () => {}))).includes('No comments yet.'))
  }))

test('the resolved group follows the remembered choice over the default, is forced open by a busy resolved thread, and remembers toggles that differ from the default', () =>
  withFakeDom(() => {
    const threads = [thread(1, 'active', null), thread(2, 'fixed', null)]
    const groupOf = (node: HTMLElement) => find(fake(node), item => item.className === 'resolved-group') as FakeNode & { open: boolean }
    const isOpen = (over: Partial<CommentsModel>, h = handlers().handlers) => groupOf(commentsSection(model({ threads, threadCount: 2, ...over }), h, () => {})).open
    assert.equal(isOpen({}), false)
    assert.equal(isOpen({ resolvedOpen: true }), true)
    assert.equal(isOpen({ threads: [thread(2, 'fixed', null)], resolvedOpen: false }), false, 'remembered closed wins even with nothing unresolved')
    assert.equal(isOpen({ resolvedOpen: false }, handlers({ busy: ['thread:2'] }).handlers), true)
    assert.equal(isOpen({ resolvedOpen: false }, handlers({ results: { 'thread:2': { ok: false, message: 'No.' } } }).handlers), true)
    assert.equal(isOpen({ resolvedOpen: false }, handlers({ busy: ['thread:1'] }).handlers), false, 'only resolved threads force it')

    const chosen: boolean[] = []
    const group = groupOf(commentsSection(model({ threads, threadCount: 2 }, chosen), handlers().handlers, () => {}))
    group.open = true
    fire(group, 'toggle')
    group.open = false
    fire(group, 'toggle')
    assert.deepEqual(chosen, [true], 'toggling back to the default is not remembered')
  }))

test('keepingFocus puts the caret back in the redrawn box with the same key', () =>
  withFakeDom(() => {
    const box = (key: string) => {
      const node = document.createElement('textarea') as HTMLTextAreaElement
      node.dataset.key = key
      return node
    }
    const before = box('draft:thread:1')
    Object.assign(before, { selectionStart: 2, selectionEnd: 4 })
    before.focus()
    const after = box('draft:thread:1')
    const selections: number[][] = []
    Object.assign(after, { setSelectionRange: (start: number, end: number) => selections.push([start, end]) })
    let children = [before]
    const scope = {
      contains: (node: unknown) => children.includes(node as HTMLTextAreaElement),
      querySelectorAll: () => children
    } as unknown as HTMLElement
    keepingFocus(scope, () => (children = [box('other'), after]))
    assert.equal(document.activeElement, after)
    assert.deepEqual(selections, [[2, 4]])

    let redrawn = 0
    keepingFocus(document.createElement('div'), () => (redrawn += 1))
    assert.equal(redrawn, 1, 'still redraws where the DOM lacks contains')
  }))
