import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { ChangedFile, ReviewThread } from '../shared/reviews'
import { codeNodes, createFilesView, focusOf, type FilesModel } from './files-view'
import { parseDiff } from './diff-model'
import { tokenize } from './syntax'

const A: ChangedFile = { path: '/src/app/a.ts', originalPath: null, kind: 'edited', revision: 'a1' }
const B: ChangedFile = { path: '/src/app/b.ts', originalPath: null, kind: 'added', revision: 'b1' }
const README: ChangedFile = { path: '/README.md', originalPath: '/OLD.md', kind: 'renamed', revision: 'r1' }
const FILES = [README, B, A]
const DIFF = ['@@ -1,3 +1,4 @@', ' 1 1 │ one', '-2   │ two', '+  2 │ 2', ' 3 3 │ three', '+  4 │ four'].join('\n')

function draw(over: Partial<FilesModel> = {}) {
  const calls: string[] = []
  const view = createFilesView({
    select: path => calls.push(`select ${path}`),
    filter: text => calls.push(`filter ${text}`),
    toggleFolder: path => calls.push(`folder ${path}`),
    toggleViewed: path => calls.push(`viewed ${path}`),
    retry: path => calls.push(`retry ${path}`),
    setMode: mode => calls.push(`mode ${mode}`),
    expand: (path, context, focus) => calls.push(`expand ${path} ${context} ${focus ? `${focus.side}${focus.line}` : '-'}`),
    threads: {
      draft: () => '',
      setDraft: () => {},
      busy: () => false,
      result: () => null,
      reply: threadId => calls.push(`reply ${threadId}`),
      setStatus: (threadId, status) => calls.push(`status ${threadId} ${status}`),
      comment: slot => calls.push(`comment ${slot}`),
      open: url => calls.push(`open ${url}`),
      now: () => 0,
      locale: 'en-US'
    },
    openComposer: (path, line) => calls.push(`composer ${path} ${line ?? 'file'}`),
    closeComposer: () => calls.push('close composer'),
    revealed: () => calls.push('revealed')
  })
  const model: FilesModel = { files: FILES, moreFiles: false, filter: '', selected: null, collapsed: new Set(), viewed: {}, diff: null, mode: 'unified', context: 3, stats: null, threads: [], composer: null, reveal: null, commentsVersion: 0, ...over }
  view.update(model)
  const node = view.node as unknown as FakeNode
  return { view, node, calls, model }
}

const has = (name: string) => (node: FakeNode) => node.className.split(' ').includes(name)
const treeRows = (node: FakeNode) => findAll(node, has('tree-row')).map(row => row.dataset.key)
const diffRows = (node: FakeNode) => findAll(node, node => node.tagName === 'tr')

test('the tree lists folders then files, counts viewed files, and picking a file selects it', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ viewed: { '/src/app/a.ts': 'a1', '/README.md': 'stale' } })
    assert.deepEqual(treeRows(node), ['folder:src/app', 'file:/src/app/a.ts', 'file:/src/app/b.ts', 'file:/README.md'])
    assert.equal(textOf(find(node, has('tree-counts'))!), '1 of 3 viewed')
    assert.deepEqual(findAll(node, has('viewed')).map(row => row.dataset.key), ['file:/src/app/a.ts'])
    fire(find(node, row => row.dataset.key === 'file:/src/app/b.ts')!, 'click')
    fire(find(node, row => row.dataset.key === 'folder:src/app')!, 'click')
    assert.deepEqual(calls, ['select /src/app/b.ts', 'folder src/app'])
  }))

test('a collapsed folder hides its files, and a filter shows how many match', () =>
  withFakeDom(() => {
    const { node } = draw({ collapsed: new Set(['src/app']), moreFiles: true })
    assert.deepEqual(treeRows(node), ['folder:src/app', 'file:/README.md'])
    assert.equal(find(node, row => row.dataset.key === 'folder:src/app')!.attributes.get('aria-expanded'), 'false')
    assert.equal(textOf(find(node, has('tree-counts'))!), '0 of 3+ viewed')
    const filtered = draw({ filter: 'B.TS' }).node
    assert.deepEqual(treeRows(filtered), ['folder:src/app', 'file:/src/app/b.ts'])
    assert.equal(textOf(find(filtered, has('tree-counts'))!), '1 of 3 files match · 0 viewed')
  }))

