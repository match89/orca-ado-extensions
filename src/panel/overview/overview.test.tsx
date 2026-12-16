import { afterEach, assert, test, type TestPanel } from 'orca/testing'
import type { PipelinesOverview, PipelineStatus, ReleasesOverview } from '../../shared/overview'
import type { ReleasesSnapshot } from '../../shared/releases'
import { runsSnapshotOf } from '../pipelines/fixtures'
import { closeCleanly, mountPanel, org, requestsTo } from '../test-support'

let panel: TestPanel

afterEach(() => closeCleanly(panel))

const NOW = Date.now()
const REPO_WEB = { id: 'repo-web', name: 'web' }
const REPO_API = { id: 'repo-api', name: 'api' }

function pipelineOf(id: number, over: Partial<PipelineStatus> = {}): PipelineStatus {
  return {
    id,
    name: `Pipeline-${id}`,
    folder: '',
    url: `https://dev.azure.com/contoso/proj-web/_build?definitionId=${id}`,
    repo: REPO_WEB,
    branches: [{ branch: 'main', last: { buildId: id * 10, number: `2026.${id}`, state: 'succeeded', finishedAt: NOW }, running: null }],
    custom: false,
    ...over
  }
}

const OVERVIEW: PipelinesOverview = {
  org: 'contoso',
  projectId: 'proj-web',
  branches: [],
  pipelines: [
    pipelineOf(1, { name: 'Web-CI' }),
    pipelineOf(2, {
      name: 'Api-CI',
      folder: 'Services',
      repo: REPO_API,
      branches: [
        {
          branch: 'main',
          last: { buildId: 20, number: '2026.20', state: 'failed', finishedAt: NOW },
          running: { buildId: 21, number: '2026.21', state: 'running', finishedAt: null }
        },
        { branch: 'develop', last: null, running: null }
      ]
    }),
    pipelineOf(3, { name: 'Nightly', folder: 'Services' })
  ],
  updatedAt: NOW,
  stale: false
}

const RUNS = runsSnapshotOf({ runs: [] })

const RELEASES_OVERVIEW: ReleasesOverview = {
  org: 'contoso',
  projectId: 'proj-web',
  definitions: [
    {
      id: 3,
      name: 'Web-CD',
      folder: 'Apps',
      url: 'https://dev.azure.com/contoso/proj-web/_release?definitionId=3',
      stages: [
        { id: 1, name: 'Dev', release: { id: 90, name: 'Release-90' }, state: 'succeeded' },
        { id: 2, name: 'Prod', release: { id: 88, name: 'Release-88' }, state: 'failed' },
        { id: 3, name: 'DR', release: null, state: 'pending' }
      ]
    }
  ],
  updatedAt: NOW,
  stale: false
}

const RELEASES: ReleasesSnapshot = { org: 'contoso', projectId: 'proj-web', releases: [], updatedAt: NOW, stale: false }

async function open(tab: 'pipelines' | 'releases', requests: Record<string, unknown> = {}) {
  const mounted = await mountPanel(
    [org('contoso')],
    {
      'runs.snapshot': RUNS,
      'runs.overview': OVERVIEW,
      'runs.open': { opened: true },
      'releases.snapshot': RELEASES,
      'releases.overview': RELEASES_OVERVIEW,
      'releases.open': { opened: true },
      ...requests
    },
    { persisted: { workspace: { tab, pipelinesFilter: 'all', releasesFilter: 'all' } } }
  )
  panel = mounted.panel
  return mounted.host
}

const folder = (title: RegExp) => panel.findAll({ type: 'Collapsible' }).find(node => title.test(String(node.props.title)))
const button = (text: string) => {
  const found = panel.find({ type: 'Button', text })
  assert.ok(found, `no ${text} button`)
  return found
}

const names = () => panel.findAll({ type: 'Text', text: /^(Web-CI|Api-CI|Nightly)$/ }).map(item => item.text)

