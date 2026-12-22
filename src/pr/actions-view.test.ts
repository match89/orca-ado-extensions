import { assert, test } from 'orca/testing'
import { find, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { actionHandlersOf, createItemActions } from '../board/item-actions'
import { ACTION_LABELS, problemsTitle } from '../shared/action-flow'
import type { ActionButton, ActionCustomize, ActionList, ActionPreview, ActionResult, ActionRunInput, ActionTarget } from '../shared/actions'
import { actionsCard } from './actions-view'

const TARGET: ActionTarget = { kind: 'pullRequest', org: 'contoso', projectId: 'p1', repoId: 'r1', prId: 4101 }
const WORKSPACE = { id: 'wt-1', name: 'feature/login' }
const SUMMARIZE: ActionButton = { key: 'summarize', title: 'Summarize', source: 'project', workspace: 'prSource', hash: 'h-sum', trusted: true, confirm: false, warning: null, blocked: null }
const REVIEW: ActionButton = { ...SUMMARIZE, key: 'review', title: 'Review it', hash: 'h-review', trusted: false, confirm: true }
const BLOCKED: ActionButton = { ...SUMMARIZE, key: 'fix', title: 'Fix the build', blocked: 'Needs a failed build.' }
const CUSTOMIZE: ActionCustomize = {
  cli: 'claude',
  model: null,
  effort: null,
  agentName: null,
  inputs: { focus: '' },
  workspace: 'prSource',
  branch: null,
  file: { cli: 'claude', model: null, effort: null, agentName: null, inputs: { focus: '' }, workspace: 'prSource' },
  inputDefs: [{ name: 'focus', title: 'Focus', default: null, options: null, required: true }],
  missing: [],
  clis: ['claude', 'copilot'],
  models: [],
  workspaces: ['prSource'],
  agents: {}
}
const PREVIEW: ActionPreview = { key: 'review', title: 'Review it', hash: 'h-review', trusted: false, agent: 'Claude', agentName: null, place: 'feature/login', context: ['the pull request'], prompt: 'Review !4101', warning: null, customize: CUSTOMIZE }
const SENT: ActionResult = { status: 'sent', agent: 'Claude', workspace: WORKSPACE }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const fake = (node: HTMLElement | null) => node as unknown as FakeNode
const keyed = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const off = (node: FakeNode | undefined) => node?.attributes.get('aria-disabled') === 'true'

function harness(listed: ActionList, preview: ActionPreview = PREVIEW) {
  const calls = { preview: [] as string[], run: [] as ActionRunInput[], ran: 0, opened: [] as string[] }
  let pending: ((value: ActionPreview) => void) | null = null
  let held = false
  const actions = createItemActions({
    requests: {
      actions: () => Promise.resolve(listed),
      previewAction: ({ key }) => {
        calls.preview.push(key)
        if (!held) return Promise.resolve(preview)
        return new Promise(resolve => (pending = resolve))
      },
      runAction: input => {
        calls.run.push(input)
        return Promise.resolve(SENT)
      },
      openWorkspace: ({ workspaceId }) => {
        calls.opened.push(workspaceId)
        return Promise.resolve({ opened: true })
      }
    },
    changed: () => undefined,
    ran: () => calls.ran++
  })
  const handlers = actionHandlersOf(() => actions)
  const render = () => fake(actionsCard(actions.state(), handlers))
  return {
    actions,
    calls,
    render,
    hold: () => (held = true),
    release: () => pending?.(preview)
  }
}

test('an untrusted action previews first, then runs only with the trust given', () =>
  withFakeDom(async () => {
    const t = harness({ actions: [SUMMARIZE, REVIEW], problems: [] })
    t.actions.follow(TARGET)
    await settle()
    fire(keyed(t.render(), 'action:press:review')!, 'click')
    await settle()
    assert.deepEqual(t.calls.preview, ['review'])
    assert.equal(t.calls.run.length, 0, 'a confirm action never runs from the button')
    const shown = t.render()
    assert.ok(textOf(shown).includes(ACTION_LABELS.trustNote))
    assert.ok(textOf(shown).includes('Review !4101'), 'the prompt shows before it runs')
    assert.ok(off(keyed(shown, 'action:press:summarize')), 'other actions wait while a preview is open')
    const run = keyed(shown, 'action:run')!
    assert.equal(textOf(run), ACTION_LABELS.trustAndRun)
    fire(run, 'click')
    await settle()
    assert.deepEqual(t.calls.run.map(({ key, hash, trust }) => ({ key, hash, trust })), [{ key: 'review', hash: 'h-review', trust: true }])
    assert.deepEqual(t.calls.run[0].target, TARGET)
    assert.equal(t.calls.ran, 1, 'a run asks for handed-back drafts again')
    const after = t.render()
    assert.equal(keyed(after, 'action:run'), undefined, 'the preview closes')
    assert.ok(textOf(after).includes('Claude is starting "Review it" in feature/login.'))
    fire(keyed(after, 'action:show')!, 'click')
    await settle()
    assert.deepEqual(t.calls.opened, ['wt-1'])
  }))

test('a trusted action without confirm runs straight from its button', () =>
  withFakeDom(async () => {
    const t = harness({ actions: [SUMMARIZE], problems: [] })
    t.actions.follow(TARGET)
    await settle()
    fire(keyed(t.render(), 'action:press:summarize')!, 'click')
    await settle()
    assert.equal(t.calls.preview.length, 0)
    assert.equal(t.calls.run.length, 1)
    assert.equal(t.calls.run[0].trust, undefined)
  }))

test('while a preview loads, buttons stay focusable but presses do nothing', () =>
  withFakeDom(async () => {
    const t = harness({ actions: [SUMMARIZE, REVIEW], problems: [] })
    t.actions.follow(TARGET)
    await settle()
    t.hold()
    fire(keyed(t.render(), 'action:press:review')!, 'click')
    const busy = t.render()
    const summarize = keyed(busy, 'action:press:summarize')!
    assert.ok(off(summarize))
    assert.equal(summarize.disabled, false, 'aria-disabled, not disabled, so focus stays')
    assert.ok(textOf(busy).includes('Working…'))
    fire(summarize, 'click')
    fire(keyed(busy, 'action:reload')!, 'click')
    assert.equal(t.calls.run.length, 0)
    t.release()
    await settle()
    assert.ok(keyed(t.render(), 'action:run'))
  }))

test('Customize holds the inputs, and Run waits until required ones are filled in', () =>
  withFakeDom(async () => {
    const t = harness({ actions: [REVIEW], problems: [] })
    t.actions.follow(TARGET)
    await settle()
    fire(keyed(t.render(), 'action:customize:review')!, 'click')
    await settle()
    const form = t.render()
    const run = keyed(form, 'action:run')!
    assert.ok(off(run), 'Focus is required and empty')
    assert.ok(textOf(form).includes(ACTION_LABELS.needsInput))
    fire(run, 'click')
    assert.equal(t.calls.run.length, 0)
    const focus = keyed(form, 'action:field:input-focus')!
    focus.value = 'the login flow'
    fire(focus, 'input')
    assert.ok(!off(run), 'Run follows the typing without a repaint')
    const extra = keyed(form, 'action:field:extra')!
    extra.value = 'Be brief.'
    fire(extra, 'input')
    const again = t.render()
    assert.equal(keyed(again, 'action:field:input-focus')!.value, 'the login flow', 'typed values outlive a repaint')
    fire(keyed(again, 'action:run')!, 'click')
    await settle()
    assert.equal(t.calls.run.length, 1)
    assert.equal(t.calls.run[0].trust, true)
    assert.deepEqual(t.calls.run[0].custom?.inputs, { focus: 'the login flow' })
    assert.equal(t.calls.run[0].custom?.extra, 'Be brief.')
  }))

test('blocked actions explain why, problems fold out, and no actions shows nothing', () =>
  withFakeDom(async () => {
    const t = harness({ actions: [BLOCKED], problems: [{ source: 'user', file: 'bad.md', message: 'No title.' }] })
    t.actions.follow(TARGET)
    await settle()
    const shown = t.render()
    const blocked = keyed(shown, 'action:press:fix')!
    assert.ok(off(blocked))
    assert.equal(blocked.title, 'Needs a failed build.')
    assert.ok(textOf(shown).includes('Needs a failed build.'))
    fire(blocked, 'click')
    assert.equal(t.calls.run.length, 0)
    const toggle = keyed(shown, 'action:problems')!
    assert.equal(textOf(toggle), problemsTitle(1))
    fire(toggle, 'click')
    assert.ok(textOf(t.render()).includes('~/bad.md: No title.'))

    const none = harness({ actions: [], problems: [] })
    none.actions.follow(TARGET)
    assert.equal(none.render(), null, 'nothing while the list loads')
    await settle()
    assert.equal(none.render(), null)
  }))