test('a ready diff is drawn as numbered rows, and the viewed toggle calls back', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, viewed: { '/src/app/a.ts': 'a1' }, diff: { path: A.path, status: 'ready', diff: { path: A.path, text: DIFF, lines: { old: 3, new: 4 } } } })
    const cells = diffRows(node).map(tr => `${tr.className}|${tr.children.map(textOf).join('|')}`)
    assert.deepEqual(cells, [
      'row hunk|@@ -1,3 +1,4 @@',
      'row context|1|1||one',
      'row del|2||−|two',
      'row add||2|+|2',
      'row context|3|3||three',
      'row add||4|+|four'
    ])
    const toggle = find(node, item => item.dataset.key === 'viewed')!
    assert.deepEqual([textOf(toggle), toggle.attributes.get('aria-pressed')], ['✓ Viewed', 'true'])
    fire(toggle, 'click')
    assert.deepEqual(calls, ['viewed /src/app/a.ts'])
  }))

test('a failed diff shows the message and Try again retries that file', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: B, diff: { path: B.path, status: 'failed', message: 'Azure DevOps is not answering.' } })
    const failure = find(node, has('failure'))!
    assert.match(textOf(failure), /^Azure DevOps is not answering\.Try again$/)
    fire(find(failure, item => item.tagName === 'button')!, 'click')
    assert.deepEqual(calls, ['retry /src/app/b.ts'])
  }))

test('jump moves the current mark between change runs and reports when there is none further', () =>
  withFakeDom(() => {
    const { view, node } = draw({ selected: A, diff: { path: A.path, status: 'ready', diff: { path: A.path, text: DIFF, lines: { old: 3, new: 4 } } } })
    const current = () => diffRows(node).flatMap((tr, index) => (has('current')(tr) ? [index] : []))
    assert.equal(view.jump(-1), true)
    assert.deepEqual(current(), [5], 'from nothing, back goes to the last change')
    assert.equal(view.jump(1), false)
    assert.equal(view.jump(-1), true)
    assert.deepEqual(current(), [2])
    assert.equal(view.jump(-1), false)
    assert.equal(view.jump(1), true)
    assert.deepEqual(current(), [5])
  }))

const ready = (text = DIFF, lines = { old: 10, new: 11 }) => ({ path: A.path, status: 'ready' as const, diff: { path: A.path, text, lines } })
const hunkButtons = (node: FakeNode) => findAll(node, item => item.tagName === 'button' && item.parent?.className === 'hunk-tools')

test('split mode pairs removed and added lines side by side, and jump moves between paired changes', () =>
  withFakeDom(() => {
    const { view, node } = draw({ selected: A, mode: 'split', diff: ready() })
    const cells = diffRows(node).map(tr => `${tr.className}|${tr.children.map(td => `${td.className.replace(' commentable', '')}:${textOf(td)}`).join('|')}`)
    assert.deepEqual(cells.slice(1), [
      'row pair|num context:1|code context:one|num context:1|code context:one',
      'row pair|num del:2|code del:two|num add:2|code add:2',
      'row pair|num context:3|code context:three|num context:3|code context:three',
      'row pair|num empty:|code empty:|num add:4|code add:four'
    ])
    assert.match(cells[0], /^row hunk\|hunk-cell:@@ -1,3 \+1,4 @@/)
    const current = () => diffRows(node).flatMap((tr, index) => (has('current')(tr) ? [index] : []))
    assert.equal(view.jump(1), true)
    assert.deepEqual(current(), [2])
    assert.equal(view.jump(1), true)
    assert.deepEqual(current(), [4])
    assert.equal(view.jump(1), false)
  }))

