import { assert, test } from 'orca/testing'
import { ACTION_LABELS, draftOf, MODEL_OTHER, problemsTitle } from '../shared/action-flow'
import type { ActionButton, ActionCustom, ActionCustomize, ActionList, ActionPreview, ActionResult, ActionRunInput, ActionTarget } from '../shared/actions'
import type { StartRepos, StartRefused, WorkspaceRef } from '../shared/work'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from './fake-dom'
import { actionsSection, actionTargetOf, createItemActions, type ActionHandlers, type ActionsState } from './item-actions'

const ORG = 'contoso'
const STORY = 4211
const WORKSPACE: WorkspaceRef = { id: 'wt-4211', name: 'feature/4211-add-vehicle-search-filters' }
const REPOS: StartRepos = { repos: [{ key: 'web-app', name: 'web-app', detail: 'Fabrikam Web', source: 'pr' }], selected: 'web-app', clone: { folder: '~/orca/repos' } }
const PLAN: ActionButton = { key: 'plan', title: 'Plan the change', source: 'project', workspace: 'newBranch', hash: 'h-plan', trusted: true, confirm: false, warning: null, blocked: null }
const REVIEW: ActionButton = { ...PLAN, key: 'review', title: 'Review the story', hash: 'h-review', trusted: false, confirm: true }
const BLOCKED: ActionButton = { ...PLAN, key: 'fix', title: 'Fix the build', source: 'user', blocked: 'Needs a linked pull request.' }
const LISTED: ActionList = { actions: [PLAN, REVIEW], problems: [] }
const CUSTOMIZE: ActionCustomize = {
  cli: 'claude',
  model: null,
  effort: null,
  agentName: null,
  inputs: { focus: '' },
  workspace: 'newBranch',
  branch: 'feature/4211-add-vehicle-search-filters',
  file: { cli: 'claude', model: null, effort: null, agentName: null, inputs: { focus: '' }, workspace: 'newBranch' },
  inputDefs: [{ name: 'focus', title: 'Focus', default: null, options: null, required: false }],
  missing: [],
  clis: ['claude', 'copilot'],
  models: [
    { id: 'gpt-5', label: 'GPT-5', description: 'Powerful', efforts: [{ value: 'low', label: 'low', description: 'Quick.' }, { value: 'high', label: 'high', description: 'Thorough.' }], defaultEffort: 'low' },
    { id: 'gpt-5-mini', label: 'GPT-5 mini', description: '', efforts: [], defaultEffort: null }
  ],
  workspaces: ['newBranch', 'current'],
  agents: { copilot: ['reviewer'], claude: [] }
}
const PREVIEW: ActionPreview = { key: 'review', title: 'Review the story', hash: 'h-review', trusted: false, agent: 'Claude', agentName: null, place: 'a new branch', context: ['the work item'], prompt: 'Review #4211', warning: 'Runs outside the sandbox.', customize: CUSTOMIZE }
const CREATED: ActionResult = { status: 'created', branch: WORKSPACE.name, agent: 'Claude', workspace: WORKSPACE }
const SENT: ActionResult = { status: 'sent', agent: 'Claude', workspace: WORKSPACE }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const fake = (node: HTMLElement | null) => node as unknown as FakeNode

function harness(lists: (ActionList | Error)[] = [LISTED]) {
  const calls = { list: [] as ActionTarget[], preview: [] as string[], custom: [] as (ActionCustom | undefined)[], run: [] as ActionRunInput[], created: [] as WorkspaceRef[], ran: 0, changed: 0 }
  let preview: ActionPreview | StartRefused = PREVIEW
  let result: ActionResult | Error = CREATED
  const actions = createItemActions({
    requests: {
      actions: ({ target }) => {
        calls.list.push(target)
        const next = lists.length > 1 ? lists.shift()! : lists[0]
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
      },
      previewAction: ({ key, custom }) => {
        calls.preview.push(key)
        calls.custom.push(custom)
        return Promise.resolve(preview)
      },
      runAction: input => {
        calls.run.push(input)
        return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
      },
      openWorkspace: () => Promise.resolve({ opened: true }),
    },
    changed: () => calls.changed++,
    created: workspace => calls.created.push(workspace),
    ran: () => calls.ran++,
  })
  return {
    actions,
    calls,
    previewWith: (next: ActionPreview | StartRefused) => (preview = next),
    resultWith: (next: ActionResult | Error) => (result = next),
  }
}

