import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { prOf } from '../panel/prs/fixtures'
import { reviewOf } from './fixtures'
import type { PrReview } from '../shared/reviews'
import { actionsBar, canAutoComplete, canCancelAutoComplete, canComplete, canMarkDraft, canPublish, votesOff, type ActionKind, type ActionsHandlers, type ActionsModel } from './actions-bar'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const keysOf = (root: FakeNode) => findAll(root, node => node.tagName === 'button').map(node => node.dataset.key)
const VOTE_KEYS = ['vote:approve', 'vote:suggestions', 'vote:waitForAuthor', 'vote:reject']

const CLOSED = 'Votes are off once a pull request is closed.'
const DRAFT = 'Votes are off while a pull request is a draft.'

function draw(over: Partial<ActionsModel> = {}, busy: ActionKind[] = []) {
  const calls: string[] = []
  const handlers: ActionsHandlers = {
    vote: choice => calls.push(`vote ${choice}`),
    askReject: () => calls.push('askReject'),
    cancelReject: () => calls.push('cancelReject'),
    autoComplete: () => calls.push('autoComplete'),
    askCancelAutoComplete: () => calls.push('askCancelAutoComplete'),
    keepAutoComplete: () => calls.push('keepAutoComplete'),
    cancelAutoComplete: () => calls.push('cancelAutoComplete'),
    publish: () => calls.push('publish'),
    markDraft: () => calls.push('markDraft'),
    complete: () => calls.push('complete'),
    checkout: () => calls.push('checkout'),
    cancelCheckout: () => calls.push('cancelCheckout'),
    share: () => calls.push('share'),
    walkthrough: () => calls.push('walkthrough'),
    alsoRun: on => calls.push(`alsoRun ${on}`)
  }
  const node = fake(actionsBar({ review: reviewOf(), busy: new Set(busy), confirmingReject: false, armed: null, alsoRun: false, ...over }, handlers))
  return { node, calls }
}

const withPr = (over: Parameters<typeof prOf>[1], review: Partial<PrReview> = {}) => reviewOf({ ...review, pr: prOf(4110, over) })

test('votes are off for a closed or draft pull request, and auto-complete only for an active, ready one without it', () => {
  assert.equal(votesOff(reviewOf()), null)
  assert.equal(votesOff(withPr({ status: 'completed' })), CLOSED)
  assert.equal(votesOff(withPr({ status: 'abandoned', isDraft: true })), CLOSED)
  assert.equal(votesOff(withPr({ isDraft: true })), DRAFT)
  assert.equal(canAutoComplete(reviewOf()), true)
  assert.equal(canAutoComplete(withPr({ status: 'completed' })), false)
  assert.equal(canAutoComplete(withPr({ isDraft: true })), false)
  assert.equal(canAutoComplete(withPr({ autoComplete: true })), false)
})

test('the four vote buttons mark my vote, and Reject asks first instead of voting', () =>
  withFakeDom(() => {
    for (const [vote, key] of [[10, 'vote:approve'], [5, 'vote:suggestions'], [-5, 'vote:waitForAuthor'], [-10, 'vote:reject']] as const) {
      const { node } = draw({ review: reviewOf({ myVote: vote }) })
      const pressed = VOTE_KEYS.filter(k => byKey(node, k)!.attributes.get('aria-pressed') === 'true')
      assert.deepEqual(pressed, [key], String(vote))
      assert.ok(byKey(node, key)!.className.endsWith(' mine'))
      assert.ok(textOf(byKey(node, key)!).startsWith('✓'))
      assert.equal(byKey(node, key)!.title, 'Your current vote')
    }
    const { node, calls } = draw()
    assert.deepEqual(keysOf(node), [...VOTE_KEYS, 'complete', 'auto-complete', 'mark-draft', 'checkout', 'walkthrough', 'share'])
    assert.deepEqual(VOTE_KEYS.map(k => byKey(node, k)!.attributes.get('aria-pressed')), ['false', 'false', 'false', 'false'])
    assert.deepEqual(VOTE_KEYS.map(k => textOf(byKey(node, k)!)), ['Approve', 'Approve with suggestions', 'Wait for author', 'Reject'])
    for (const key of VOTE_KEYS) fire(byKey(node, key)!, 'click')
    assert.deepEqual(calls, ['vote approve', 'vote suggestions', 'vote waitForAuthor', 'askReject'])
  }))

