import { afterEach, assert, test, type TestPanel } from 'orca/testing'
import type { ReleaseSummary, ReleasesSnapshot } from '../../shared/releases'
import { closeCleanly, mountPanel, org, requestsTo } from '../test-support'

let panel: TestPanel

afterEach(() => closeCleanly(panel))

const NOW = Date.now()

function releaseOf(releaseId: number, over: Partial<ReleaseSummary> = {}): ReleaseSummary {
  return {
    org: 'contoso',
    projectId: 'proj-web',
    releaseId,
    name: `Release-${releaseId}`,
    definition: { id: 3, name: 'Web-CD' },
    url: `https://dev.azure.com/contoso/proj-web/_releaseProgress?releaseId=${releaseId}`,
    source: '20261215.1 · main',
    createdBy: { id: 'u-contoso', name: 'Ada Lovelace' },
    createdAt: NOW - 60_000,
    changedAt: NOW - 30_000,
    state: 'succeeded',
    stages: [
      { id: '1', name: 'Build', state: 'succeeded' },
      { id: '2', name: 'Test', state: 'succeeded' }
    ],
    active: false,
    mine: true,
    watched: false,
    ...over
  }
}

const SNAPSHOT: ReleasesSnapshot = {
  org: 'contoso',
  projectId: 'proj-web',
  releases: [
    releaseOf(12, { state: 'running', active: true, stages: [{ id: '1', name: 'Build', state: 'running' }] }),
    releaseOf(11, { state: 'failed', mine: false, createdBy: { id: 'other', name: 'Grace Hopper' }, stages: [{ id: '2', name: 'Test', state: 'failed' }] }),
    releaseOf(10)
  ],
  updatedAt: NOW,
  stale: false
}

async function open(filter?: string) {
  const mounted = await mountPanel([org('contoso')], { 'releases.snapshot': SNAPSHOT, 'releases.open': { opened: true }, 'releases.watch': { ok: true } }, {
    persisted: { workspace: { tab: 'releases', ...(filter ? { releasesFilter: filter } : {}) } }
  })
  panel = mounted.panel
  return mounted.host
}

const titles = () => panel.findAll({ type: 'Text', text: /^Release-\d+/ }).map(item => item.text.split(' · ')[0])

test('the Releases tab loads the linked project and filters like Pipelines', async () => {
  const host = await open()
  assert.deepEqual(requestsTo(host, 'releases.snapshot').map(call => call.input), [{ org: 'contoso', projectId: 'proj-web' }])
  assert.deepEqual(titles(), ['Release-12', 'Release-10'])
  assert.ok(panel.find({ text: 'Running · 1' }))
  assert.ok(panel.find({ text: 'Failed · 1' }))
  await panel.press({ text: 'Failed · 1' })
  assert.deepEqual(titles(), ['Release-11'])
  assert.ok(panel.find({ text: /Grace Hopper/ }), 'another person’s release names who created it')
})

test('a release card opens the release tab and watches only while it deploys', async () => {
  const host = await open('running')
  await panel.press({ type: 'Button', text: 'Open release' })
  assert.deepEqual(requestsTo(host, 'releases.open').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', releaseId: 12 })
  await panel.press({ type: 'IconButton', label: 'Watch' })
  assert.deepEqual(requestsTo(host, 'releases.watch').at(-1)?.input, { org: 'contoso', projectId: 'proj-web', releaseId: 12, watched: true })
  await panel.press({ text: 'Mine' })
  const watch = panel.findAll({ type: 'IconButton', label: 'Watch' })
  assert.deepEqual(
    watch.map(button => button.props.disabled),
    [false, true],
    'a finished release cannot be watched'
  )
})
