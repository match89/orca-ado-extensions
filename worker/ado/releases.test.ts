import { assert, test } from 'orca/testing'
import { decodeLogId, encodeLogId, environmentOfPhase, releaseView, stagePrefix, toReleaseSummary, type RawRelease } from './releases'

const PROJECT = '4f1a2c3d-1111-4a2b-9c3d-0e1f2a3b4c5d'
const ME = 'me-id'

function task(id: number, status: string) {
  return { id, name: `Task ${id}`, status, startTime: '2026-12-15T10:00:00Z', finishTime: '2026-12-15T10:05:00Z', logUrl: `https://x/${id}` }
}

const RELEASE: RawRelease = {
  id: 1490,
  name: 'Release-1490',
  status: 'active',
  createdOn: '2026-12-15T09:00:00Z',
  modifiedOn: '2026-12-15T09:10:00Z',
  createdBy: { id: 'someone', displayName: 'Build Service' },
  createdFor: { id: ME, displayName: 'Me' },
  releaseDefinition: { id: 3, name: 'Web-CD' },
  artifacts: [
    { isPrimary: false, definitionReference: { version: { name: 'config.1' } } },
    { isPrimary: true, definitionReference: { version: { name: '20261215.1' }, branch: { name: 'refs/heads/main' } } }
  ],
  environments: [
    {
      id: 20,
      name: 'Test',
      rank: 2,
      status: 'rejected',
      deploySteps: [
        { attempt: 1, status: 'failed', lastModifiedOn: '2026-12-15T10:30:00Z', releaseDeployPhases: [] },
        {
          attempt: 2,
          status: 'failed',
          lastModifiedOn: '2026-12-15T11:00:00Z',
          releaseDeployPhases: [
            {
              id: 5260,
              name: 'Run tests',
              rank: 1,
              status: 'failed',
              deploymentJobs: [
                {
                  job: { id: 39, name: 'Agent job', status: 'failed', logUrl: 'https://x/39' },
                  tasks: [task(34, 'succeeded'), { ...task(36, 'failed'), issues: [{ issueType: 'Error', message: 'Tests failed', data: { logFileLineNumber: '12' } }] }]
                }
              ]
            }
          ]
        }
      ]
    },
    { id: 10, name: 'Build', rank: 1, status: 'succeeded', deploySteps: [{ attempt: 1, lastModifiedOn: '2026-12-15T09:30:00Z', releaseDeployPhases: [] }] },
    { id: 30, name: 'Prod', rank: 3, status: 'notStarted' }
  ]
}

test('a release summary: stages by rank, failed wins over succeeded, mine by createdFor, source from the primary artifact', () => {
  const summary = toReleaseSummary('contoso', PROJECT, RELEASE, ME, false)
  assert.deepEqual(
    summary.stages.map(stage => [stage.name, stage.state]),
    [
      ['Build', 'succeeded'],
      ['Test', 'failed'],
      ['Prod', 'pending']
    ]
  )
  assert.equal(summary.state, 'failed')
  assert.equal(summary.active, false)
  assert.equal(summary.mine, true)
  assert.equal(summary.source, '20261215.1 · main')
  assert.equal(summary.changedAt, Date.parse('2026-12-15T11:00:00Z'), 'the latest deploy step, not the stale release modifiedOn')
  assert.equal(toReleaseSummary('contoso', PROJECT, RELEASE, 'other', false).mine, false)
})

test('a deploying or abandoned release', () => {
  const deploying = { ...RELEASE, environments: [...RELEASE.environments!, { id: 40, name: 'Gate', rank: 4, status: 'queued' }] }
  assert.equal(toReleaseSummary('contoso', PROJECT, deploying, ME, false).state, 'waiting')
  assert.equal(toReleaseSummary('contoso', PROJECT, deploying, ME, false).active, true)
  assert.equal(toReleaseSummary('contoso', PROJECT, { ...RELEASE, status: 'abandoned' }, ME, false).state, 'canceled')
})

test('the release view uses each stage’s last attempt; jobs and tasks get log ids that name their deploy phase', () => {
  const summary = toReleaseSummary('contoso', PROJECT, RELEASE, ME, false)
  const view = releaseView('contoso', RELEASE, summary, 0)
  assert.deepEqual(
    view.stages.map(stage => [stage.name, stage.attempt, stage.jobs.length]),
    [
      ['Build', 1, 0],
      ['Test', 2, 1],
      ['Prod', 1, 0]
    ]
  )
  const job = view.stages[1]!.jobs[0]!
  assert.equal(job.id, '5260:39')
  assert.deepEqual(decodeLogId(job.logId!), { phaseId: 5260, taskId: 39 })
  assert.deepEqual(
    job.steps.map(step => [step.id, step.state, step.errorCount]),
    [
      ['5260:34', 'succeeded', 0],
      ['5260:36', 'failed', 1]
    ]
  )
  assert.deepEqual(
    view.failures.map(failure => failure.path),
    ['Test › Agent job › Task 36']
  )
  assert.equal(view.canCancel, false)
  assert.ok(view.stages.every(stage => !stage.canRetry && stage.approvalId === null))
  assert.equal(environmentOfPhase(RELEASE, 5260), 20)
  assert.equal(environmentOfPhase(RELEASE, 1), null)
  assert.equal(stagePrefix(RELEASE, 20), '2_')
})

test('log ids round-trip and refuse what they cannot hold', () => {
  assert.deepEqual(decodeLogId(encodeLogId(5260, 34)!), { phaseId: 5260, taskId: 34 })
  assert.equal(encodeLogId(5260, 0), null)
  assert.equal(encodeLogId(5260, 100_000), null)
  assert.equal(decodeLogId(34), null, 'no phase')
  assert.equal(decodeLogId(-1), null)
})