test('hunk controls ask for more context or the whole file around the hunk, and Less context goes back to 3', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, diff: ready() })
    assert.deepEqual(hunkButtons(node).map(textOf), ['Show more context', 'Whole file'])
    for (const label of ['Show more context', 'Whole file']) fire(find(node, item => item.tagName === 'button' && textOf(item) === label)!, 'click')
    assert.deepEqual(calls, ['expand /src/app/a.ts 28 new1', 'expand /src/app/a.ts 50000 new1'])

    const wider = draw({ selected: A, context: 28, diff: ready() })
    assert.deepEqual(hunkButtons(wider.node).map(textOf), ['Show more context', 'Whole file', 'Less context'])
    fire(hunkButtons(wider.node)[0], 'click')
    fire(hunkButtons(wider.node)[2], 'click')
    assert.deepEqual(wider.calls, ['expand /src/app/a.ts 53 new1', 'expand /src/app/a.ts 3 -'])

    const split = draw({ selected: A, mode: 'split', diff: ready() })
    fire(hunkButtons(split.node)[0], 'click')
    assert.deepEqual(split.calls, ['expand /src/app/a.ts 28 new1'], 'split mode has the same controls')

    assert.deepEqual(focusOf(parseDiff('@@ -5,1 +4,0 @@\n-5   │ gone'), 0), { side: 'old', line: 5 }, 'a hunk that only removes keeps an old line in view')
  }))

test('hunk controls are hidden once the whole file shows, leaving only Less context when it was widened', () =>
  withFakeDom(() => {
    const whole = { old: 3, new: 4 }
    assert.deepEqual(hunkButtons(draw({ selected: A, diff: ready(DIFF, whole) }).node), [])
    assert.equal(find(draw({ selected: A, diff: ready(DIFF, whole) }).node, has('hunk-tools')), undefined)
    assert.deepEqual(hunkButtons(draw({ selected: A, context: 50_000, diff: ready(DIFF, whole) }).node).map(textOf), ['Less context'])
    assert.deepEqual(hunkButtons(draw({ selected: A, diff: ready(DIFF, { old: 3, new: 'unknown' } as never) }).node).map(textOf), ['Show more context', 'Whole file'])
  }))

test('line counts show on file rows, folders sum them, and an unknown count makes the folder sum a lower bound', () =>
  withFakeDom(() => {
    const stat = (node: FakeNode, key: string) => {
      const row = find(node, item => item.dataset.key === key)!
      const found = find(row, has('stat'))
      return found ? textOf(found) : null
    }
    const partial = draw({ selected: A, stats: { counts: { [A.path]: { added: 1_200, removed: 3 }, [B.path]: null }, more: false } }).node
    assert.equal(stat(partial, 'file:/src/app/a.ts'), '+1,200 −3')
    assert.equal(stat(partial, 'file:/src/app/b.ts'), '?')
    assert.equal(stat(partial, 'folder:src/app'), '≥ +1,200 −3')
    assert.equal(stat(partial, 'file:/README.md'), null, 'a file that was not counted shows nothing')
    assert.equal(textOf(find(find(partial, has('file-head'))!, has('stat'))!), '+1,200 −3')

    const full = draw({ stats: { counts: { [A.path]: { added: 2, removed: 1 }, [B.path]: { added: 5, removed: 0 } }, more: false } }).node
    assert.equal(stat(full, 'folder:src/app'), '+7 −1')
    assert.equal(find(draw().node, has('stat')), undefined, 'nothing while the counts load')
  }))

test('the layout buttons show the current mode and switch it', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, mode: 'split', diff: ready() })
    const mode = (name: string) => find(node, item => item.dataset.key === `mode:${name}`)!
    assert.deepEqual([mode('unified').attributes.get('aria-pressed'), mode('split').attributes.get('aria-pressed')], ['false', 'true'])
    fire(mode('unified'), 'click')
    fire(mode('split'), 'click')
    assert.deepEqual(calls, ['mode unified', 'mode split'])
  }))

