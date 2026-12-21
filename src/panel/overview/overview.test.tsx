import { afterEach, assert, test, type TestPanel } from 'orca/testing'
import type { BranchRun, PipelinesOverview, PipelineStatus, ReleasesOverview } from '../../shared/overview'
import type { ReleasesSnapshot } from '../../shared/releases'
import { runsSnapshotOf } from '../pipelines/fixtures'
import { closeCleanly, mountPanel, org, requestsTo } from '../test-support'

let panel: TestPanel

afterEach(() => closeCleanly(panel))

const NOW = Date.now()
const REPO_WEB = { id: 'repo-web', name: 'web' }
const REPO_API = { id: 'repo-api', name: 'api' }

const SHA = 'abcdef0123456789abcdef0123456789abcdef01'

function runOf(buildId: number, state: BranchRun['state'], commit: BranchRun['commit'] = null): BranchRun {
  return { buildId, number: `2026.${buildId}`, state, finishedAt: state === 'running' ? null : NOW, commit, url: `https://dev.azure.com/contoso/proj-web/_build/results?buildId=${buildId}` }
}

function pipelineOf(id: number, over: Partial<PipelineStatus> = {}): PipelineStatus {
  const last = runOf(id * 10, 'succeeded')
  return {
    id,
    name: `Pipeline-${id}`,
    folder: '',
    url: `https://dev.azure.com/contoso/proj-web/_build?definitionId=${id}`,
    repo: REPO_WEB,
    branches: [{ branch: 'main', last, recent: [last], running: null }],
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
          last: runOf(20, 'failed'),
          recent: [runOf(20, 'failed'), runOf(19, 'succeeded', { id: SHA, message: 'Fix the login page', author: 'Ann' }), runOf(18, 'succeeded')],
          running: runOf(21, 'running', { id: SHA, message: 'Retry the flaky upload', author: 'Bob' })
        },
        { branch: 'develop', last: null, recent: [], running: null }
      ]
    }),
    pipelineOf(3, { name: 'Nightly', folder: 'Services' })
  ],
  starred: [],
  watched: [],
  updatedAt: NOW,
  stale: false
}

const RUNS = runsSnapshotOf({ runs: [] })
const RELEASE_URL = (id: number) => `https://dev.azure.com/contoso/proj-web/_releaseProgress?releaseId=${id}`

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
      ],
      recent: [
        { id: 90, name: 'Release-90', state: 'succeeded', createdAt: NOW, source: '20261215.1 · main', commit: { id: SHA, message: 'Ship search', author: 'Cy' }, url: RELEASE_URL(90) },
        { id: 88, name: 'Release-88', state: 'failed', createdAt: NOW - 1000, source: '20261214.3 · main', commit: null, url: RELEASE_URL(88) }
      ]
    },
    { id: 4, name: 'Api-CD', folder: '', url: 'https://dev.azure.com/contoso/proj-web/_release?definitionId=4', stages: [], recent: [] }
  ],
  starred: [],
  watched: [],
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

