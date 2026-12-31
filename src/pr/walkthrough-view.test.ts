import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { ChangedFile, FileDiff } from '../shared/reviews'
import type { Walkthrough, WalkthroughState } from '../shared/walkthrough'
import type { Loaded } from './context-view'
import { parseDiff } from './diff-model'
import { AGAIN_LABEL, normalPath, outdatedLine, progressLine, rowsInRange, runningLine, START_LABEL, walkthroughSection, type WalkHandlers, type WalkModel } from './walkthrough-view'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const has = (name: string) => (node: FakeNode) => node.className.split(' ').includes(name)
const off = (node: FakeNode | undefined) => node?.attributes.get('aria-disabled') === 'true'

const A: ChangedFile = { path: '/src/auth/redirect.ts', originalPath: null, kind: 'edited', revision: 'a1' }
const DIFF = ['@@ -1,6 +1,7 @@', ' 1 1 │ one', ' 2 2 │ two', '-3   │ three', '+  3 │ THREE', '+  4 │ added', ' 4 5 │ five', ' 5 6 │ six', ' 6 7 │ seven'].join('\n')
const DIFF_OF: FileDiff = { path: A.path, text: DIFF, lines: { old: 6, new: 7 } }

const WALK: Walkthrough = {
  kind: 'walkthrough',
  summary: 'Makes the **login redirect** safe.',
  criteria: [
    { text: 'Only same-site redirects', status: 'met', note: 'Checked in `isSafe`.' },
    { text: 'Logs refused redirects', status: 'partial', note: null },
    { text: 'Admin page warns', status: 'not-addressed', note: 'Not in this PR.' }
  ],
  steps: [
    { title: 'Parse the return URL', what: 'Uses `URL`.', why: 'String checks missed cases.', ties: 'Serves Task 12.', hunks: [{ file: 'src/auth/redirect.ts', startLine: 3, endLine: 4 }] },
    { title: 'Drop the legacy path', what: 'Removes it.', why: 'Unused.', ties: '', hunks: [{ file: '/src/gone.ts', startLine: 1, endLine: 2 }] },
    { title: 'Tests', what: 'Adds tests.', why: 'Coverage.', ties: '', hunks: [] }
  ],
  flags: [
    { kind: 'risk', text: 'Open redirect via `//`', file: '/src/auth/redirect.ts', line: 3 },
    { kind: 'question', text: 'Should we log?', file: null, line: null },
    { kind: 'outOfScope', text: 'Renames a helper', file: '/src/gone.ts', line: null }
  ]
}

const stateOf = (over: Partial<WalkthroughState> = {}): WalkthroughState => ({ status: 'ready', walkthrough: WALK, madeAt: 'abc', outdated: false, understood: [], agent: 'claude', workspaceName: 'web-app', ...over })

function draw(read: WalkModel['read'], over: Partial<WalkModel> = {}, diff: Loaded<FileDiff> = { status: 'ready', value: DIFF_OF }) {
  const calls: string[] = []
  const handlers: WalkHandlers = {
    start: () => calls.push('start'),
    alsoRun: on => calls.push(`alsoRun ${on}`),
    cancel: () => calls.push('cancel'),
    show: () => calls.push('show'),
    reread: () => calls.push('reread'),
    understood: (step, on) => calls.push(`understood ${step} ${on}`),
    setOpen: (step, open) => calls.push(`open ${step} ${open}`),
    view: (file, line) => calls.push(`view ${file} ${line}`),
    open: url => calls.push(`open ${url}`),
    fileOf: path => (normalPath(path) === A.path ? A : null),
    diff: (file, hunk) => {
      calls.push(`diff ${file.path} ${hunk.startLine}`)
      return diff
    }
  }
  const node = fake(walkthroughSection({ read, busy: false, open: new Set(), saving: new Map(), current: null, alsoRun: false, ...over }, handlers))
  return { node, calls }
}

const ready = (over: Partial<WalkthroughState> = {}) => ({ status: 'ready' as const, value: stateOf(over) })

test('the lines say who is writing, how far the reader got and how old the walkthrough is', () => {
  assert.equal(runningLine(stateOf()), 'claude is writing the walkthrough in web-app…')
  assert.equal(runningLine(stateOf({ agent: undefined, workspaceName: undefined })), 'The agent is writing the walkthrough…')
  assert.equal(progressLine(3, 7), '3 of 7 steps understood')
  assert.equal(progressLine(0, 1), '0 of 1 step understood')
  assert.equal(outdatedLine(stateOf({ outdated: true, newCommits: 2 })), 'Made for an earlier version — 2 new commits')
  assert.equal(outdatedLine(stateOf({ outdated: true, newCommits: 1 })), 'Made for an earlier version — 1 new commit')
  assert.equal(outdatedLine(stateOf({ outdated: true })), 'Made for an earlier version — the pull request has new commits')
})

