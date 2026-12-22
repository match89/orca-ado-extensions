import { assert, test } from 'orca/testing'
import { find, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { HANDBACK_LABELS, publishLabel } from '../shared/action-flow'
import { SUMMARY_INDEX, type Handback, type HandbackResult, type HandbackTarget, type PrTarget, type PublishReviewInput } from '../shared/handback'
import { MAX_REVIEW_COMMENT, type VoteChoice } from '../shared/reviews'
import { agentReviewCard, createPrHandback, type HandbackHandlers } from './handback-view'

const TARGET: PrTarget = { kind: 'pullRequest', org: 'contoso', projectId: 'p1', repoId: 'r1', prId: 4101 }
const REVIEW: Handback = {
  id: 'hb-1',
  actionTitle: 'Review it',
  output: 'reviewComments',
  workspace: { id: 'wt-1', name: 'feature/login' },
  startedAt: 0,
  state: {
    status: 'ready',
    hash: 'h1',
    posted: [1],
    draft: {
      kind: 'reviewComments',
      summary: 'Looks fine overall.',
      vote: 'suggestions',
      comments: [
        { file: '/src/a.ts', line: 4, side: 'new', text: 'Rename this.' },
        { file: '/src/b.ts', line: null, side: null, text: 'Already posted.' },
        { file: null, line: null, side: null, text: 'Add tests.' }
      ]
    }
  }
}
const WAITING: Handback = { ...REVIEW, id: 'hb-2', state: { status: 'waiting' } }
const INVALID: Handback = { ...REVIEW, id: 'hb-3', state: { status: 'invalid', message: 'output.json is not JSON.' } }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const fake = (node: HTMLElement | null) => node as unknown as FakeNode
const keyed = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const off = (node: FakeNode | undefined) => node?.attributes.get('aria-disabled') === 'true'

function harness(lists: Handback[][] = [[REVIEW]], voteOff: string | null = null) {
  const calls = { list: 0, publish: [] as PublishReviewInput[], dismiss: [] as string[], published: 0, votes: [] as VoteChoice[], changed: 0 }
  let result: HandbackResult = { status: 'done', message: 'Published 2 comments.' }
  const handback = createPrHandback({
    target: TARGET,
    requests: {
      handbacks: () => {
        calls.list++
        return Promise.resolve(lists.length > 1 ? lists.shift()! : lists[0])
      },
      publishReview: input => {
        calls.publish.push(input)
        return Promise.resolve(result)
      },
      dismissHandback: ({ id }) => {
        calls.dismiss.push(id)
        return Promise.resolve({ ok: true })
      }
    },
    changed: () => calls.changed++,
    published: () => calls.published++
  })
  const handlers: HandbackHandlers = {
    reload: () => void handback.reload(),
    edit: (id, change) => handback.edit(id, change),
    publish: id => void handback.publish(id),
    dismiss: id => void handback.dismiss(id),
    vote: choice => calls.votes.push(choice),
    open: () => undefined
  }
  return { handback, calls, render: () => fake(agentReviewCard(handback.state(), handlers, voteOff)), resultWith: (next: HandbackResult) => (result = next) }
}

test('the Agent review publishes only the ticked parts, with the edited text', () =>
  withFakeDom(async () => {
    const t = harness()
    await t.handback.reload()
    const card = t.render()
    assert.ok(textOf(card).includes('Agent review'))
    assert.ok(textOf(card).includes('From feature/login'))
    const posted = keyed(card, 'handback:on:hb-1:1')!
    assert.ok(posted.checked && off(posted), 'a posted comment stays ticked and fixed')
    assert.ok(keyed(card, 'handback:text:hb-1:1')!.readOnly)
    const publish = keyed(card, 'handback:publish:hb-1')!
    assert.equal(textOf(publish), publishLabel(2), 'the unposted comments start ticked; the summary not')

    const text = keyed(card, 'handback:text:hb-1:0')!
    text.value = 'Rename this to loginUser.'
    fire(text, 'input')
    const third = keyed(card, 'handback:on:hb-1:2')!
    third.checked = false
    fire(third, 'change')
    const summary = keyed(card, 'handback:summary-on:hb-1')!
    summary.checked = true
    fire(summary, 'change')
    assert.equal(textOf(publish), publishLabel(2), 'the count follows the ticks without a repaint')

    const again = t.render()
    assert.equal(keyed(again, 'handback:text:hb-1:0')!.value, 'Rename this to loginUser.', 'edits outlive a repaint')
    assert.equal(keyed(again, 'handback:on:hb-1:2')!.checked, false)
    fire(keyed(again, 'handback:publish:hb-1')!, 'click')
    await settle()
    assert.deepEqual(t.calls.publish, [
      {
        target: TARGET,
        id: 'hb-1',
        hash: 'h1',
        summary: 'Looks fine overall.',
        comments: [
          { index: 0, text: 'Rename this to loginUser.' },
          { index: 1, text: 'Already posted.' }
        ]
      }
    ])
    assert.equal(t.calls.published, 1, 'the pull request reads again for the new threads')
    assert.equal(t.calls.list, 2, 'the drafts read again after a publish')
    assert.ok(textOf(t.render()).includes('Published 2 comments.'))
  }))

test('Publish waits while nothing is ticked or a ticked comment is too long, and a refusal does not reload the pull request', () =>
  withFakeDom(async () => {
    const t = harness()
    await t.handback.reload()
    const card = t.render()
    const publish = keyed(card, 'handback:publish:hb-1')!
    const text = keyed(card, 'handback:text:hb-1:0')!
    text.value = 'x'.repeat(MAX_REVIEW_COMMENT + 1)
    fire(text, 'input')
    assert.ok(off(publish))
    fire(publish, 'click')
    await settle()
    assert.equal(t.calls.publish.length, 0)
    text.value = 'Short.'
    fire(text, 'input')
    for (const index of [0, 2]) {
      const box = keyed(card, `handback:on:hb-1:${index}`)!
      box.checked = false
      fire(box, 'change')
    }
    assert.ok(off(publish))
    assert.equal(textOf(publish), publishLabel(0))
    const box = keyed(card, 'handback:on:hb-1:0')!
    box.checked = true
    fire(box, 'change')
    t.resultWith({ status: 'refused', message: 'The draft changed.' })
    fire(publish, 'click')
    await settle()
    assert.equal(t.calls.publish.length, 1)
    assert.equal(t.calls.published, 0)
    assert.ok(textOf(t.render()).includes('The draft changed.'))
  }))

test('the handback event reloads only for this pull request, and typing survives an unchanged draft', () =>
  withFakeDom(async () => {
    const changed: Handback = { ...REVIEW, state: { ...REVIEW.state, hash: 'h2', posted: [1, SUMMARY_INDEX] } as Handback['state'] }
    const t = harness([[REVIEW], [REVIEW], [changed]])
    await t.handback.reload()
    const text = keyed(t.render(), 'handback:text:hb-1:0')!
    text.value = 'Typed.'
    fire(text, 'input')
    const other: HandbackTarget = { ...TARGET, prId: 9 }
    t.handback.changed(other)
    t.handback.changed({ kind: 'workItem', org: 'contoso', id: 4101 })
    await settle()
    assert.equal(t.calls.list, 1)
    t.handback.changed({ ...TARGET })
    await settle()
    assert.equal(t.calls.list, 2)
    assert.equal(keyed(t.render(), 'handback:text:hb-1:0')!.value, 'Typed.', 'same hash keeps the edits')
    t.handback.changed(TARGET)
    await settle()
    const fresh = t.render()
    assert.equal(keyed(fresh, 'handback:text:hb-1:0')!.value, 'Rename this.', 'a new draft starts over')
    assert.ok(off(keyed(fresh, 'handback:summary-on:hb-1')), 'the posted summary is fixed')
  }))

test('a suggested vote applies through the tab, unless votes are off', () =>
  withFakeDom(async () => {
    const t = harness()
    await t.handback.reload()
    fire(keyed(t.render(), 'handback:vote:hb-1')!, 'click')
    assert.deepEqual(t.calls.votes, ['suggestions'])
    const draft = harness([[REVIEW]], 'Votes are off while a pull request is a draft.')
    await draft.handback.reload()
    const apply = keyed(draft.render(), 'handback:vote:hb-1')!
    assert.ok(off(apply))
    assert.equal(apply.title, 'Votes are off while a pull request is a draft.')
    fire(apply, 'click')
    assert.deepEqual(draft.calls.votes, [])
  }))

test('waiting and unreadable drafts can be checked again or dismissed, and none shows nothing', () =>
  withFakeDom(async () => {
    const t = harness([[WAITING, INVALID], [INVALID], []])
    assert.equal(t.render(), null, 'nothing while loading')
    await t.handback.reload()
    const card = t.render()
    assert.ok(textOf(card).includes("Review it: waiting for the agent's draft in feature/login."))
    assert.ok(textOf(card).includes('output.json is not JSON.'))
    assert.ok(textOf(card).includes(HANDBACK_LABELS.invalidHint))
    fire(keyed(card, 'handback:forget:hb-2')!, 'click')
    await settle()
    assert.deepEqual(t.calls.dismiss, ['hb-2'])
    fire(keyed(t.render(), 'handback:reload:hb-3')!, 'click')
    await settle()
    assert.equal(t.render(), null)
  }))
