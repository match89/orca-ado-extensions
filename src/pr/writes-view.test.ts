import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import type { CompleteOptions } from '../shared/reviews'
import { reviewOf } from './fixtures'
import { header, overview } from './view'
import {
  canEdit,
  completeDialog,
  descriptionEditor,
  draftOf,
  editPencil,
  titleEditor,
  type CompleteDraft,
  type CompleteHandlers,
  type CompleteModel,
  type DescriptionEdit,
  type EditHandlers
} from './writes-view'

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

function editHandlers() {
  const calls: string[] = []
  const handlers: EditHandlers = {
    start: field => calls.push(`start:${field}`),
    change: (field, text) => calls.push(`change:${field}:${text}`),
    tab: tab => calls.push(`tab:${tab}`),
    save: field => calls.push(`save:${field}`),
    cancel: field => calls.push(`cancel:${field}`)
  }
  return { calls, handlers }
}

const keyDown = (node: FakeNode, key: string, init: { ctrlKey?: boolean; metaKey?: boolean } = {}) => fire(node, 'keydown', { key, ...init })

test('pencils show on active pull requests, drafts included, beside the title and in the description card', () =>
  withFakeDom(() => {
    assert.deepEqual([canEdit(reviewOf()), canEdit(reviewOf({ pr: { ...reviewOf().pr, isDraft: true } }))], [true, true])
    assert.deepEqual(['completed', 'abandoned'].map(status => canEdit(reviewOf({ pr: { ...reviewOf().pr, status: status as 'completed' } }))), [false, false])
    const { calls, handlers } = editHandlers()
    const head = fake(header({ prId: 4110, review: reviewOf(), loading: false, openable: true, now: 0, locale: 'en', title: { pencil: editPencil('title', handlers) } }, { refresh() {}, copyLink() {}, copyBranch() {}, openInAdo() {} }))
    const pencil = byKey(head, 'edit:title')!
    assert.deepEqual([pencil.parent!.className, pencil.attributes.get('aria-label')], ['head-title', 'Edit title'])
    const view = fake(overview(reviewOf(), () => {}, [], [], { pencil: editPencil('description', handlers) }))
    const described = byKey(view, 'edit:description')!
    assert.deepEqual([described.parent!.className, textOf(described.parent!), described.attributes.get('aria-label')], ['card-head', 'Description', 'Edit description'])
    fire(pencil, 'click')
    fire(described, 'click')
    assert.deepEqual(calls, ['start:title', 'start:description'])
  }))

test('the title editor stands in for the title, prefilled, and Enter or Ctrl/Cmd+Enter saves while Esc cancels', () =>
  withFakeDom(() => {
    const { calls, handlers } = editHandlers()
    const head = fake(header({ prId: 4110, review: reviewOf(), loading: false, openable: true, now: 0, locale: 'en', title: { editor: titleEditor({ text: 'Harden it', busy: false }, false, handlers) } }, { refresh() {}, copyLink() {}, copyBranch() {}, openInAdo() {} }))
    assert.equal(find(head, node => node.tagName === 'h1'), undefined)
    assert.deepEqual(keysOf(head).slice(0, 3), ['edit:title:input', 'edit:title:save', 'edit:title:cancel'])
    const input = byKey(head, 'edit:title:input')!
    assert.equal(input.value, 'Harden it')
    input.value = 'Harden it twice'
    fire(input, 'input')
    const enter = keyDown(input, 'Enter')
    assert.ok(enter.defaultPrevented && enter.propagationStopped)
    keyDown(input, 'Enter', { metaKey: true })
    keyDown(byKey(head, 'edit:title:cancel')!, 'Enter', { ctrlKey: true })
    // Plain Enter on Cancel presses Cancel, not Save.
    keyDown(byKey(head, 'edit:title:cancel')!, 'Enter')
    keyDown(input, 'Escape')
    fire(byKey(head, 'edit:title:save')!, 'click')
    fire(byKey(head, 'edit:title:cancel')!, 'click')
    assert.deepEqual(calls, ['change:title:Harden it twice', 'save:title', 'save:title', 'save:title', 'cancel:title', 'save:title', 'cancel:title'])
  }))

