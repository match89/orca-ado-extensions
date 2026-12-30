import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { NOW, prOf, reviewerOf } from '../panel/prs/fixtures'
import { reviewOf } from './fixtures'
import type { PrReview } from '../shared/reviews'
import { bannerNode, header, headerChips, initialsOf, orderedReviewers, overview, sectionBar, type HeaderModel } from './view'
import type { Section } from './tab-memory'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const keysOf = (root: FakeNode) => findAll(root, node => node.tagName === 'button').map(node => node.dataset.key)

function drawHeader(over: Partial<HeaderModel> = {}) {
  const calls: string[] = []
  const actions = {
    refresh: () => calls.push('refresh'),
    copyLink: () => calls.push('copyLink'),
    copyBranch: () => calls.push('copyBranch'),
    openInAdo: () => calls.push('openInAdo')
  }
  const node = fake(header({ prId: 4110, review: reviewOf(), loading: false, openable: true, now: NOW, locale: 'en', ...over }, actions))
  return { node, calls }
}

test('the header shows the id, title, repo, branches and author line of a loaded review', () =>
  withFakeDom(() => {
    const { node, calls } = drawHeader()
    assert.equal(textOf(find(node, item => item.className === 'pr-id')!), '!4110')
    assert.equal(textOf(find(node, item => item.tagName === 'h1')!), 'Harden the login redirect')
    const [where, who] = findAll(node, item => item.className.startsWith('head-meta')).map(textOf)
    assert.equal(where, 'web-apphotfix/1211-login-redirect→main')
    assert.match(who, /^GHGrace Hopper · opened .+ · loaded .+$/)
    assert.deepEqual(keysOf(node), ['refresh', 'copy-link', 'copy-branch', 'open'])
    for (const key of ['refresh', 'copy-link', 'copy-branch', 'open']) fire(byKey(node, key)!, 'click')
    assert.deepEqual(calls, ['refresh', 'copyLink', 'copyBranch', 'openInAdo'])
  }))

test('before the review loads the header offers only Refresh, which reads Refreshing… and is aria-disabled while loading', () =>
  withFakeDom(() => {
    const { node } = drawHeader({ review: null, loading: true })
    assert.equal(textOf(find(node, item => item.tagName === 'h1')!), 'Pull request')
    assert.deepEqual(keysOf(node), ['refresh'])
    assert.equal(textOf(byKey(node, 'refresh')!), 'Refreshing…')
    assert.equal(byKey(node, 'refresh')!.attributes.get('aria-disabled'), 'true')
    assert.equal(byKey(node, 'refresh')!.disabled, false, 'still focusable')
    assert.equal(byKey(drawHeader().node, 'refresh')!.attributes.get('aria-disabled'), 'false')
    assert.deepEqual(keysOf(drawHeader({ openable: false }).node), ['refresh', 'copy-link', 'copy-branch'], 'Open only when the link can be opened')
  }))

test('header chips show completed, draft, conflicts, auto-complete and my vote', () =>
  withFakeDom(() => {
    const chips = (review: PrReview) => headerChips(review).map(node => [textOf(fake(node)), fake(node).className])
    assert.deepEqual(chips(reviewOf()), [])
    const busy = reviewOf({ myVote: -5, pr: prOf(4110, { isDraft: true, mergeStatus: 'conflicts', autoComplete: true }) })
    assert.deepEqual(chips(busy), [
      ['Draft', 'chip neutral'],
      ['Merge conflicts', 'chip rejected'],
      ['Auto-complete set', 'chip info'],
      ['You: Waiting for author', 'chip waiting']
    ])
    assert.deepEqual(chips(reviewOf({ myVote: 10, pr: prOf(4110, { status: 'completed' }) })), [
      ['Completed', 'chip approved'],
      ['You: Approved', 'chip approved']
    ])
  }))

test('section tabs show their counts, mark the current one and choose on click', () =>
  withFakeDom(() => {
    const chosen: Section[] = []
    const labels = (bar: FakeNode) => findAll(bar, node => node.attributes.get('role') === 'tab').map(tab => [textOf(tab), tab.attributes.get('aria-selected')])
    const files = reviewOf().files.slice(0, 3)
    const bar = fake(sectionBar('files', reviewOf({ files, threadCount: 4 }), section => chosen.push(section)))
    assert.deepEqual(labels(bar), [
      ['Overview', 'false'],
      ['Walkthrough', 'false'],
      ['Files 3', 'true'],
      ['Comments 4', 'false'],
      ['Commits', 'false']
    ])
    assert.deepEqual(labels(fake(sectionBar('overview', reviewOf({ files, moreFiles: true }), () => {}))).map(([label]) => label)[2], 'Files 3+')
    assert.deepEqual(labels(fake(sectionBar('overview', null, () => {}))).map(([label]) => label), ['Overview', 'Walkthrough', 'Files', 'Comments', 'Commits'])
    fire(byKey(bar, 'section-comments')!, 'click')
    assert.deepEqual(chosen, ['comments'])
  }))

