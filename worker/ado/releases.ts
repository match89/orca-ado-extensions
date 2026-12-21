// Classic releases on the vsrm host: the list, one release's stages, task logs and the logs zip.
import { MAX_LINE_CHARS, type JobView, type RunState, type RunView, type StageChip, type StageView, type StepState, type StepView } from '../../src/shared/pipelines'
import type { ReleaseSummary } from '../../src/shared/releases'
import { MALFORMED } from '../messages'
import { readCapped } from '../pipelines/run-tests'
import { optionalTimestamp } from './builds'
import { cutText } from './cut-text'
import { rawOf, type AdoHttp } from './http'
import { orgWebUrl } from './org'
import { expectId, expectList, malformed, shaped } from './shape'
import { failuresOf, issuesOf } from './timeline'

export const RELEASE_LIST_TOP = 25
const LOG_API = '7.1-preview.2'
const MAX_LOG_BYTES = 32 * 1024 * 1024
// A log id packs the deploy phase and the task, so the frame can ask for a log without the worker remembering it.
const TASKS_PER_PHASE = 100_000

interface RawIdentity {
  id?: unknown
  displayName?: unknown
}

interface RawIssue {
  issueType?: unknown
  message?: unknown
  data?: unknown
}

export interface RawTask {
  id: unknown
  name?: unknown
  status?: unknown
  startTime?: unknown
  finishTime?: unknown
  issues?: RawIssue[]
  logUrl?: unknown
}

interface RawPhase {
  id: unknown
  name?: unknown
  status?: unknown
  rank?: unknown
  deploymentJobs?: { job?: RawTask; tasks?: RawTask[] }[]
}

interface RawDeployStep {
  attempt?: unknown
  status?: unknown
  queuedOn?: unknown
  lastModifiedOn?: unknown
  releaseDeployPhases?: RawPhase[]
}

export interface RawEnvironment {
  id: unknown
  definitionEnvironmentId?: unknown
  name?: unknown
  status?: unknown
  rank?: unknown
  deploySteps?: RawDeployStep[]
}

interface RawRef { id?: unknown; name?: unknown }

interface RawArtifact {
  type?: unknown
  isPrimary?: unknown
  definitionReference?: {
    version?: RawRef
    branch?: RawRef
    definition?: RawRef
    project?: RawRef
    repository?: RawRef
    'repository.provider'?: RawRef
    sourceVersion?: RawRef
  }
}

/** The build the release deploys first: its pipeline, its run and the Azure Repos branch it built. */
export interface PrimaryArtifact {
  pipeline: string
  buildId: number | null
  version: string
  /** Without refs/heads/. */
  branch: string
  /** Null unless the build came from an Azure Repos repository. */
  repository: { id: string; name: string; projectId: string; projectName: string } | null
}

export interface RawRelease {
  id: unknown
  name?: unknown
  status?: unknown
  reason?: unknown
  createdOn?: unknown
  modifiedOn?: unknown
  createdBy?: RawIdentity
  createdFor?: RawIdentity
  releaseDefinition?: { id?: unknown; name?: unknown }
  environments?: RawEnvironment[]
  artifacts?: RawArtifact[]
}

export async function listReleases(
  http: AdoHttp,
  org: string,
  projectId: string,
  options: { top?: number; ids?: readonly number[]; definitionId?: number; signal?: AbortSignal } = {}
): Promise<RawRelease[]> {
  const { data } = await http.json<{ value: RawRelease[] }>({
    org,
    host: 'vsrm',
    project: projectId,
    path: '/_apis/release/releases',
    query: {
      $top: options.top ?? RELEASE_LIST_TOP,
      $expand: 'environments,artifacts',
      queryOrder: 'descending',
      ...(options.ids ? { releaseIdFilter: options.ids.join(',') } : {}),
      ...(options.definitionId ? { definitionId: options.definitionId } : {})
    },
    signal: options.signal
  })
  return shaped(() => expectList<RawRelease>(data.value), MALFORMED.release)
}

export async function getRelease(http: AdoHttp, org: string, projectId: string, releaseId: number, signal?: AbortSignal): Promise<RawRelease> {
  const { data } = await http.json<RawRelease>({ org, host: 'vsrm', project: projectId, path: `/_apis/release/releases/${releaseId}`, signal })
  return shaped(() => {
    expectId(data.id)
    return data
  }, MALFORMED.release)
}