test('All lists every pipeline by folder, root first, with each branch’s runs', async () => {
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
  const runOn = (glyph: string, number: string) => panel.findAll({ type: 'Button', text: glyph }).find(node => String(node.props.tooltip).includes(number))
  const failing = runOn('✗', '2026.20')
  assert.equal(failing?.props.tone, 'danger')
  assert.match(String(failing?.props.tooltip), /^main · 2026\.20 .*failed$/)
  assert.match(String(runOn('●', '2026.21')?.props.tooltip), /^main · 2026\.21 .*running/)
  assert.ok(panel.find({ type: 'Text', text: 'no runs' }), 'develop never ran')
  assert.equal(panel.find({ type: 'Badge', text: /running/ })?.props.tone, 'accent', 'the badge is the newest run’s')
  await panel.press(failing!)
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

test('All shows the recent runs on each branch and what the newest one built', async () => {
  const host = await open('pipelines')
  const earlier = panel.findAll({ type: 'Button', text: '✓' }).filter(node => /2026\.19/.test(String(node.props.tooltip)))
  assert.equal(earlier.length, 1)
  assert.equal(earlier[0]?.props.tone, 'success')
  assert.match(String(earlier[0]?.props.tooltip), /^main · 2026\.19 .* · abcdef0 Fix the login page · Ann$/)
  assert.ok(panel.find({ type: 'Text', text: '2026.21 · main · abcdef0 Retry the flaky upload · Bob' }), 'the newest run, with its commit')
  await panel.press(earlier[0]!)
  assert.deepEqual(requestsTo(host, 'runs.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', buildId: 19 })
})

test('starring a pipeline puts it first and saves the order', async () => {
  const starred: number[][] = []
  const host = await open('pipelines', {
    'runs.starred': (input: { ids: number[] }) => {
      starred.push(input.ids)
      return { ...OVERVIEW, starred: input.ids }
    }
  })
  const starOf = (name: string) => {
    const index = names().indexOf(name)
    return panel.findAll({ type: 'IconButton', label: /^(Star to keep it at the top|Unstar)$/ })[index]
  }
  await panel.press(starOf('Nightly')!)
  await panel.press(starOf('Web-CI')!)
  assert.deepEqual(requestsTo(host, 'runs.starred').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', ids: [3, 1] })
  assert.ok(folder(/^Starred · 2 pipelines/))
  assert.deepEqual(names(), ['Nightly', 'Web-CI', 'Api-CI'])
  const ups = panel.findAll({ type: 'Button', text: '↑' })
  assert.equal(ups.length, 2, 'only starred pipelines move')
  assert.equal(ups[0]?.props.disabled, true)
  await panel.press(ups[1]!)
  assert.deepEqual(starred.at(-1), [1, 3])
  assert.deepEqual(names(), ['Web-CI', 'Nightly', 'Api-CI'])
  await panel.press(starOf('Web-CI')!)
  assert.deepEqual(starred.at(-1), [3])
  assert.deepEqual(names(), ['Nightly', 'Web-CI', 'Api-CI'])
})

test('a star that fails to save is put back', async () => {
  await open('pipelines', {
    'runs.starred': () => {
      throw new Error('You can star up to 50 items.')
    }
  })
  await panel.press(panel.findAll({ type: 'IconButton', label: 'Star to keep it at the top' })[2]!)
  assert.deepEqual(names(), ['Web-CI', 'Api-CI', 'Nightly'])
  assert.equal(folder(/^Starred/), undefined)
  assert.ok(panel.find({ text: /star up to 50/ }))
})

test('Releases All shows recent releases and stars definitions', async () => {
  const host = await open('releases', { 'releases.starred': (input: { ids: number[] }) => ({ ...RELEASES_OVERVIEW, starred: input.ids }) })
  const failed = panel.findAll({ type: 'Button', text: '✗' }).find(node => /Release-88/.test(String(node.props.tooltip)))
  assert.ok(failed)
  assert.equal(failed.props.tooltip, 'Release-88 · ✗ failed · 20261214.3 · main')
  assert.ok(panel.find({ type: 'Text', text: 'Release-90 · 20261215.1 · main · abcdef0 Ship search · Cy' }))
  await panel.press(failed)
  assert.deepEqual(requestsTo(host, 'releases.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', releaseId: 88 })
  const defs = () => panel.findAll({ type: 'Text', text: /^(Web-CD|Api-CD)$/ }).map(item => item.text)
  assert.deepEqual(defs(), ['Api-CD', 'Web-CD'])
  await panel.press(panel.findAll({ type: 'IconButton', label: 'Star to keep it at the top' })[1]!)
  assert.deepEqual(requestsTo(host, 'releases.starred').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', ids: [3] })
  assert.deepEqual(defs(), ['Web-CD', 'Api-CD'])
})

test('each pipeline has the Mine card’s buttons for its newest run', async () => {
  const host = await open('pipelines', { 'runs.watch': RUNS, 'actions.list': { actions: [], problems: [] } })
  const opens = panel.findAll({ type: 'Button', text: 'Open run' })
  assert.equal(opens.length, 3)
  await panel.press(opens[1]!)
  assert.deepEqual(requestsTo(host, 'runs.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', buildId: 21 })

  const bells = panel.findAll({ type: 'IconButton', label: 'Watch' })
  assert.deepEqual(
    bells.map(bell => bell.props.disabled),
    [true, false, true],
    'only a run still going can be watched'
  )
  await panel.press(bells[1]!)
  assert.deepEqual(requestsTo(host, 'runs.watch').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', buildId: 21, watched: true })
  assert.equal(panel.findAll({ type: 'IconButton', label: 'Stop watching' }).length, 1)

  assert.equal(panel.findAll({ type: 'IconButton', label: 'Open run in Azure DevOps' }).length, 3)
  await panel.press(panel.findAll({ type: 'Button', text: 'Actions' })[1]!)
  assert.deepEqual(requestsTo(host, 'actions.list').at(-1)?.input, { target: { kind: 'run', org: 'contoso', projectId: 'proj-web', buildId: 21 } })
  assert.equal(panel.findAll({ type: 'Button', text: 'Hide actions' }).length, 1)
})

test('each release definition has the Mine card’s buttons for its newest release', async () => {
  const host = await open('releases', { 'actions.list': { actions: [], problems: [] } })
  assert.equal(panel.findAll({ type: 'Button', text: 'Open release' }).length, 1, 'a definition with no releases has none')
  await panel.press({ type: 'Button', text: 'Open release' })
  assert.deepEqual(requestsTo(host, 'releases.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', releaseId: 90 })
  assert.equal(panel.find({ type: 'IconButton', label: 'Watch' })?.props.disabled, true, 'a finished release can’t be watched')
  assert.ok(panel.find({ type: 'IconButton', label: 'Open release in Azure DevOps' }))
  await panel.press({ type: 'Button', text: 'Actions' })
  assert.deepEqual(requestsTo(host, 'actions.list').at(-1)?.input, { target: { kind: 'release', org: 'contoso', projectId: 'proj-web', releaseId: 90 } })
})
