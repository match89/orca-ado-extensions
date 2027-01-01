import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { CompleteOptions } from '../shared/reviews'
import { completeDialog, draftOf, type CompleteDraft, type CompleteHandlers, type CompleteModel } from './writes-view'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const keysOf = (root: FakeNode) => findAll(root, node => node.dataset.key !== undefined).map(node => node.dataset.key)

const OPTIONS: CompleteOptions = {
  defaults: { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: false },
  message: 'Merged PR 4110: Harden the login redirect',
  canBypass: false,
  sourceCommit: 'abc',
  target: 'main'
}

function draw(over: Partial<CompleteModel> = {}, options: Partial<CompleteOptions> = {}) {
  const calls: string[] = []
  const edits: Partial<CompleteDraft>[] = []
  const value = { ...OPTIONS, ...options }
  const handlers: CompleteHandlers = {
    edit: change => edits.push(change),
    submit: () => calls.push('submit'),
    cancel: () => calls.push('cancel'),
    retry: () => calls.push('retry')
  }
  const model: CompleteModel = { options: { status: 'ready', value }, draft: draftOf(value), busy: false, moved: false, ...over }
  return { node: fake(completeDialog(model, handlers)), calls, edits }
}

test('the dialog shows the strategy, both checkboxes and the prefilled message, set from the defaults, and hides the bypass', () =>
  withFakeDom(() => {
    const { node } = draw()
    assert.deepEqual([node.attributes.get('role'), node.attributes.get('aria-label')], ['dialog', 'Complete pull request'])
    assert.ok(textOf(node).startsWith('Complete into main'))
    assert.deepEqual(keysOf(node), ['complete:strategy', 'complete:delete', 'complete:transition', 'complete:message', 'complete:submit', 'complete:cancel'])
    const strategy = byKey(node, 'complete:strategy')!
    assert.equal(strategy.value, 'squash')
    assert.deepEqual(strategy.children.map(option => option.value), ['noFastForward', 'squash', 'rebase', 'rebaseMerge'])
    assert.deepEqual([byKey(node, 'complete:delete')!.checked, byKey(node, 'complete:transition')!.checked], [true, false])
    assert.equal(byKey(node, 'complete:message')!.value, 'Merged PR 4110: Harden the login redirect')
    assert.ok(!textOf(node).includes('Bypass'))
  }))

test('the bypass and its required reason show only when allowed and ticked, and a blank reason holds Complete', () =>
  withFakeDom(() => {
    const allowed = draw({}, { canBypass: true })
    assert.equal(byKey(allowed.node, 'complete:bypass')!.checked, false)
    assert.equal(byKey(allowed.node, 'complete:reason'), undefined)

    const ticked = draw({ draft: { ...draftOf(OPTIONS), bypass: true, reason: ' ' } }, { canBypass: true })
    const reason = byKey(ticked.node, 'complete:reason')!
    assert.equal(reason.attributes.get('aria-required'), 'true')
    assert.equal(byKey(ticked.node, 'complete:submit')!.attributes.get('aria-disabled'), 'true')
    fire(byKey(ticked.node, 'complete:submit')!, 'click')
    assert.deepEqual(ticked.calls, [])

    const reasoned = draw({ draft: { ...draftOf(OPTIONS), bypass: true, reason: 'Outage fix' } }, { canBypass: true })
    assert.equal(byKey(reasoned.node, 'complete:submit')!.attributes.get('aria-disabled'), undefined)
    fire(byKey(reasoned.node, 'complete:submit')!, 'click')
    assert.deepEqual(reasoned.calls, ['submit'])

    const notAllowed = draw({ draft: { ...draftOf(OPTIONS), bypass: true, reason: '' } })
    assert.equal(byKey(notAllowed.node, 'complete:bypass'), undefined)
    assert.equal(byKey(notAllowed.node, 'complete:submit')!.attributes.get('aria-disabled'), undefined)
  }))