const target: ActionTarget = { kind: 'workItem', org: ORG, id: STORY }

test('the action target waits for the workspace lookup, then names the repo picked for a start', () => {
  assert.equal(actionTargetOf(ORG, STORY, { lookup: { status: 'loading' }, picker: null }), null)
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: null }, picker: null }), target)
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: null }, picker: { mode: 'known', repos: REPOS, key: 'web-app', also: [] } }), { ...target, repo: 'web-app' })
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: null }, picker: { mode: 'known', repos: REPOS, key: 'web-app', also: ['web-app', 'api'] } }), { ...target, repo: 'web-app', also: ['api'] }, 'the ticked other repos go along')
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: null }, picker: { mode: 'list', repos: REPOS, key: null, also: [] } }), target, 'no repo picked yet')
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: null }, picker: { mode: 'clone', repos: REPOS, targets: 'loading', projectId: 'p', repoId: 'r' } }), target, 'a clone has no repo in Orca yet')
  assert.deepEqual(actionTargetOf(ORG, STORY, { lookup: { status: 'ready', workspace: WORKSPACE }, picker: { mode: 'known', repos: REPOS, key: 'web-app', also: [] } }), target, 'a linked workspace decides the repo')
})

test('actions read the list once per target and drop a reply for a target since left', async () => {
  const t = harness([LISTED, { actions: [PLAN], problems: [] }])
  t.actions.follow(null)
  assert.equal(t.calls.list.length, 0, 'nothing is read before the target is known')
  t.actions.follow(target)
  t.actions.follow({ ...target })
  t.actions.follow({ ...target, repo: 'web-app' })
  assert.deepEqual(t.calls.list, [target, { ...target, repo: 'web-app' }])
  await settle()
  const { listing } = t.actions.state()
  assert.deepEqual(listing, { status: 'ready', listed: { actions: [PLAN], problems: [] } }, 'the first reply came for a target already left')
})

test('a plain action runs at once; a run that created a workspace links it, reloads the list and expects a draft', async () => {
  const t = harness()
  t.actions.follow(target)
  await settle()
  await t.actions.press(PLAN)
  assert.deepEqual(t.calls.preview, [])
  assert.deepEqual(t.calls.run, [{ target, key: 'plan', hash: 'h-plan' }])
  assert.deepEqual(t.calls.created, [WORKSPACE])
  assert.equal(t.calls.ran, 1)
  await settle()
  assert.equal(t.calls.list.length, 2, 'the list reloads once the item has a workspace')
  assert.deepEqual(t.actions.state().notice, { tone: 'success', text: `${WORKSPACE.name} is open, and Claude is starting "Plan the change".`, show: WORKSPACE })
  assert.equal(t.actions.state().busy, false)
})

test('a run sent to the linked workspace neither links nor reloads, unless it trusted the file', async () => {
  const t = harness()
  t.resultWith(SENT)
  t.actions.follow(target)
  await settle()
  await t.actions.run(PLAN, false)
  await settle()
  assert.deepEqual(t.calls.created, [])
  assert.equal(t.calls.list.length, 1)
  assert.equal(t.calls.ran, 1)
  await t.actions.run(REVIEW, true)
  await settle()
  assert.deepEqual(t.calls.run[1], { target, key: 'review', hash: 'h-review', trust: true })
  assert.equal(t.calls.list.length, 2, 'trusting changes the list')
})

