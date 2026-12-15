import { assert, test } from 'orca/testing'
import type { ActionList, ActionResult, ActionTarget } from '../shared/actions'
import type { Handback, HandbackTarget } from '../shared/handback'
import type { StartRepos, WorkspaceRef } from '../shared/work'
import { find, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { workSection } from './work-section'

const ORG = 'contoso'
const STORY = 4211
const URL = 'https://dev.azure.com/contoso/Fabrikam%20Web/_workitems/edit/4211'
const WORKSPACE: WorkspaceRef = { id: 'wt-4211', name: 'feature/4211-add-vehicle-search-filters' }
const REPOS: StartRepos = { repos: [{ key: 'web-app', name: 'web-app', detail: 'Fabrikam Web', source: 'pr' }], selected: 'web-app', clone: { folder: '~/orca/repos' } }
const PLAN = { key: 'plan', title: 'Plan the change', source: 'project' as const, workspace: 'newBranch' as const, hash: 'h-plan', trusted: true, confirm: false, warning: null, blocked: null }
const LISTED: ActionList = { actions: [PLAN], problems: [] }
const CREATED: ActionResult = { status: 'created', branch: WORKSPACE.name, agent: 'Claude', workspace: WORKSPACE }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const named = (root: FakeNode, text: string) => find(root, node => node.tagName === 'button' && textOf(node) === text)

function setup() {
  const calls = { list: [] as ActionTarget[], handbacks: [] as HandbackTarget[], opened: [] as string[] }
  let drafts: Handback[] = []
  const section = workSection({
    org: ORG,
    itemId: STORY,
    url: URL,
    timers: globalThis,
    open: url => calls.opened.push(url),
    requests: {
      itemWorkspace: () => Promise.resolve({ workspace: null }),
      startRepos: () => Promise.resolve(REPOS),
      cloneTargets: () => new Promise(() => {}),
      startWork: () => new Promise(() => {}),
      startAgent: () => new Promise(() => {}),
      openWorkspace: () => Promise.resolve({ opened: true }),
      actions: ({ target }) => {
        calls.list.push(target)
        return Promise.resolve(LISTED)
      },
      previewAction: () => new Promise(() => {}),
      runAction: () => Promise.resolve(CREATED),
      handbacks: ({ target }) => {
        calls.handbacks.push(target)
        return Promise.resolve(drafts)
      },
      createPr: () => new Promise(() => {}),
      dismissHandback: () => Promise.resolve({ ok: true }),
    },
  })
  return { section, calls, node: section.node as unknown as FakeNode, draftsWith: (next: Handback[]) => (drafts = next) }
}

test("the sprint item dialog starts work, runs the item's actions for the picked repo and links what they create", async () => {
  await withFakeDom(async () => {
    const t = setup()
    await settle()
    await settle()
    assert.ok(named(t.node, 'Start a workspace and agent'))
    assert.deepEqual(t.calls.list.at(-1), { kind: 'workItem', org: ORG, id: STORY, repo: 'web-app' })
    fire(named(t.node, 'Plan the change')!, 'click')
    await settle()
    await settle()
    assert.ok(named(t.node, 'Start an agent'), 'the workspace the action created is now the item’s')
    assert.deepEqual(t.calls.list.at(-1), { kind: 'workItem', org: ORG, id: STORY }, 'actions now read from the linked workspace')
    assert.ok(t.calls.handbacks.length >= 2, 'a run looks for a handed-back draft')
    t.section.dispose()
  })
})

test('a handed-back pull request draft shows once the worker says it arrived', async () => {
  await withFakeDom(async () => {
    const t = setup()
    await settle()
    assert.equal(named(t.node, 'Create pull request'), undefined)
    t.draftsWith([
      {
        id: 'hb-1',
        actionTitle: 'Implement the story',
        output: 'pullRequestDraft',
        workspace: WORKSPACE,
        startedAt: 0,
        state: { status: 'ready', hash: 'h1', posted: [], draft: { kind: 'pullRequestDraft', pullRequests: [{ repo: null, title: 'Add filters', description: '', targetBranch: 'main', draft: false, workItems: [] }] } },
      },
    ])
    t.section.work.handback.changed({ kind: 'workItem', org: ORG, id: STORY })
    await settle()
    assert.ok(textOf(t.node).includes('Pull request draft: Implement the story'))
    t.section.dispose()
  })
})