test('a hunk shows its new lines with two lines around them, and removals only inside the range', () => {
  const rows = parseDiff(DIFF)
  assert.deepEqual(rowsInRange(rows, 3, 4).map(row => row.text), ['one', 'two', 'three', 'THREE', 'added', 'five', 'six'])
  assert.deepEqual(rowsInRange(rows, 6, 6, 0).map(row => row.text), ['six'])
  assert.deepEqual(rowsInRange(rows, 4, 3, 0).map(row => row.text), ['THREE', 'added'], 'a range given backwards still reads')
  assert.deepEqual(rowsInRange(rows, 40, 50), [])
  assert.equal(normalPath('src/a.ts'), '/src/a.ts')
  assert.equal(normalPath('/src/a.ts'), '/src/a.ts')
})

test('while the state reads it says so, and a failed read offers Try again', () =>
  withFakeDom(() => {
    assert.equal(textOf(draw(null).node), 'Reading the walkthrough…')
    assert.equal(textOf(draw({ status: 'loading' }).node), 'Reading the walkthrough…')
    const { node, calls } = draw({ status: 'failed', message: 'Azure DevOps is down.' })
    assert.ok(textOf(node).includes('Azure DevOps is down.'))
    fire(byKey(node, 'walk-reread')!, 'click')
    assert.deepEqual(calls, ['reread'])
  }))

test('with no walkthrough it explains itself and offers to start one', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ status: 'none', walkthrough: undefined }))
    const text = textOf(node)
    assert.ok(text.includes('Product Backlog Item'))
    assert.ok(text.includes('source branch'))
    assert.equal(textOf(byKey(node, 'walk-start')!), START_LABEL)
    fire(byKey(node, 'walk-start')!, 'click')
    const box = byKey(node, 'walk-also-run')!
    assert.equal(box.checked, false)
    box.checked = true
    fire(box, 'change')
    assert.deepEqual(calls, ['start', 'alsoRun true'])

    const busy = draw(ready({ status: 'none', walkthrough: undefined }), { busy: true, alsoRun: true })
    assert.ok(off(byKey(busy.node, 'walk-start')))
    fire(byKey(busy.node, 'walk-start')!, 'click')
    const busyBox = byKey(busy.node, 'walk-also-run')!
    assert.ok(off(busyBox))
    busyBox.checked = false
    fire(busyBox, 'change')
    assert.equal(busyBox.checked, true, 'the choice stays while a start is on its way')
    assert.deepEqual(busy.calls, [])
  }))

test('while the agent writes, it says who and where, with Show workspace and Stop waiting', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ status: 'running', walkthrough: undefined }))
    assert.ok(textOf(node).includes('claude is writing the walkthrough in web-app…'))
    assert.equal(byKey(node, 'walk-start'), undefined)
    fire(byKey(node, 'walk-show')!, 'click')
    fire(byKey(node, 'walk-cancel')!, 'click')
    assert.deepEqual(calls, ['show', 'cancel'])

    const over = draw(ready({ status: 'running' }))
    assert.ok(textOf(over.node).includes('is writing the walkthrough'))
    assert.ok(textOf(over.node).includes('Parse the return URL'), 'the last walkthrough stays readable')
    assert.equal(byKey(over.node, 'walk-again'), undefined, 'no second start while one runs')
  }))

test('a failed walkthrough shows the problem and Try again', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ status: 'failed', walkthrough: undefined, problem: 'steps[0].title is missing.' }))
    assert.ok(textOf(node).includes('steps[0].title is missing.'))
    fire(byKey(node, 'walk-retry')!, 'click')
    assert.deepEqual(calls, ['start'])
  }))

test('a ready walkthrough shows the summary, the criteria with badges, the progress and numbered steps', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ understood: [2] }))
    const summary = find(node, has('walk-summary'))!
    assert.ok(textOf(summary).includes('login redirect'))
    assert.ok(find(summary, item => item.tagName === 'strong'), 'Markdown renders')
    assert.deepEqual(findAll(node, item => has('walk-criterion')(item)).map(item => textOf(find(item, has('walk-badge'))!)), ['✓Met', '◐Partial', '✕Not addressed'])
    assert.ok(textOf(node).includes('Checked in isSafe.'))
    assert.ok(textOf(node).includes('1/3 met'))
    assert.equal(textOf(find(node, has('walk-progress-line'))!), '1 of 3 steps understood')
    assert.deepEqual(findAll(node, has('walk-number')).map(textOf), ['1', '2', '✓'])
    const first = find(node, item => item.dataset.step === '0')!
    for (const label of ['What', 'Why', 'How it ties to the work item']) assert.ok(findAll(first, has('walk-part-label')).some(item => textOf(item) === label))
    const second = find(node, item => item.dataset.step === '1')!
    assert.ok(!findAll(second, has('walk-part-label')).some(item => textOf(item) === 'How it ties to the work item'), 'an empty tie is left out')
    assert.equal(textOf(byKey(node, 'walk-again')!), AGAIN_LABEL)
    fire(byKey(node, 'walk-again')!, 'click')
    assert.deepEqual(calls.filter(call => !call.startsWith('diff')), ['start'])
    assert.equal(find(node, has('outdated')), undefined)
  }))