test('a refused run reloads the list but expects no draft, and a failed run says why', async () => {
  const t = harness()
  t.resultWith({ status: 'refused', message: 'The workspace is busy.', tone: 'warning', workspace: WORKSPACE })
  t.actions.follow(target)
  await settle()
  await t.actions.run(PLAN, false)
  assert.equal(t.calls.ran, 0)
  assert.deepEqual(t.calls.created, [WORKSPACE])
  assert.deepEqual(t.actions.state().notice, { tone: 'warning', text: 'The workspace is busy.', show: WORKSPACE })
  t.resultWith(new Error('The worker stopped.'))
  await t.actions.run(PLAN, false)
  assert.deepEqual(t.actions.state().notice, { tone: 'danger', text: 'The worker stopped.' })
  assert.equal(t.actions.state().busy, false)
})

test('an action to confirm shows its prompt first, and a refused preview says why', async () => {
  const t = harness()
  t.actions.follow(target)
  await settle()
  await t.actions.press(REVIEW)
  assert.deepEqual(t.calls.preview, ['review'])
  assert.deepEqual(t.calls.run, [])
  assert.equal(t.actions.state().preview, PREVIEW)
  t.actions.cancel()
  assert.equal(t.actions.state().preview, null)
  t.previewWith({ status: 'refused', message: 'Open the item in a repository first.', tone: 'warning' })
  await t.actions.press(REVIEW)
  assert.equal(t.actions.state().preview, null)
  assert.deepEqual(t.actions.state().notice, { tone: 'warning', text: 'Open the item in a repository first.' })
})

test('a failed list read shows why, and nothing changes after dispose', async () => {
  const t = harness([new Error('Azure DevOps is down.')])
  t.actions.follow(target)
  await settle()
  assert.deepEqual(t.actions.state().listing, { status: 'failed', message: 'Azure DevOps is down.' })
  const changed = t.calls.changed
  t.actions.dispose()
  t.actions.toggleProblems()
  assert.equal(t.calls.changed, changed)
})

function view(state: Partial<ActionsState>, disabled = false) {
  const calls: string[] = []
  const handlers: ActionHandlers = {
    reload: () => calls.push('reload'),
    press: action => calls.push(`press ${action.key}`),
    run: shown => calls.push(`run ${shown.key}`),
    cancel: () => calls.push('cancel'),
    show: workspace => calls.push(`show ${workspace.id}`),
    toggleProblems: () => calls.push('toggleProblems'),
    customize: action => calls.push(`customize ${action.key}`),
    toggleCustomize: () => calls.push('toggleCustomize'),
    edit: change => calls.push(`edit ${change.field}=${change.value}`),
    update: () => calls.push('update'),
    reset: () => calls.push('reset'),
  }
  const full: ActionsState = { listing: { status: 'ready', listed: LISTED }, preview: null, notice: null, busy: false, problemsOpen: false, customizing: false, draft: null, pressed: null, ...state }
  return { node: fake(actionsSection(full, handlers, disabled)), calls }
}

const named = (root: FakeNode, text: string) => find(root, node => node.tagName === 'button' && textOf(node) === text)!

test('the actions section shows nothing while loading or when nothing applies', () => {
  withFakeDom(() => {
    assert.equal(view({ listing: { status: 'loading' } }).node, null)
    assert.equal(view({ listing: { status: 'ready', listed: { actions: [], problems: [] } } }).node, null)
    assert.equal(textOf(view({ listing: { status: 'failed', message: 'Azure DevOps is down.' } }).node), 'Azure DevOps is down.')
  })
})

test('each action is a button; a blocked one is off and says why', () => {
  withFakeDom(() => {
    const { node, calls } = view({ listing: { status: 'ready', listed: { actions: [PLAN, BLOCKED], problems: [] } } })
    const plan = named(node, 'Plan the change')
    const fix = named(node, 'Fix the build')
    assert.equal(plan.disabled, false)
    assert.equal(fix.disabled, true)
    assert.equal(fix.title, 'Needs a linked pull request.')
    assert.ok(textOf(node).includes('Needs a linked pull request.'), 'the reason is also written out')
    fire(plan, 'click')
    fire(find(node, each => each.attributes.get('aria-label') === ACTION_LABELS.reload)!, 'click')
    assert.deepEqual(calls, ['press plan', 'reload'])
    const user = view({ listing: { status: 'ready', listed: { actions: [{ ...PLAN, source: 'user' }], problems: [] } } })
    assert.equal(named(user.node, 'Plan the change').title, ACTION_LABELS.userAction)
  })
})