test('codeNodes colours tokens and marks changed words, splitting a token where a mark starts or ends', () =>
  withFakeDom(() => {
    const parts = (text: string, marks: [number, number][] | null) =>
      (codeNodes(text, tokenize(text, 'script').tokens, marks) as unknown as FakeNode[]).map(item => `${item.tagName === '#text' ? '#' : item.className}:${textOf(item)}`)
    assert.deepEqual(parts('let a = b', [[4, 5]]), ['tok-keyword:let', '#: ', 'word:a', '#: = b'])
    assert.deepEqual(parts('return 42', [[0, 3]]), ['tok-keyword word:ret', 'tok-keyword:urn', '#: ', 'tok-number:42'])
    assert.deepEqual(parts('x = 1', null), ['#:x = ', 'tok-number:1'])
  }))

test('a split .ts diff colours keywords and marks the changed word in both cells', () =>
  withFakeDom(() => {
    const text = ['@@ -1,1 +1,1 @@', '-1   │ const a = 1', '+  1 │ const a = 2'].join('\n')
    const { node } = draw({ selected: A, mode: 'split', diff: ready(text, { old: 1, new: 1 }) })
    assert.equal(findAll(node, has('tok-keyword')).length, 2)
    assert.deepEqual(findAll(node, has('word')).map(textOf), ['1', '2'])
  }))

test('while a wider diff of the same file loads the old one stays, and the expanded line is scrolled into view when it arrives', () =>
  withFakeDom(() => {
    const narrow = ['@@ -5,2 +5,2 @@', ' 5 5 │ e', '-6   │ f', '+  6 │ F'].join('\n')
    const wide = ['@@ -1,6 +1,6 @@', ' 1 1 │ a', ' 2 2 │ b', ' 3 3 │ c', ' 4 4 │ d', ' 5 5 │ e', '-6   │ f', '+  6 │ F'].join('\n')
    const { view, node, calls, model } = draw({ selected: A, diff: ready(narrow, { old: 6, new: 6 }) })
    const body = find(node, has('diff-body'))!
    const table = find(body, item => item.tagName === 'table')
    fire(hunkButtons(node)[0], 'click')
    assert.deepEqual(calls, ['expand /src/app/a.ts 28 new5'])

    view.update({ ...model, context: 28, diff: { path: A.path, status: 'loading' } })
    assert.equal(body.attributes.get('aria-busy'), 'true')
    assert.equal(find(body, item => item.tagName === 'table'), table, 'the old table stays')
    assert.ok(!textOf(body).includes('Loading the diff'))

    view.update({ ...model, context: 28, diff: ready(wide, { old: 6, new: 6 }) })
    assert.equal(body.attributes.has('aria-busy'), false)
    const scrolled = diffRows(node).filter(tr => tr.scrolledIntoView > 0)
    assert.deepEqual(
      scrolled.map(tr => [tr.dataset.old, tr.dataset.new, tr.scrolledIntoView]),
      [['5', '5', 1]]
    )

    view.update({ ...model, context: 28, diff: ready(wide, { old: 6, new: 6 }) })
    assert.equal(diffRows(node).filter(tr => tr.scrolledIntoView > 0).length, 0, 'a later diff does not scroll again')
  }))

test('a loading diff for another file shows the placeholder', () =>
  withFakeDom(() => {
    const { view, node, model } = draw({ selected: A, diff: ready() })
    view.update({ ...model, selected: B, diff: { path: B.path, status: 'loading' } })
    const body = find(node, has('diff-body'))!
    assert.equal(textOf(body), 'Loading the diff…')
    assert.equal(body.attributes.has('aria-busy'), false)
  }))