test('a step shows only its lines of the diff, with View in Files; other files and loads say so', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready())
    const first = find(node, item => item.dataset.step === '0')!
    const rows = findAll(first, item => item.tagName === 'tr')
    assert.deepEqual(rows.map(row => row.dataset.new ?? '-'), ['1', '2', '-', '3', '4', '5', '6'])
    assert.ok(textOf(first).includes('/src/auth/redirect.ts'))
    assert.ok(textOf(first).includes('lines 3–4'))
    fire(byKey(first, 'walk-view:/src/auth/redirect.ts:3')!, 'click')
    assert.deepEqual(calls, ['diff /src/auth/redirect.ts 3', 'view /src/auth/redirect.ts 3'], 'the other steps ask for no diff')
    assert.ok(textOf(find(node, item => item.dataset.step === '1')!).includes("This file isn't in the pull request's changes."))

    assert.ok(textOf(draw(ready(), {}, { status: 'loading' }).node).includes('Loading the lines…'))
    assert.ok(textOf(draw(ready(), {}, { status: 'failed', message: 'Diff failed.' }).node).includes('Diff failed.'))
    assert.ok(textOf(draw(ready(), {}, { status: 'ready', value: { ...DIFF_OF, text: null, message: 'Binary file.' } }).node).includes('Binary file.'))
  }))

test('Understood ticks call the handler; an understood step folds, and its title unfolds it', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ understood: [0] }))
    const first = find(node, item => item.dataset.step === '0')!
    assert.ok(has('understood')(first) && has('folded')(first))
    assert.equal(find(first, has('walk-step-body')), undefined)
    assert.equal(find(first, item => item.tagName === 'tr'), undefined, 'a folded step reads no diff')
    const box = byKey(node, 'walk-understood:0')!
    assert.equal(box.checked, true)
    box.checked = false
    fire(box, 'change')
    const other = byKey(node, 'walk-understood:1')!
    other.checked = true
    fire(other, 'change')
    fire(byKey(node, 'walk-toggle:0')!, 'click')
    assert.deepEqual(calls, ['understood 0 false', 'understood 1 true', 'open 0 true'])

    const opened = draw(ready({ understood: [0] }), { open: new Set([0]) })
    const shown = find(opened.node, item => item.dataset.step === '0')!
    assert.ok(!has('folded')(shown))
    assert.ok(find(shown, has('walk-step-body')))
    assert.equal(byKey(opened.node, 'walk-toggle:0')!.attributes.get('aria-expanded'), 'true')
    assert.equal(byKey(opened.node, 'walk-toggle:1'), undefined, 'a step not yet understood always shows')

    const saving = draw(ready(), { saving: new Map([[1, true]]) })
    const busy = byKey(saving.node, 'walk-understood:1')!
    assert.ok(off(busy))
    busy.checked = true
    fire(busy, 'change')
    assert.equal(busy.checked, false)
    assert.deepEqual(saving.calls.filter(call => !call.startsWith('diff')), [])
  }))

test('an outdated walkthrough says how many commits came since and offers to walk through again', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready({ outdated: true, newCommits: 3 }))
    const banner = find(node, has('outdated'))!
    assert.ok(textOf(banner).includes('Made for an earlier version — 3 new commits'))
    fire(byKey(banner, 'walk-again-top')!, 'click')
    assert.deepEqual(calls.filter(call => call === 'start'), ['start'])
  }))

test('flags show their kind, and one on a changed file links to Files', () =>
  withFakeDom(() => {
    const { node, calls } = draw(ready())
    const flags = findAll(node, has('walk-flag'))
    assert.deepEqual(flags.map(flag => textOf(find(flag, has('walk-badge'))!)), ['Risk', 'Question', 'Out of scope'])
    fire(byKey(node, 'walk-flag:0')!, 'click')
    assert.deepEqual(calls.filter(call => call.startsWith('view')), ['view /src/auth/redirect.ts 3'])
    assert.equal(byKey(node, 'walk-flag:1'), undefined)
    assert.equal(byKey(node, 'walk-flag:2'), undefined, 'a file the pull request does not change has no link')
    assert.ok(textOf(flags[2]).includes('/src/gone.ts'))
  }))

test('the current step is marked for j and k', () =>
  withFakeDom(() => {
    const { node } = draw(ready(), { current: 1 })
    assert.deepEqual(findAll(node, has('current')).map(item => item.dataset.step), ['1'])
  }))