test('confirming a reject shows Reject, which votes, and Cancel', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ confirmingReject: true })
    assert.deepEqual(keysOf(node), ['reject-confirm', 'reject-cancel', 'complete', 'auto-complete', 'mark-draft', 'checkout', 'walkthrough', 'share'])
    assert.equal(find(node, n => n.attributes.get('role') === 'alertdialog')!.attributes.get('aria-label'), 'Confirm reject')
    fire(byKey(node, 'reject-confirm')!, 'click')
    fire(byKey(node, 'reject-cancel')!, 'click')
    assert.deepEqual(calls, ['vote reject', 'cancelReject'])
    const busy = draw({ confirmingReject: true }, ['vote']).node
    assert.deepEqual([textOf(byKey(busy, 'reject-confirm')!), byKey(busy, 'reject-confirm')!.disabled, byKey(busy, 'reject-cancel')!.disabled], ['Rejecting…', true, false])
  }))

test('votes are disabled with the reason as their title when off, and no auto-complete is offered', () =>
  withFakeDom(() => {
    for (const [review, reason] of [[withPr({ status: 'completed' }, { myVote: 10 }), CLOSED], [withPr({ isDraft: true }), DRAFT]] as const) {
      const { node } = draw({ review })
      assert.deepEqual(VOTE_KEYS.map(k => [byKey(node, k)!.disabled, byKey(node, k)!.title]), VOTE_KEYS.map(() => [true, reason]))
      assert.equal(byKey(node, 'auto-complete'), undefined)
    }
    assert.equal(byKey(draw({ review: withPr({ autoComplete: true }) }).node, 'auto-complete'), undefined)
  }))

test('auto-complete, check out and Walk me through call their handlers, and while armed Cancel stops the checkout', () =>
  withFakeDom(() => {
    const { node, calls } = draw()
    assert.equal(textOf(byKey(node, 'checkout')!), 'Check out in Orca')
    fire(byKey(node, 'auto-complete')!, 'click')
    fire(byKey(node, 'checkout')!, 'click')
    fire(byKey(node, 'walkthrough')!, 'click')
    fire(byKey(node, 'share')!, 'click')
    assert.deepEqual(calls, ['autoComplete', 'checkout', 'walkthrough', 'share'])

    const armed = draw({ armed: { message: 'Open a workspace for this repo.' } })
    assert.equal(byKey(armed.node, 'checkout'), undefined)
    assert.equal(textOf(find(armed.node, n => n.attributes.get('role') === 'status')!), 'Open a workspace for this repo.Cancel')
    fire(byKey(armed.node, 'checkout-cancel')!, 'click')
    assert.deepEqual(armed.calls, ['cancelCheckout'])
  }))

test('busy disables only the buttons of the running action', () =>
  withFakeDom(() => {
    const disabled = (node: FakeNode) => keysOf(node).filter(key => byKey(node, key!)!.disabled)
    assert.deepEqual(disabled(draw().node), [])
    assert.deepEqual(disabled(draw({}, ['vote']).node), VOTE_KEYS)
    const auto = draw({}, ['autoComplete']).node
    assert.deepEqual([disabled(auto), textOf(byKey(auto, 'auto-complete')!)], [['complete', 'auto-complete'], 'Setting…'])
    const checking = draw({}, ['checkout']).node
    assert.deepEqual([disabled(checking), textOf(byKey(checking, 'checkout')!)], [['checkout'], 'Checking out…'])
    assert.deepEqual(disabled(draw({ armed: { message: 'Waiting.' } }, ['checkout']).node), ['checkout-cancel'])
  }))

test('"Also run it" sits next to Walk me through, shows the saved choice and sends a change', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ alsoRun: true })
    const box = byKey(node, 'walkthrough-also-run')!
    assert.equal(box.checked, true)
    box.checked = false
    fire(box, 'change')
    assert.deepEqual(calls, ['alsoRun false'])
  }))

