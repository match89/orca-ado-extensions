import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { reviewOf } from '../panel/prs/review/fixtures'
import { OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import { PR_TEMPLATE } from '../shared/share/template'
import type { ShareRequest, ShareResult, SharePrefsView } from '../shared/share/types'
import type { Identity } from '../shared/types'
import { createShareSheet, shareSuggestions, type ShareHost } from './share-sheet'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

const ADA: Identity = { id: 'u-ada', displayName: 'Ada Lovelace', uniqueName: 'ada@contoso.com', kind: 'user' }

function prefsOf(over: Partial<SharePrefsView> = {}): SharePrefsView {
  return { template: PR_TEMPLATE, channels: [], prefs: { destinations: [] }, tenantId: null, ...over }
}

function harness(options: { prefs?: () => Promise<SharePrefsView>; send?: () => Promise<{ results: ShareResult[] }>; opened?: { opened: boolean; reason?: string } } = {}) {
  const calls: string[] = []
  const sent: ShareRequest[] = []
  const host: ShareHost = {
    prefs: org => {
      calls.push(`prefs ${org}`)
      return options.prefs ? options.prefs() : Promise.resolve(prefsOf())
    },
    people: (_org, query) => {
      calls.push(`people ${query}`)
      return Promise.resolve([ADA])
    },
    send: request => {
      calls.push('send')
      sent.push(request)
      return options.send ? options.send() : Promise.resolve({ results: [{ destination: 'copy', ok: true, text: 'Copied.' }] })
    },
    openExternal: url => {
      calls.push(`open ${url.split('?')[0]}`)
      return Promise.resolve(options.opened ?? { opened: true })
    },
    openUrl: () => {}
  }
  const sheet = createShareSheet(host)
  return { sheet, node: fake(sheet.node), calls, sent }
}

test('suggestions are the reviewers without the author', () => {
  const review = reviewOf()
  const ids = shareSuggestions(review).map(identity => identity.id)
  assert.ok(!ids.includes('u-grace'))
  assert.ok(ids.includes('u-contoso'))
})

test('opening loads preferences and shows the remembered destinations and the preview', () =>
  withFakeDom(async () => {
    const t = harness({ prefs: () => Promise.resolve(prefsOf({ prefs: { destinations: [{ kind: 'copy' }] } })) })
    t.sheet.open('contoso', reviewOf())
    assert.equal(t.node.hidden, false)
    assert.match(textOf(t.node), /Loading share options/)
    await tick()
    assert.deepEqual(t.calls, ['prefs contoso'])
    assert.equal(byKey(t.node, 'dest:copy')?.checked, true)
    assert.match(textOf(t.node), /Preview/)
    assert.equal(byKey(t.node, 'share-send')?.attributes.get('aria-disabled'), undefined)
  }))

test('Share stays off with no destination and sends nothing', () =>
  withFakeDom(async () => {
    const t = harness()
    t.sheet.open('contoso', reviewOf())
    await tick()
    const go = byKey(t.node, 'share-send')!
    assert.equal(go.attributes.get('aria-disabled'), 'true')
    fire(go, 'click')
    assert.ok(!t.calls.includes('send'))
  }))

test('Share sends the pull request key and destinations, and shows the results', () =>
  withFakeDom(async () => {
    const t = harness({ prefs: () => Promise.resolve(prefsOf({ prefs: { destinations: [{ kind: 'copy' }] } })) })
    t.sheet.open('contoso', reviewOf())
    await tick()
    fire(byKey(t.node, 'share-send')!, 'click')
    assert.equal(t.sent.length, 1)
    assert.deepEqual(t.sent[0].keys, ['pr:proj-web/repo-web/4110'])
    assert.deepEqual(t.sent[0].destinations, [{ kind: 'copy' }])
    assert.equal(t.sent[0].kind, 'pr')
    assert.match(textOf(t.node), /Sharing…/)
    await tick()
    assert.match(textOf(t.node), /Copied\./)
    assert.equal(textOf(byKey(t.node, 'share-send')!), 'Share')
  }))

test('a Teams chat opens inside the click, before the send answers', () =>
  withFakeDom(async () => {
    const t = harness({
      prefs: () => Promise.resolve(prefsOf({ prefs: { destinations: [{ kind: 'chat', people: [ADA] }] } })),
      send: () => new Promise(() => {})
    })
    t.sheet.open('contoso', reviewOf())
    await tick()
    fire(byKey(t.node, 'share-send')!, 'click')
    assert.deepEqual(t.calls.slice(1), ['open https://teams.microsoft.com/l/chat/0/0', 'send'])
    await tick()
    assert.match(textOf(t.node), /Opened a Teams chat\./)
  }))

test('a refused link explains itself and opens again from its own button', () =>
  withFakeDom(async () => {
    const t = harness({
      prefs: () => Promise.resolve(prefsOf({ prefs: { destinations: [{ kind: 'chat', people: [ADA] }] } })),
      opened: { opened: false, reason: 'consent-unavailable' }
    })
    t.sheet.open('contoso', reviewOf())
    await tick()
    fire(byKey(t.node, 'share-send')!, 'click')
    await tick()
    assert.ok(textOf(t.node).includes(OPEN_LINK_UNAVAILABLE))
    fire(byKey(t.node, 'retry:chat')!, 'click')
    assert.equal(t.calls.filter(call => call.startsWith('open ')).length, 2)
    await tick()
  }))

test('adding reviewers picks from suggestions and search, and can mark them required', () =>
  withFakeDom(async () => {
    const t = harness()
    t.sheet.open('contoso', reviewOf())
    await tick()
    const box = byKey(t.node, 'dest:reviewers')!
    box.checked = true
    fire(box, 'change')
    assert.ok(byKey(t.node, 'add:reviewerPeople:u-contoso'))
    assert.equal(byKey(t.node, 'add:reviewerPeople:u-grace'), undefined, 'the author is not suggested')
    fire(byKey(t.node, 'add:reviewerPeople:u-contoso')!, 'click')
    assert.ok(byKey(t.node, 'remove:reviewerPeople:u-contoso'))
    const search = byKey(t.node, 'search:reviewerPeople')!
    search.value = 'ada'
    fire(search, 'input')
    fire(search, 'keydown', { key: 'Enter' })
    await tick()
    assert.ok(t.calls.includes('people ada'))
    fire(byKey(t.node, 'add:reviewerPeople:u-ada')!, 'click')
    const required = byKey(t.node, 'required:reviewerPeople:u-ada')!
    required.checked = true
    fire(required, 'change')
    fire(byKey(t.node, 'share-send')!, 'click')
    const destination = t.sent[0].destinations[0]
    assert.equal(destination.kind, 'reviewers')
    assert.deepEqual(
      destination.kind === 'reviewers' ? destination.people.map(person => [person.id, person.required]) : [],
      [
        ['u-contoso', false],
        ['u-ada', true]
      ]
    )
    await tick()
  }))

test('a failed preferences read offers Try again', () =>
  withFakeDom(async () => {
    let fail = true
    const t = harness({ prefs: () => (fail ? Promise.reject(new Error('Offline.')) : Promise.resolve(prefsOf())) })
    t.sheet.open('contoso', reviewOf())
    await tick()
    assert.match(textOf(t.node), /Offline\./)
    fail = false
    fire(byKey(t.node, 'share-retry')!, 'click')
    await tick()
    assert.ok(byKey(t.node, 'share-send'))
  }))

test('Escape closes the sheet and a late answer is ignored', () =>
  withFakeDom(async () => {
    let answer: (value: { results: ShareResult[] }) => void = () => {}
    const t = harness({
      prefs: () => Promise.resolve(prefsOf({ prefs: { destinations: [{ kind: 'copy' }] } })),
      send: () => new Promise(resolve => (answer = resolve))
    })
    t.sheet.open('contoso', reviewOf())
    await tick()
    fire(byKey(t.node, 'share-send')!, 'click')
    fire(byKey(t.node, 'share-send')!, 'keydown', { key: 'Escape' })
    assert.equal(t.sheet.isOpen(), false)
    assert.equal(t.node.hidden, true)
    answer({ results: [{ destination: 'copy', ok: true, text: 'Copied.' }] })
    await tick()
    assert.equal(findAll(t.node, () => true).length, 0)
  }))

test('when focus fell to the page, a redraw puts it back in the sheet', () =>
  withFakeDom(async () => {
    const t = harness()
    t.sheet.open('contoso', reviewOf())
    await tick()
    const page = document as unknown as { body: FakeNode; activeElement: FakeNode | null }
    page.activeElement = page.body
    const box = byKey(t.node, 'dest:copy')!
    box.checked = true
    fire(box, 'change')
    assert.equal(page.activeElement, byKey(t.node, 'share-close'))
  }))