export function releaseWebUrl(org: string, projectId: string, releaseId: number): string {
  return `${orgWebUrl(org)}/${encodeURIComponent(projectId)}/_releaseProgress?_a=release-pipeline-progress&releaseId=${releaseId}`
}

export function encodeLogId(phaseId: number, taskId: number): number | null {
  return taskId > 0 && taskId < TASKS_PER_PHASE && Number.isSafeInteger(phaseId * TASKS_PER_PHASE + taskId) ? phaseId * TASKS_PER_PHASE + taskId : null
}

export function decodeLogId(logId: number): { phaseId: number; taskId: number } | null {
  if (!Number.isSafeInteger(logId) || logId <= 0) return null
  const phaseId = Math.floor(logId / TASKS_PER_PHASE)
  const taskId = logId % TASKS_PER_PHASE
  return phaseId > 0 && taskId > 0 ? { phaseId, taskId } : null
}

/** The stage a deploy phase ran in, by any attempt. */
export function environmentOfPhase(release: RawRelease, phaseId: number): number | null {
  for (const env of release.environments ?? []) {
    for (const step of env.deploySteps ?? []) {
      if ((step.releaseDeployPhases ?? []).some(phase => phase.id === phaseId)) return typeof env.id === 'number' ? env.id : null
    }
  }
  return null
}

export async function releaseTaskLog(
  http: AdoHttp,
  org: string,
  projectId: string,
  at: { releaseId: number; environmentId: number; phaseId: number; taskId: number },
  range?: { first: number; last: number },
  signal?: AbortSignal
): Promise<string[]> {
  const res = await rawOf(http)({
    org,
    host: 'vsrm',
    project: projectId,
    path: `/_apis/release/releases/${at.releaseId}/environments/${at.environmentId}/deployPhases/${at.phaseId}/tasks/${at.taskId}/logs`,
    query: range ? { startLine: range.first, endLine: range.last } : undefined,
    apiVersion: LOG_API,
    accept: 'text/plain',
    signal
  })
  const body = await readCapped(res, MAX_LOG_BYTES)
  if (!body) malformed(MALFORMED.log)
  const lines = body.toString('utf8').split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  return lines.map(line => cutText(line, MAX_LINE_CHARS))
}

export function releaseLogsZip(http: AdoHttp, org: string, projectId: string, releaseId: number, signal?: AbortSignal): Promise<Response> {
  return rawOf(http)({ org, host: 'vsrm', project: projectId, path: `/_apis/release/releases/${releaseId}/logs`, accept: 'application/zip', signal })
}

const ENV_STATE: Record<string, StepState> = {
  notStarted: 'pending',
  undefined: 'pending',
  queued: 'waiting',
  scheduled: 'waiting',
  inProgress: 'running',
  succeeded: 'succeeded',
  partiallySucceeded: 'warning',
  rejected: 'failed',
  canceled: 'canceled'
}

const TASK_STATE: Record<string, StepState> = {
  inProgress: 'running',
  succeeded: 'succeeded',
  success: 'succeeded',
  partiallySucceeded: 'warning',
  failed: 'failed',
  failure: 'failed',
  canceled: 'canceled',
  cancelling: 'canceled',
  skipped: 'skipped'
}

export function environmentState(status: unknown): StepState {
  return (typeof status === 'string' && ENV_STATE[status]) || 'pending'
}

export function taskState(status: unknown): StepState {
  return (typeof status === 'string' && TASK_STATE[status]) || 'pending'
}

export function releaseState(release: RawRelease, stages: readonly StepState[]): RunState {
  if (release.status === 'abandoned') return 'canceled'
  if (stages.includes('running')) return 'running'
  if (stages.includes('waiting')) return 'waiting'
  if (stages.includes('failed')) return 'failed'
  if (stages.includes('warning')) return 'warning'
  if (stages.includes('succeeded')) return 'succeeded'
  if (stages.includes('canceled')) return 'canceled'
  return 'queued'
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

function ranked<T extends { rank?: unknown }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (typeof a.rank === 'number' ? a.rank : 0) - (typeof b.rank === 'number' ? b.rank : 0))
}

function lastStep(env: RawEnvironment): RawDeployStep | null {
  const steps = env.deploySteps ?? []
  return steps.reduce<RawDeployStep | null>((last, step) => (last === null || Number(step.attempt) >= Number(last.attempt) ? step : last), null)
}

function identity(raw: RawIdentity | undefined): { id: string; name: string } {
  return { id: typeof raw?.id === 'string' ? raw.id : '', name: text(raw?.displayName, 'Unknown') }
}