test('Complete is offered on active, ready pull requests and is held while any write runs or completion is pending', () =>
  withFakeDom(() => {
    assert.equal(canComplete(reviewOf()), true)
    assert.equal(canComplete(withPr({ autoComplete: true })), true)
    assert.equal(canComplete(withPr({ isDraft: true })), false)
    assert.equal(canComplete(withPr({ status: 'completed' })), false)
    for (const review of [withPr({ isDraft: true }), withPr({ status: 'abandoned' })]) assert.equal(byKey(draw({ review }).node, 'complete'), undefined)

    const { node, calls } = draw()
    const complete = byKey(node, 'complete')!
    assert.deepEqual([textOf(complete), complete.className, complete.disabled, complete.attributes.get('aria-expanded')], ['Complete', 'button small', false, 'false'])
    fire(complete, 'click')
    assert.deepEqual(calls, ['complete'])
    assert.equal(byKey(draw({ completeOpen: true }).node, 'complete')!.attributes.get('aria-expanded'), 'true')

    const held = (over: Partial<ActionsModel>, busy: ActionKind[]) => {
      const bar = draw(over, busy).node
      return [textOf(byKey(bar, 'complete')!), byKey(bar, 'complete')!.disabled, byKey(bar, 'auto-complete')!.disabled]
    }
    assert.deepEqual(held({}, ['write']), ['Completing…', true, true])
    assert.deepEqual(held({ completing: true }, []), ['Completing…', true, true])
    assert.deepEqual(held({}, ['vote']), ['Complete', false, false])
  }))

test('Cancel auto-complete shows only on an active pull request with auto-complete set', () =>
  withFakeDom(() => {
    assert.equal(canCancelAutoComplete(reviewOf()), false)
    assert.equal(canCancelAutoComplete(withPr({ autoComplete: true })), true)
    assert.equal(canCancelAutoComplete(withPr({ autoComplete: true, status: 'completed' })), false)
    assert.equal(byKey(draw().node, 'cancel-auto-complete'), undefined)
    assert.equal(byKey(draw({ review: withPr({ autoComplete: true, status: 'abandoned' }) }).node, 'cancel-auto-complete'), undefined)

    const { node, calls } = draw({ review: withPr({ autoComplete: true }) })
    assert.deepEqual(keysOf(node), [...VOTE_KEYS, 'complete', 'cancel-auto-complete', 'mark-draft', 'checkout', 'walkthrough', 'share'])
    const cancel = byKey(node, 'cancel-auto-complete')!
    assert.deepEqual([cancel.className, cancel.attributes.get('aria-disabled')], ['button secondary small', undefined])
    fire(cancel, 'click')
    assert.deepEqual(calls, ['askCancelAutoComplete'])
  }))

test('confirming Cancel auto-complete asks first; Keep it and Esc keep it', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ review: withPr({ autoComplete: true }), confirmingCancelAutoComplete: true })
    assert.deepEqual(keysOf(node), [...VOTE_KEYS, 'complete', 'cancel-ac-confirm', 'cancel-ac-keep', 'mark-draft', 'checkout', 'walkthrough', 'share'])
    const dialog = find(node, n => n.attributes.get('aria-label') === 'Confirm cancel auto-complete')!
    assert.deepEqual([dialog.attributes.get('role'), textOf(dialog)], ['alertdialog', 'Cancel auto-complete?Cancel auto-completeKeep it'])
    assert.equal(byKey(node, 'cancel-ac-confirm')!.className, 'button danger small')
    fire(byKey(node, 'cancel-ac-confirm')!, 'click')
    fire(byKey(node, 'cancel-ac-keep')!, 'click')
    const esc = fire(byKey(node, 'cancel-ac-keep')!, 'keydown', { key: 'Escape' })
    assert.equal(esc.defaultPrevented, true)
    assert.deepEqual(calls, ['cancelAutoComplete', 'keepAutoComplete', 'keepAutoComplete'])
  }))