test('a preview shows the prompt to check, with Trust and run for a file not yet trusted', () => {
  withFakeDom(() => {
    const { node, calls } = view({ preview: PREVIEW })
    const text = textOf(node)
    for (const part of ['Agent: Claude', 'Runs outside the sandbox.', 'Review #4211', ACTION_LABELS.trustNote]) assert.ok(text.includes(part), part)
    assert.equal(named(node, 'Plan the change').disabled, true, 'other actions wait for the preview')
    fire(named(node, ACTION_LABELS.trustAndRun), 'click')
    fire(named(node, ACTION_LABELS.cancel), 'click')
    assert.deepEqual(calls, ['run review', 'cancel'])
    const trusted = view({ preview: { ...PREVIEW, trusted: true, warning: null } })
    assert.ok(named(trusted.node, ACTION_LABELS.run))
    assert.ok(!textOf(trusted.node).includes(ACTION_LABELS.trustNote))
  })
})

test('the notice after a run opens its workspace, and problems fold open', () => {
  withFakeDom(() => {
    const problems = [{ source: 'project' as const, file: '.github/ado-actions/broken.md', message: 'No prompt.' }]
    const { node, calls } = view({ notice: { tone: 'success', text: 'Started.', show: WORKSPACE }, listing: { status: 'ready', listed: { actions: [PLAN], problems } } })
    fire(named(node, 'Show it'), 'click')
    const toggle = named(node, problemsTitle(1))
    assert.equal(toggle.attributes.get('aria-expanded'), 'false')
    assert.ok(!textOf(node).includes('No prompt.'))
    fire(toggle, 'click')
    assert.deepEqual(calls, [`show ${WORKSPACE.id}`, 'toggleProblems'])
    const open = view({ problemsOpen: true, listing: { status: 'ready', listed: { actions: [], problems } } })
    assert.ok(textOf(open.node).includes('No prompt.'))
  })
})

test('the whole section is off while the item saves or an action runs', () => {
  withFakeDom(() => {
    for (const { node } of [view({}, true), view({ busy: true })]) {
      assert.deepEqual(findAll(node, each => each.tagName === 'button').map(each => each.disabled), [true, true, true, true, true])
    }
  })
})

test('Customize opens the form; edits stay in the form until Update previews them, and Run sends them', async () => {
  const t = harness()
  t.actions.follow(target)
  await settle()
  await t.actions.customize(PLAN)
  assert.equal(t.actions.state().customizing, true)
  assert.deepEqual(t.calls.custom, [undefined], 'the first preview shows what a plain click would do')
  t.actions.edit({ field: 'pickModel', value: 'gpt-5', models: CUSTOMIZE.models })
  t.actions.edit({ field: 'effort', value: 'high' })
  const changed = t.calls.changed
  t.actions.edit({ field: 'input', name: 'focus', value: 'filters' })
  t.actions.edit({ field: 'extra', value: 'Be brief.' })
  assert.equal(t.calls.changed, changed, 'typing repaints nothing')
  await t.actions.update()
  const sent = { cli: 'claude', model: 'gpt-5', effort: 'high', agentName: null, inputs: { focus: 'filters' }, workspace: 'newBranch', branch: 'feature/4211-add-vehicle-search-filters', extra: 'Be brief.' }
  assert.deepEqual(t.calls.custom[1], sent)
  assert.equal(t.actions.state().draft?.extra, 'Be brief.', 'a new preview keeps the typed extra text')
  t.actions.edit({ field: 'prompt', value: 'Just this.' })
  await t.actions.run(PREVIEW, true)
  assert.deepEqual(t.calls.run[0], { target, key: 'review', hash: 'h-review', trust: true, custom: { ...sent, model: null, effort: null, inputs: { focus: '' }, extra: 'Be brief.', prompt: 'Just this.' } })
  assert.equal(t.actions.state().preview, null)
})

