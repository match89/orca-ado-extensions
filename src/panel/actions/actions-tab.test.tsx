import { afterEach, assert, test, type TestPanel } from 'orca/testing'
import type { Handback } from '../../shared/handback'
import type { SetupOverview } from '../../shared/setup'
import { closeCleanly, mountPanel, org } from '../test-support'

const TEXT = '---\ntitle: Review\non: pullRequest\nworkspace: prSource\n---\nReview it.\n'

const OVERVIEW: SetupOverview = {
  project: { id: 'p1', name: 'Web', path: '/src/web' },
  actions: [{ source: 'project', file: 'implement.md', title: 'Implement', on: 'workItem', hash: 'h-impl', trust: 'new', problem: null }],
  found: [{ kind: 'agent', cli: 'copilot', name: 'reviewer', where: 'project', file: '.github/agents/reviewer.agent.md', description: 'Reviews code.' }],
  instructions: ['AGENTS.md'],
  changes: [
    { kind: 'added', found: { kind: 'agent', cli: 'copilot', name: 'reviewer', where: 'project' }, text: 'Copilot agent reviewer was added since the last setup.' },
    { kind: 'untrusted', source: 'project', file: 'implement.md', text: "implement.md isn't trusted yet." }
  ],
  baselineAt: null,
  adoNote: null,
  blocked: null
}

const DRAFT: Handback = {
  id: 'hb-1',
  actionTitle: 'Set up actions',
  output: 'actionFiles',
  workspace: { id: 'ws-main', name: 'web' },
  startedAt: 1,
  state: { status: 'ready', hash: 'd-1', posted: [], draft: { kind: 'actionFiles', notes: 'One button.', files: [{ name: 'review.md', source: 'project', reason: 'Uses reviewer.', text: TEXT }] } },
  defaultTarget: null
}

let panel: TestPanel

afterEach(() => closeCleanly(panel))

test('the Actions tab counts changes, runs setup, writes an edited proposal and trusts a reviewed file', async () => {
  const sent: Record<string, unknown[]> = { run: [], write: [], trust: [], seen: [] }
  let handbacks: Handback[] = []
  const mounted = await mountPanel([org('contoso')], {
    'actions.handbacks': () => handbacks,
    'setup.projects': [{ projectId: 'p1', name: 'Web', repos: ['Fabrikam/web'] }],
    'setup.overview': () => OVERVIEW,
    'setup.run': input => {
      sent.run.push(input)
      handbacks = [DRAFT]
      return { status: 'sent', agent: 'copilot', workspace: { id: 'ws-main', name: 'web' } }
    },
    'setup.markSeen': input => {
      sent.seen.push(input)
      return { ok: true }
    },
    'setup.writeFile': input => {
      sent.write.push(input)
      return { status: 'done', message: 'Wrote .github/ado-actions/review.md.' }
    },
    'setup.fileText': { source: 'project', file: 'implement.md', text: 'IMPLEMENT TEXT', hash: 'h-impl' },
    'setup.trust': input => {
      sent.trust.push(input)
      return { ok: true }
    }
  })
  panel = mounted.panel
  await panel.select({ type: 'Tabs' }, 'actions')
  assert.ok(panel.findAll({ type: 'Tab' }).some(tab => tab.props?.label === 'Actions · 2'))
  assert.ok(panel.find({ text: 'Copilot agent reviewer was added since the last setup.' }))

  await panel.press({ text: 'Mark as seen' })
  assert.deepEqual(sent.seen, [{ org: 'contoso', projectId: 'p1' }])

  await panel.press({ text: 'Set up actions' })
  assert.deepEqual(sent.run, [{ org: 'contoso', projectId: 'p1', changesOnly: false }])
  assert.ok(panel.find({ text: 'copilot is starting "Set up actions" in web.' }))
  assert.ok(panel.find({ text: 'Uses reviewer.' }))

  await panel.type({ label: 'Action file' }, 'Be brief.\n')
  await panel.press({ text: 'Write file' })
  assert.deepEqual(sent.write, [
    { target: { kind: 'project', org: 'contoso', projectId: 'p1' }, id: 'hb-1', hash: 'd-1', index: 0, name: 'review.md', source: 'project', text: `${TEXT}Be brief.\n` }
  ])

  await panel.press({ text: 'Review and trust' })
  assert.ok(panel.find({ type: 'CodeView' })?.props?.code === 'IMPLEMENT TEXT')
  await panel.press({ text: 'Trust' })
  assert.deepEqual(sent.trust, [{ org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md', hash: 'h-impl' }])
  assert.equal(panel.find({ type: 'CodeView' }), null)
})

test('the Actions tab explains when no project has a remote in the org', async () => {
  const mounted = await mountPanel([org('contoso')], { 'setup.projects': [] })
  panel = mounted.panel
  await panel.select({ type: 'Tabs' }, 'actions')
  assert.ok(panel.summary().join('\n').includes('No Orca project here has an Azure DevOps remote'))
})