test('Cancel auto-complete is held while any write runs or completion is pending, and holds the other writes', () =>
  withFakeDom(() => {
    const review = withPr({ autoComplete: true })
    const held = (over: Partial<ActionsModel>, busy: ActionKind[]) => {
      const bar = draw({ review, ...over }, busy).node
      const cancel = byKey(bar, 'cancel-auto-complete')!
      return [textOf(cancel), cancel.attributes.get('aria-disabled') ?? null, byKey(bar, 'complete')!.disabled]
    }
    assert.deepEqual(held({}, ['cancelAutoComplete']), ['Canceling…', 'true', true])
    assert.deepEqual(held({}, ['write']), ['Cancel auto-complete', 'true', true])
    assert.deepEqual(held({ completing: true }, []), ['Cancel auto-complete', 'true', true])
    assert.deepEqual(held({}, ['vote']), ['Cancel auto-complete', null, false])
    const confirm = draw({ review, confirmingCancelAutoComplete: true }, ['write']).node
    assert.deepEqual([byKey(confirm, 'cancel-ac-confirm')!.disabled, byKey(confirm, 'cancel-ac-keep')!.disabled], [true, false])
  }))

test('an active draft offers Publish first; an active ready pull request offers Mark as draft; a closed one neither', () =>
  withFakeDom(() => {
    assert.deepEqual([canPublish(reviewOf()), canMarkDraft(reviewOf())], [false, true])
    assert.deepEqual([canPublish(withPr({ isDraft: true })), canMarkDraft(withPr({ isDraft: true }))], [true, false])
    assert.deepEqual([canPublish(withPr({ isDraft: true, status: 'abandoned' })), canMarkDraft(withPr({ status: 'completed' }))], [false, false])

    const drafted = draw({ review: withPr({ isDraft: true }) })
    assert.deepEqual(keysOf(drafted.node), [...VOTE_KEYS, 'publish', 'checkout', 'walkthrough', 'share'])
    const publish = byKey(drafted.node, 'publish')!
    assert.deepEqual([textOf(publish), publish.className, publish.title, publish.attributes.get('aria-disabled')], ['Publish', 'button small', 'Publish this draft so reviewers are notified and can vote', undefined])
    fire(publish, 'click')
    assert.deepEqual(drafted.calls, ['publish'])

    const ready = draw()
    const mark = byKey(ready.node, 'mark-draft')!
    assert.deepEqual([textOf(mark), mark.className, mark.attributes.get('aria-disabled')], ['Mark as draft', 'button secondary small', undefined])
    fire(mark, 'click')
    assert.deepEqual(ready.calls, ['markDraft'])

    for (const status of ['completed', 'abandoned'] as const) {
      const keys = keysOf(draw({ review: withPr({ status, isDraft: status === 'abandoned' }) }).node)
      assert.deepEqual([keys.includes('publish'), keys.includes('mark-draft')], [false, false], status)
    }
  }))

test('Publish and Mark as draft are held while any write runs, and hold the other writes while they run', () =>
  withFakeDom(() => {
    const draft = withPr({ isDraft: true })
    const state = (key: string, over: Partial<ActionsModel>, busy: ActionKind[]) => {
      const node = byKey(draw(over, busy).node, key)!
      return [textOf(node), node.attributes.get('aria-disabled') ?? null]
    }
    assert.deepEqual(state('publish', { review: draft }, ['draft']), ['Publishing…', 'true'])
    assert.deepEqual(state('mark-draft', {}, ['draft']), ['Marking…', 'true'])
    for (const busy of ['write', 'autoComplete', 'cancelAutoComplete'] as const) {
      assert.deepEqual(state('publish', { review: draft }, [busy]), ['Publish', 'true'], busy)
      assert.deepEqual(state('mark-draft', {}, [busy]), ['Mark as draft', 'true'], busy)
    }
    assert.deepEqual(state('mark-draft', { completing: true }, []), ['Mark as draft', 'true'])
    assert.deepEqual(state('mark-draft', {}, ['vote']), ['Mark as draft', null])

    const held = draw({}, ['draft']).node
    assert.deepEqual([byKey(held, 'complete')!.disabled, byKey(held, 'auto-complete')!.disabled], [true, true])
    const cancel = byKey(draw({ review: withPr({ autoComplete: true }) }, ['draft']).node, 'cancel-auto-complete')!
    assert.equal(cancel.attributes.get('aria-disabled'), 'true')
  }))

test('a Reject confirm left open on a draft can no longer reject', () =>
  withFakeDom(() => {
    const { node } = draw({ confirmingReject: true, review: withPr({ isDraft: true }) })
    assert.equal(byKey(node, 'reject-confirm')!.disabled, true)
  }))