const note = (id: number, anchor: ReviewThread['anchor'], status: ReviewThread['status'] = 'active'): ReviewThread => ({
  id,
  status,
  anchor,
  comments: [{ id: 1, author: 'Ada', at: 0, content: `note ${id}` }],
  hidden: 0
})
const onA = (line: number | null, side: 'old' | 'new' = 'new') => ({ path: A.path, line, side })
/** Each row as `old/new`, and each inline row as the threads it holds, plus a composer if it has one. */
const layout = (node: FakeNode) =>
  diffRows(node).map(tr =>
    has('inline')(tr)
      ? `  ${findAll(tr, item => item.tagName === 'article').map(item => item.dataset.thread).join(',')}${find(tr, has('composer')) ? '+composer' : ''}`
      : `${tr.dataset.old ?? '-'}/${tr.dataset.new ?? '-'}`
  )
const aboveOf = (node: FakeNode) => {
  const top = find(node, has('file-threads'))
  return top ? findAll(top, item => item.tagName === 'article').map(item => item.dataset.thread) : null
}
const LINE_THREADS = [note(1, onA(2)), note(2, onA(2, 'old')), note(3, onA(3)), note(4, onA(3, 'old')), note(5, onA(99)), note(6, onA(null)), note(7, { path: B.path, line: 2, side: 'new' })]

test('unified: threads sit under their line on their side, and file-level or unshown-line threads go above the table', () =>
  withFakeDom(() => {
    const { node } = draw({ selected: A, diff: ready(), threads: LINE_THREADS })
    assert.deepEqual(layout(node), ['-/-', '1/1', '2/-', '  2', '-/2', '  1', '3/3', '  3,4', '-/4'])
    assert.deepEqual(aboveOf(node), ['5', '6'])
    const body = find(node, has('diff-body'))!
    assert.deepEqual(body.children.map(child => child.className || child.tagName), ['file-threads', 'diff unified'])
    const cell = find(node, has('inline-cell'))! as FakeNode & { colSpan: number }
    assert.equal(cell.colSpan, 4)
  }))

test('split: a changed pair holds both sides\' threads once, and a context row holds both its threads once', () =>
  withFakeDom(() => {
    const { node } = draw({ selected: A, mode: 'split', diff: ready(), threads: LINE_THREADS })
    assert.deepEqual(layout(node), ['-/-', '1/1', '2/2', '  1,2', '3/3', '  3,4', '-/4'])
    assert.deepEqual(aboveOf(node), ['5', '6'])
  }))

test('with no threads on the file there is no block above the diff', () =>
  withFakeDom(() => {
    const { node } = draw({ selected: A, diff: ready(), threads: [note(7, { path: B.path, line: 2, side: 'new' })] })
    assert.equal(aboveOf(node), null)
    assert.equal(find(node, has('inline')), undefined)
  }))

test('clicking a line number opens a composer on the new side, or on the old side of a deleted file', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, diff: ready() })
    const commentable = findAll(node, has('commentable'))
    assert.deepEqual(commentable.map(textOf), ['1', '2', '3', '4'])
    fire(commentable[3], 'click')
    fire(find(node, item => item.dataset.key === 'comment-file')!, 'click')
    assert.deepEqual(calls, ['composer /src/app/a.ts 4', 'composer /src/app/a.ts file'])

    const gone: ChangedFile = { path: '/gone.ts', originalPath: null, kind: 'deleted', revision: 'g1' }
    const text = ['@@ -1,2 +0,0 @@', '-1   │ a', '-2   │ b'].join('\n')
    const deleted = draw({ files: [gone], selected: gone, diff: { path: gone.path, status: 'ready', diff: { path: gone.path, text, lines: { old: 2, new: 0 } } } })
    const old = findAll(deleted.node, has('commentable'))
    assert.deepEqual(old.map(textOf), ['1', '2'])
    fire(old[1], 'click')
    assert.deepEqual(deleted.calls, ['composer /gone.ts 2'])

    const split = findAll(draw({ selected: A, mode: 'split', diff: ready() }).node, has('commentable'))
    assert.deepEqual(split.map(cell => `${cell.className}:${textOf(cell)}`), ['num context commentable:1', 'num add commentable:2', 'num context commentable:3', 'num add commentable:4'], 'split marks only the new side')
  }))

