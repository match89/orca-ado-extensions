import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { ChangedFile } from '../shared/reviews'
import { createFilesView, type FilesModel } from './files-view'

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
    retry: path => calls.push(`retry ${path}`)
  })
  const model: FilesModel = { files: FILES, moreFiles: false, filter: '', selected: null, collapsed: new Set(), viewed: {}, diff: null, ...over }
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