test('the overview shows the description or that there is none, and reviewers required first, then voters', () =>
  withFakeDom(() => {
    const names = (node: FakeNode) => findAll(node, item => item.className === 'reviewer-name').map(textOf)
    const reviewers = [reviewerOf('Ada', 0), reviewerOf('Bob', 10), reviewerOf('Cy', 0, { isRequired: true }), reviewerOf('Di', -5), reviewerOf('Ed', 0)]
    const node = fake(overview(reviewOf({ description: '  \n', pr: prOf(4110, { reviewers }) }), () => {}))
    assert.ok(findAll(node, item => textOf(item) === 'No description.').length > 0)
    assert.deepEqual(names(node), ['Cy', 'Bob', 'Di', 'Ada', 'Ed'])
    assert.deepEqual(orderedReviewers(reviewers).map(reviewer => reviewer.name), ['Cy', 'Bob', 'Di', 'Ada', 'Ed'])
    assert.equal(textOf(find(node, item => item.className === 'reviewer')!), 'CCyNo vote · required')

    const empty = fake(overview(reviewOf({ pr: prOf(4110, { reviewers: [] }) }), () => {}))
    assert.ok(findAll(empty, item => textOf(item) === 'No reviewers yet.').length > 0)
    assert.equal(findAll(empty, item => textOf(item) === 'No description.').length, 0)

    const crowd = Array.from({ length: 101 }, (_, index) => reviewerOf(`Reviewer ${index}`, 0))
    const capped = fake(overview(reviewOf({ pr: prOf(4110, { reviewers: crowd }) }), () => {}))
    assert.equal(names(capped).length, 100)
    assert.ok(findAll(capped, item => textOf(item) === 'Showing 100 of 101 reviewers.').length > 0)
  }))

test('the overview puts extra cards under the description, beside the reviewers', () =>
  withFakeDom(() => {
    const extra = document.createElement('section')
    extra.className = 'card extra'
    const node = fake(overview(reviewOf(), () => {}, [extra]))
    const main = find(node, item => item.className === 'overview-main')!
    assert.deepEqual(main.children.map(child => child.className), ['card', 'card extra'])
    assert.equal(textOf(main.children[0].children[0]), 'Description')
  }))

test('the overview puts aside cards under the reviewers', () =>
  withFakeDom(() => {
    const aside = document.createElement('section')
    aside.className = 'card aside'
    const node = fake(overview(reviewOf(), () => {}, [], [aside as HTMLElement]))
    const side = find(node, item => item.className === 'overview-side')!
    assert.deepEqual(side.children.map(child => child.className), ['card', 'card aside'])
    assert.equal(textOf(side.children[0].children[0]), 'Reviewers')
  }))

test('the header adds the given chips after its own', () =>
  withFakeDom(() => {
    const chipsOf = (node: FakeNode) => find(node, item => item.className === 'chips')?.children.map(chip => [textOf(chip), chip.className])
    const { node } = drawHeader({ review: reviewOf({ myVote: 10 }), chips: [{ text: '1 check failed', tone: 'rejected' }] })
    assert.deepEqual(chipsOf(node), [
      ['You: Approved', 'chip approved'],
      ['1 check failed', 'chip rejected']
    ])
    assert.deepEqual(chipsOf(drawHeader({ chips: [{ text: 'Checks passed', tone: 'approved' }] }).node), [['Checks passed', 'chip approved']])
    assert.equal(chipsOf(drawHeader({ chips: [] }).node), undefined)
  }))

test('initials skip bracketed prefixes and fall back to a question mark', () => {
  assert.equal(initialsOf('Grace Hopper'), 'GH')
  assert.equal(initialsOf('[contoso]\\Web Team Leads'), 'WT')
  assert.equal(initialsOf('élodie'), 'É')
  assert.equal(initialsOf('  '), '?')
})

test('a danger banner is an alert, others a status, and both can be dismissed', () =>
  withFakeDom(() => {
    let dismissed = 0
    const danger = fake(bannerNode('Could not load.', 'danger', () => (dismissed += 1)))
    assert.deepEqual([danger.attributes.get('role'), textOf(danger)], ['alert', 'Could not load.'])
    assert.equal(fake(bannerNode('Copied.', 'success', () => {})).attributes.get('role'), 'status')
    fire(find(danger, node => node.attributes.get('aria-label') === 'Dismiss')!, 'click')
    assert.equal(dismissed, 1)
  }))