export function primaryArtifact(release: RawRelease): PrimaryArtifact | null {
  const artifacts = release.artifacts ?? []
  const primary = artifacts.find(artifact => artifact.isPrimary === true) ?? artifacts[0]
  if (!primary || primary.type !== 'Build') return null
  const ref = primary.definitionReference ?? {}
  const textOf = (value: unknown) => (typeof value === 'string' ? value : '')
  const buildId = Number(textOf(ref.version?.id))
  const branch = textOf(ref.branch?.id) || textOf(ref.branch?.name)
  const repoId = textOf(ref.repository?.id)
  const projectId = textOf(ref.project?.id)
  const fromAzureRepos = textOf(ref['repository.provider']?.id) === 'TfsGit' && repoId !== '' && projectId !== ''
  return {
    pipeline: textOf(ref.definition?.name),
    buildId: Number.isSafeInteger(buildId) && buildId > 0 ? buildId : null,
    version: textOf(ref.version?.name),
    branch: branch.replace(/^refs\/heads\//, ''),
    repository: fromAzureRepos ? { id: repoId, name: textOf(ref.repository?.name), projectId, projectName: textOf(ref.project?.name) } : null
  }
}

/** The build behind the release's primary artifact, with the project it ran in and the commit it built when that's an Azure Repos one. */
export function artifactBuild(release: RawRelease): { buildId: number; projectId: string; repoId: string | null; commitId: string | null } | null {
  const artifacts = release.artifacts ?? []
  const primary = artifacts.find(artifact => artifact.isPrimary === true) ?? artifacts[0]
  if (!primary || primary.type !== 'Build') return null
  const ref = primary.definitionReference ?? {}
  const textOf = (value: unknown) => (typeof value === 'string' ? value : '')
  const buildId = Number(textOf(ref.version?.id))
  const projectId = textOf(ref.project?.id)
  if (!Number.isSafeInteger(buildId) || buildId <= 0 || projectId === '') return null
  const fromAzureRepos = textOf(ref['repository.provider']?.id) === 'TfsGit' && textOf(ref.repository?.id) !== ''
  return {
    buildId,
    projectId,
    repoId: fromAzureRepos ? textOf(ref.repository?.id) : null,
    commitId: fromAzureRepos ? textOf(ref.sourceVersion?.id) || null : null
  }
}

export function sourceOf(release: RawRelease): string {
  const artifacts = release.artifacts ?? []
  const primary = artifacts.find(artifact => artifact.isPrimary === true) ?? artifacts[0]
  const version = primary?.definitionReference?.version?.name
  const branch = primary?.definitionReference?.branch?.name
  const parts = [typeof version === 'string' ? version : '', typeof branch === 'string' ? branch.replace(/^refs\/heads\//, '') : '']
  return parts.filter(part => part !== '').join(' · ')
}

function changedAt(release: RawRelease): number {
  const times = [optionalTimestamp(release.modifiedOn), optionalTimestamp(release.createdOn)]
  for (const env of release.environments ?? []) for (const step of env.deploySteps ?? []) times.push(optionalTimestamp(step.lastModifiedOn))
  return Math.max(0, ...times.filter((time): time is number => time !== null))
}

export function releaseChips(release: RawRelease): StageChip[] {
  return ranked(release.environments ?? []).map(env => ({ id: String(env.id), name: text(env.name, `Stage ${String(env.id)}`), state: environmentState(env.status) }))
}

export function toReleaseSummary(org: string, projectId: string, release: RawRelease, me: string, watched: boolean): ReleaseSummary {
  return shaped(() => {
    const releaseId = expectId(release.id)
    const stages = releaseChips(release)
    const states = stages.map(stage => stage.state)
    const createdBy = identity(release.createdBy)
    const createdFor = identity(release.createdFor)
    const definitionId = release.releaseDefinition?.id
    return {
      org,
      projectId,
      releaseId,
      name: text(release.name, `Release ${releaseId}`),
      definition: { id: typeof definitionId === 'number' ? definitionId : 0, name: text(release.releaseDefinition?.name, 'Release') },
      url: releaseWebUrl(org, projectId, releaseId),
      source: sourceOf(release),
      createdBy,
      createdAt: optionalTimestamp(release.createdOn) ?? 0,
      changedAt: changedAt(release),
      state: releaseState(release, states),
      stages,
      active: states.some(state => state === 'running' || state === 'waiting'),
      mine: me !== '' && (createdBy.id === me || createdFor.id === me),
      watched
    }
  }, MALFORMED.release)
}

function issuesOfTask(task: RawTask) {
  const raw = (task.issues ?? []).map(issue => ({
    type: typeof issue.issueType === 'string' ? issue.issueType.toLowerCase() : '',
    message: issue.message,
    data: issue.data
  }))
  return issuesOf(raw)
}

function countOf(task: RawTask, type: string): number {
  return (task.issues ?? []).filter(issue => typeof issue.issueType === 'string' && issue.issueType.toLowerCase() === type).length
}

function taskView(phaseId: number, task: RawTask): StepView {
  const taskId = expectId(task.id)
  return {
    id: `${phaseId}:${taskId}`,
    name: text(task.name, `Task ${taskId}`),
    state: taskState(task.status),
    startedAt: optionalTimestamp(task.startTime),
    finishedAt: optionalTimestamp(task.finishTime),
    logId: typeof task.logUrl === 'string' ? encodeLogId(phaseId, taskId) : null,
    logLines: null,
    errorCount: countOf(task, 'error'),
    warningCount: countOf(task, 'warning'),
    issues: issuesOfTask(task)
  }
}

function jobViews(phase: RawPhase): JobView[] {
  const phaseId = expectId(phase.id)
  return (phase.deploymentJobs ?? []).map((deployment, index) => {
    const job = deployment.job
    const jobId = typeof job?.id === 'number' ? job.id : null
    return {
      id: `${phaseId}:${jobId ?? `#${index}`}`,
      name: text(job?.name, text(phase.name, 'Job')),
      state: job ? taskState(job.status) : taskState(phase.status),
      startedAt: optionalTimestamp(job?.startTime),
      finishedAt: optionalTimestamp(job?.finishTime),
      logId: jobId !== null && typeof job?.logUrl === 'string' ? encodeLogId(phaseId, jobId) : null,
      issues: job ? issuesOfTask(job) : [],
      steps: (deployment.tasks ?? []).map(task => taskView(phaseId, task))
    }
  })
}

function stageView(env: RawEnvironment): StageView {
  const step = lastStep(env)
  const jobs = ranked(step?.releaseDeployPhases ?? []).flatMap(jobViews)
  const starts = jobs.map(job => job.startedAt).filter((time): time is number => time !== null)
  const ends = jobs.map(job => job.finishedAt).filter((time): time is number => time !== null)
  const state = environmentState(env.status)
  const settled = state !== 'running' && state !== 'waiting'
  return {
    id: String(expectId(env.id)),
    identifier: null,
    name: text(env.name, `Stage ${String(env.id)}`),
    state,
    startedAt: starts.length > 0 ? Math.min(...starts) : optionalTimestamp(step?.queuedOn),
    finishedAt: settled && ends.length > 0 ? Math.max(...ends) : null,
    attempt: typeof step?.attempt === 'number' ? step.attempt : 1,
    jobs,
    canRetry: false,
    approvalId: null
  }
}

/**
 * A release in the run tab's shape: stages are the release's stages, jobs its deploy phases' agent jobs, steps their
 * tasks. run.buildId carries the release id; a release has no approvals, retries or cancel here.
 */
export function releaseView(org: string, release: RawRelease, summary: ReleaseSummary, now: number): RunView {
  return shaped(() => {
    const stages = ranked(release.environments ?? []).map(stageView)
    const startedAt = stages.map(stage => stage.startedAt).filter((time): time is number => time !== null)
    return {
      org,
      run: {
        org,
        projectId: summary.projectId,
        buildId: summary.releaseId,
        projectName: '',
        pipeline: summary.definition,
        runNumber: summary.name,
        url: summary.url,
        branch: summary.source,
        prId: null,
        reason: text(release.reason, ''),
        repository: null,
        requestedFor: summary.createdBy,
        state: summary.state,
        queuedAt: summary.createdAt,
        startedAt: startedAt.length > 0 ? Math.min(...startedAt) : null,
        finishedAt: summary.active ? null : summary.changedAt,
        stages: summary.stages,
        approvals: [],
        mine: summary.mine,
        watched: summary.watched
      },
      stages,
      failures: failuresOf(stages),
      canCancel: false,
      updatedAt: now,
      stale: false
    }
  }, MALFORMED.release)
}

/** Stage folders in the logs zip start with the stage's rank, like "2_ACC2/". */
export function stagePrefix(release: RawRelease, environmentId: number): string | null {
  const env = (release.environments ?? []).find(item => item.id === environmentId)
  return typeof env?.rank === 'number' ? `${env.rank}_` : null
}