test('a button that needs inputs opens Customize, and the file values reset the form', async () => {
  const t = harness()
  t.actions.follow(target)
  await settle()
  await t.actions.press({ ...PLAN, needsInput: true })
  assert.deepEqual(t.calls.run, [], 'nothing runs without its inputs')
  assert.equal(t.actions.state().customizing, true)
  t.actions.edit({ field: 'cli', value: 'copilot' })
  await t.actions.reset()
  assert.equal(t.calls.custom[1]?.cli, 'claude')
  t.actions.toggleCustomize()
  assert.equal(t.actions.state().customizing, false)
  await t.actions.run(PREVIEW, false)
  assert.equal((t.calls.run[0] as ActionRunInput).custom, undefined, 'with Customize closed the run uses the remembered choices')
})

test('each action has a Customize button, and remembered choices show in the tooltip', () => {
  withFakeDom(() => {
    const remembered = { ...PLAN, choices: { model: 'gpt-5' } }
    const { node, calls } = view({ listing: { status: 'ready', listed: { actions: [remembered], problems: [] } } })
    const tune = find(node, each => each.attributes.get('aria-label') === ACTION_LABELS.customizeAction('Plan the change'))!
    fire(tune, 'click')
    assert.deepEqual(calls, ['customize plan'])
    assert.equal(named(node, 'Plan the change').title, ACTION_LABELS.remembered('model gpt-5'))
  })
})

test('the Customize form edits the draft and previews again when the CLI or workspace changes', () => {
  withFakeDom(() => {
    const { node, calls } = view({ preview: PREVIEW, customizing: true, draft: draftOf(PREVIEW) })
    const control = (act: string) => find(node, each => each.dataset.act === act)!
    for (const act of ['cli', 'model', 'agent', 'workspace', 'branch', 'input-focus', 'extra', 'prompt']) assert.ok(control(act), act)
    assert.ok(!find(node, each => each.dataset.act === 'effort'), "the CLI's default model has no reasoning levels to pick")
    control('model').value = 'gpt-5'
    fire(control('model'), 'change')
    control('workspace').value = 'current'
    fire(control('workspace'), 'change')
    fire(named(node, ACTION_LABELS.resetFile), 'click')
    assert.deepEqual(calls, ['edit pickModel=gpt-5', 'edit workspace=current', 'update', 'reset'])
    assert.ok(!find(node, each => each.tagName === 'pre'), 'the prompt is the editable text area')
  })
})

test('the model select offers the reasoning levels the model lists, and Other… a typed model id', () => {
  withFakeDom(() => {
    const control = (node: ReturnType<typeof view>['node'], act: string) => find(node, each => each.dataset.act === act)
    const picked = view({ preview: PREVIEW, customizing: true, draft: { ...draftOf(PREVIEW), model: 'gpt-5' } })
    const effort = control(picked.node, 'effort')!
    assert.deepEqual(effort.children.map(option => option.text), ["The model's default (low)", 'low', 'high'])
    effort.value = 'high'
    fire(effort, 'change')
    assert.deepEqual(picked.calls, ['edit effort=high'])
    assert.ok(!control(picked.node, 'model-id'))

    const plain = view({ preview: PREVIEW, customizing: true, draft: { ...draftOf(PREVIEW), model: 'gpt-5-mini' } })
    assert.ok(!control(plain.node, 'effort'), 'no levels are known for this model')
    const typed = view({ preview: PREVIEW, customizing: true, draft: { ...draftOf(PREVIEW), model: 'my-model', modelTyped: true } })
    assert.equal(control(typed.node, 'model')!.value, MODEL_OTHER)
    assert.equal(control(typed.node, 'model-id')!.value, 'my-model')
  })
})