test('an open composer sits under its line, or above the diff for the whole file or a line not shown, and Cancel closes it', () =>
  withFakeDom(() => {
    const line = draw({ selected: A, diff: ready(), composer: { path: A.path, line: 4 } })
    assert.deepEqual(layout(line.node).slice(-2), ['-/4', '  +composer'])
    assert.equal(find(line.node, has('file-threads')), undefined)
    assert.equal(find(line.node, item => item.tagName === 'textarea')!.placeholder, 'Comment on line 4…')
    fire(find(line.node, item => item.tagName === 'button' && textOf(item) === 'Comment' && item.dataset.key !== 'comment-file')!, 'click')
    fire(find(line.node, item => item.tagName === 'button' && textOf(item) === 'Cancel')!, 'click')
    assert.deepEqual(line.calls, ['comment new:/src/app/a.ts:4', 'close composer'])

    for (const at of [null, 99]) {
      const { node } = draw({ selected: A, diff: ready(), composer: { path: A.path, line: at } })
      assert.ok(find(find(node, has('file-threads'))!, has('composer')), `line ${at} goes above`)
      assert.equal(find(node, has('inline')), undefined)
    }
    assert.equal(find(draw({ selected: A, diff: ready(), composer: { path: B.path, line: 1 } }).node, has('composer')), undefined, 'a composer for another file is not shown')
  }))

test('the tree marks files with threads, counting the renamed-from path, and highlights ones still open', () =>
  withFakeDom(() => {
    const threads = [note(1, { path: '/README.md', line: 1, side: 'new' }, 'fixed'), note(2, { path: '/OLD.md', line: 1, side: 'old' }), note(3, onA(1), 'fixed'), note(4, null)]
    const { node } = draw({ threads })
    const marker = (key: string) => {
      const found = find(find(node, item => item.dataset.key === key)!, has('talk'))
      return found ? [textOf(found), found.className] : null
    }
    assert.deepEqual(marker('file:/README.md'), ['💬2', 'talk open'])
    assert.deepEqual(marker('file:/src/app/a.ts'), ['💬1', 'talk'])
    assert.equal(marker('file:/src/app/b.ts'), null)
  }))

test('the diff redraws its comments only when commentsVersion changes', () =>
  withFakeDom(() => {
    const { view, node, model } = draw({ selected: A, diff: ready() })
    view.update({ ...model, threads: [note(1, onA(4))] })
    assert.equal(find(node, has('inline')), undefined, 'same version, same diff: no redraw')
    view.update({ ...model, threads: [note(1, onA(4))], commentsVersion: 1 })
    assert.deepEqual(layout(node).slice(-1), ['  1'])
  }))

test('a thread to reveal in the shown file is scrolled to and flashed, then reported', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, diff: ready(), threads: LINE_THREADS, reveal: { path: A.path, threadId: 3 } })
    const card = find(node, item => item.dataset.thread === '3')!
    assert.equal(card.scrolledIntoView, 1)
    assert.ok(has('flash')(card))
    assert.deepEqual(calls, ['revealed'])
    assert.equal(findAll(node, has('flash')).length, 1)

    const elsewhere = draw({ selected: A, diff: ready(), threads: LINE_THREADS, reveal: { path: B.path, threadId: 7 } })
    assert.deepEqual(elsewhere.calls, [], 'not until that file shows')
  }))

test('a line to reveal is scrolled to and marked once its file shows, then reported', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ selected: A, diff: ready(), reveal: { path: A.path, line: 3 } })
    const row = find(node, item => item.tagName === 'tr' && item.dataset.new === '3')!
    assert.equal(row.scrolledIntoView, 1)
    assert.ok(has('flash-row')(row))
    assert.deepEqual(calls, ['revealed'])

    const loading = draw({ selected: A, diff: { path: A.path, status: 'loading' }, reveal: { path: A.path, line: 3 } })
    assert.deepEqual(loading.calls, [], 'not until the diff is ready')
  }))