test('All lists every pipeline by folder, root first, with one chip per branch', async () => {
  const host = await open('pipelines')
  assert.deepEqual(requestsTo(host, 'runs.overview').map(call => call.input), [{ org: 'contoso', projectId: 'proj-web' }])
  assert.deepEqual(
    requestsTo(host, 'ui.visibility')
      .map(call => call.input)
      .filter(input => (input as { surface: string }).surface === 'pipelinesAll'),
    [{ surface: 'pipelinesAll', org: 'contoso', visible: true }]
  )
  assert.deepEqual(names(), ['Web-CI', 'Api-CI', 'Nightly'])
  assert.ok(folder(/^Services · 2 pipelines/))
  const failing = button('main ✗ ●')
  assert.equal(failing.props.tone, 'danger')
  assert.match(String(failing.props.tooltip), /2026\.20 .*failed · 2026\.21 .*running/)
  assert.equal(button('develop · no runs').props.disabled, true)
  await panel.press({ type: 'Button', text: 'main ✗ ●' })
  assert.deepEqual(requestsTo(host, 'runs.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', buildId: 20 })
})

test('All filters pipelines by search text and repository', async () => {
  await open('pipelines')
  await panel.type({ type: 'Input', label: 'Search pipelines' }, 'services')
  assert.deepEqual(names(), ['Api-CI', 'Nightly'], 'the folder matches too')
  await panel.type({ type: 'Input', label: 'Search pipelines' }, '', { replace: true })
  assert.deepEqual(names(), ['Web-CI', 'Api-CI', 'Nightly'])
  await panel.select({ type: 'Select', label: 'Repository' }, REPO_WEB.id)
  assert.deepEqual(names(), ['Web-CI', 'Nightly'])
})

test('the branch editors save the project list and a pipeline override', async () => {
  const saved: PipelinesOverview = { ...OVERVIEW, branches: ['main', 'develop'] }
  const host = await open('pipelines', { 'runs.branches': saved })
  await panel.press({ type: 'IconButton', label: 'Branches for every pipeline' })
  await panel.type({ type: 'Input', label: 'Branches for every pipeline' }, 'main, refs/heads/develop')
  await panel.press({ type: 'Button', text: 'Save' })
  assert.deepEqual(requestsTo(host, 'runs.branches').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', branches: ['main', 'develop'] })
  assert.equal(panel.findAll({ type: 'Input', label: 'Branches for every pipeline' }).length, 0, 'the editor closes once saved')

  await panel.press({ type: 'IconButton', label: 'Choose branches for this pipeline' })
  await panel.type({ type: 'Input', label: 'Branches for this pipeline' }, 'a, b, c, d, e, f')
  await panel.press({ type: 'Button', text: 'Save' })
  assert.ok(panel.find({ text: 'Name up to 5 branches.' }))
  assert.equal(requestsTo(host, 'runs.branches').length, 1, 'too many branches are refused before asking')
  await panel.type({ type: 'Input', label: 'Branches for this pipeline' }, 'release', { replace: true })
  await panel.press({ type: 'Button', text: 'Save' })
  assert.deepEqual(requestsTo(host, 'runs.branches').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', pipelineId: 1, branches: ['release'] })
})

test('the Mine filter does not read the overview', async () => {
  const mounted = await mountPanel([org('contoso')], { 'runs.snapshot': RUNS, 'runs.overview': OVERVIEW }, { persisted: { workspace: { tab: 'pipelines' } } })
  panel = mounted.panel
  assert.deepEqual(requestsTo(mounted.host, 'runs.overview'), [])
  await panel.press({ text: 'All' })
  assert.equal(requestsTo(mounted.host, 'runs.overview').length, 1)
  assert.deepEqual(names(), ['Web-CI', 'Api-CI', 'Nightly'])
})

test('Releases All shows each stage’s latest deployment and opens that release', async () => {
  const host = await open('releases')
  assert.deepEqual(requestsTo(host, 'releases.overview').map(call => call.input), [{ org: 'contoso', projectId: 'proj-web' }])
  assert.ok(folder(/^Apps · 1 definition/))
  assert.equal(button('Prod ✗').props.tone, 'danger')
  assert.equal(button('DR · never').props.disabled, true)
  await panel.press({ type: 'Button', text: 'Prod ✗' })
  assert.deepEqual(requestsTo(host, 'releases.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', releaseId: 88 })
})