test('while saving, or while another write runs, Save is held and says why; typing stays possible only in the latter', () =>
  withFakeDom(() => {
    const busy = editHandlers()
    const saving = fake(titleEditor({ text: 'Harden it', busy: true }, false, busy.handlers))
    const save = byKey(saving, 'edit:title:save')!
    assert.deepEqual([textOf(save), save.attributes.get('aria-disabled'), byKey(saving, 'edit:title:cancel')!.attributes.get('aria-disabled'), byKey(saving, 'edit:title:input')!.readOnly], ['Saving…', 'true', 'true', true])
    fire(save, 'click')
    keyDown(byKey(saving, 'edit:title:input')!, 'Enter')
    keyDown(byKey(saving, 'edit:title:input')!, 'Escape')
    fire(byKey(saving, 'edit:title:cancel')!, 'click')
    assert.deepEqual(busy.calls, [])

    const other = editHandlers()
    const gated = fake(descriptionEditor({ text: 'Body', tab: 'write', busy: false }, true, () => {}, other.handlers))
    const held = byKey(gated, 'edit:description:save')!
    assert.deepEqual([held.attributes.get('aria-disabled'), held.title, byKey(gated, 'edit:description:input')!.readOnly], ['true', 'Wait for the other change to this pull request to finish.', false])
    keyDown(byKey(gated, 'edit:description:input')!, 'Enter', { ctrlKey: true })
    fire(byKey(gated, 'edit:description:cancel')!, 'click')
    assert.deepEqual(other.calls, ['cancel:description'])
  }))

test('the description editor has Write and Preview tabs; Write is a prefilled textarea, Preview renders the draft', () =>
  withFakeDom(() => {
    const { calls, handlers } = editHandlers()
    const draw = (over: Partial<DescriptionEdit> = {}) =>
      fake(descriptionEditor({ text: 'Fixes **the** redirect.\n\n- one', tab: 'write', busy: false, ...over }, false, () => {}, handlers))
    const write = draw()
    const tabs = findAll(write, node => node.attributes.get('role') === 'tab')
    assert.deepEqual(tabs.map(tab => [tab.dataset.key, textOf(tab), tab.attributes.get('aria-selected')]), [
      ['edit:description:write', 'Write', 'true'],
      ['edit:description:preview', 'Preview', 'false']
    ])
    assert.equal(tabs[0].parent!.attributes.get('role'), 'tablist')
    const area = byKey(write, 'edit:description:input')!
    assert.deepEqual([area.tagName, area.value, (area as unknown as { rows: number }).rows], ['textarea', 'Fixes **the** redirect.\n\n- one', 10])
    fire(tabs[1], 'click')
    keyDown(area, 'Enter')
    keyDown(area, 'Enter', { ctrlKey: true })
    keyDown(tabs[0], 'Escape')
    assert.deepEqual(calls, ['tab:preview', 'save:description', 'cancel:description'])

    const preview = draw({ tab: 'preview' })
    assert.equal(byKey(preview, 'edit:description:input'), undefined)
    assert.ok(find(preview, node => node.tagName === 'strong' && textOf(node) === 'the'))
    assert.ok(find(preview, node => node.tagName === 'li' && textOf(node) === 'one'))
    assert.ok(textOf(draw({ tab: 'preview', text: '  ' })).includes('Nothing to preview.'))
  }))

test('the editors replace the description in its card and the title in the header', () =>
  withFakeDom(() => {
    const { handlers } = editHandlers()
    const view = fake(overview(reviewOf(), () => {}, [], [], { editor: descriptionEditor({ text: 'Raw', tab: 'write', busy: false }, false, () => {}, handlers), pencil: editPencil('description', handlers) }))
    assert.equal(byKey(view, 'edit:description'), undefined)
    assert.ok(!textOf(view).includes('Fixes the open redirect'))
    assert.equal(byKey(view, 'edit:description:input')!.value, 'Raw')
  }))

test('a counter shows near the limit and marks text over it', () =>
  withFakeDom(() => {
    const { handlers } = editHandlers()
    const counter = (node: FakeNode) => find(node, item => item.className.startsWith('edit-counter'))!
    const short = fake(descriptionEditor({ text: 'x'.repeat(3599), tab: 'write', busy: false }, false, () => {}, handlers))
    assert.equal(counter(short).hidden, true)
    const area = byKey(short, 'edit:description:input')!
    area.value = 'x'.repeat(4001)
    fire(area, 'input')
    assert.deepEqual([counter(short).hidden, textOf(counter(short)), counter(short).className], [false, '4,001 / 4,000', 'edit-counter over'])
    const near = fake(titleEditor({ text: 'x'.repeat(360), busy: false }, false, handlers))
    assert.deepEqual([counter(near).hidden, textOf(counter(near))], [false, '360 / 400'])
  }))