test('changes go to edit, and while completing they are held and Complete shows it is busy', () =>
  withFakeDom(() => {
    const { node, edits } = draw({}, { canBypass: true })
    const strategy = byKey(node, 'complete:strategy')!
    strategy.value = 'rebase'
    fire(strategy, 'change')
    byKey(node, 'complete:delete')!.checked = false
    fire(byKey(node, 'complete:delete')!, 'change')
    byKey(node, 'complete:transition')!.checked = true
    fire(byKey(node, 'complete:transition')!, 'change')
    byKey(node, 'complete:message')!.value = 'Ship it'
    fire(byKey(node, 'complete:message')!, 'input')
    byKey(node, 'complete:bypass')!.checked = true
    fire(byKey(node, 'complete:bypass')!, 'change')
    assert.deepEqual(edits, [{ mergeStrategy: 'rebase' }, { deleteSourceBranch: false }, { transitionWorkItems: true }, { message: 'Ship it' }, { bypass: true }])

    const busy = draw({ busy: true })
    const box = byKey(busy.node, 'complete:delete')!
    box.checked = false
    fire(box, 'change')
    assert.deepEqual([busy.edits, box.checked, byKey(busy.node, 'complete:message')!.readOnly], [[], true, true])
    const go = byKey(busy.node, 'complete:submit')!
    assert.deepEqual([textOf(go), go.attributes.get('aria-disabled')], ['Completing…', 'true'])
    fire(go, 'click')
    assert.deepEqual(busy.calls, [])
  }))

test('Esc cancels and Ctrl or Cmd+Enter completes from any field, without reaching the tab keys', () =>
  withFakeDom(() => {
    const { node, calls } = draw()
    for (const key of ['complete:message', 'complete:strategy', 'complete:delete']) {
      const esc = fire(byKey(node, key)!, 'keydown', { key: 'Escape' })
      assert.deepEqual([esc.defaultPrevented, esc.propagationStopped], [true, true])
    }
    fire(byKey(node, 'complete:message')!, 'keydown', { key: 'Enter', ctrlKey: true })
    fire(byKey(node, 'complete:delete')!, 'keydown', { key: 'Enter', metaKey: true })
    fire(byKey(node, 'complete:message')!, 'keydown', { key: 'Enter' })
    assert.deepEqual(calls, ['cancel', 'cancel', 'cancel', 'submit', 'submit'])
    const busy = draw({ busy: true })
    fire(byKey(busy.node, 'complete:message')!, 'keydown', { key: 'Enter', ctrlKey: true })
    assert.deepEqual(busy.calls, [])
  }))

test('the dialog says when it is loading, offers Retry when the options fail, and warns when new commits arrived', () =>
  withFakeDom(() => {
    const loading = draw({ options: { status: 'loading' } })
    assert.deepEqual(keysOf(loading.node), ['complete:cancel'])
    assert.ok(textOf(loading.node).includes('Loading the completion options…'))
    const failed = draw({ options: { status: 'failed', message: 'TF400813: not authorized.' } })
    assert.deepEqual(keysOf(failed.node), ['complete:retry', 'complete:cancel'])
    assert.ok(textOf(failed.node).includes('TF400813: not authorized.'))
    fire(byKey(failed.node, 'complete:retry')!, 'click')
    fire(byKey(failed.node, 'complete:cancel')!, 'click')
    assert.deepEqual(failed.calls, ['retry', 'cancel'])
    assert.ok(textOf(draw({ moved: true }).node).includes('New commits arrived after this tab loaded.'))
    assert.ok(!textOf(draw().node).includes('New commits'))
  }))

test('another write on the pull request holds Complete and says why', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ otherWrite: true })
    const go = byKey(node, 'complete:submit')!
    assert.equal(go.attributes.get('aria-disabled'), 'true')
    assert.equal(go.title, 'Wait for the other change to this pull request to finish.')
    fire(go, 'click')
    assert.deepEqual(calls, [])
  }))
