import type { PrChecks, PrKey } from '../../src/shared/prs'
import type { Stamped } from '../data/entities'
import { FRESHNESS } from '../data/freshness'
import type { CheckRecord, PrRecord } from '../data/records'
import { MALFORMED } from '../messages'
import type { AdoHttp } from './http'
import { expectList, shaped } from './shape'

export interface RawEvaluation {
  evaluationId?: unknown
  status: string
  configuration?: {
    isBlocking?: boolean
    isEnabled?: boolean
    type?: { displayName?: string }
    settings?: { buildDefinitionId?: unknown; displayName?: unknown }
  }
  /** Internal to Azure DevOps and undocumented; for build policies it names the run and whether it expired. */
  context?: { buildId?: unknown; isExpired?: unknown }
}

/** What running a build check again does: queue a new run, queue its first one (manual builds), or nothing. */
export type Requeue = 'requeue' | 'queue' | null

type BuildState = PrChecks['build']
type PolicyState = PrChecks['policies']

export const MAX_CHECK_READS = 8

const BUILD_POLICY_TYPE = 'Build'
const BUILD_SEVERITY: Record<BuildState, number> = { none: 0, succeeded: 1, running: 2, failed: 3 }
const POLICY_SEVERITY: Record<PolicyState, number> = { none: 0, approved: 1, pending: 2, rejected: 3 }

export async function loadEvaluations(http: AdoHttp, org: string, key: PrKey): Promise<RawEvaluation[]> {
  const { data } = await http.json<{ value: RawEvaluation[] }>({
    org,
    project: key.projectId,
    path: '/_apis/policy/evaluations',
    query: { artifactId: `vstfs:///CodeReview/CodeReviewId/${key.projectId}/${key.prId}` },
    apiVersion: '7.1-preview.1'
  })
  return shaped(() => expectList<RawEvaluation>(data.value), MALFORMED.pullRequest)
}

export function checksDue(pr: PrRecord, checks: Stamped<CheckRecord> | undefined, now: number): boolean {
  if (pr.status !== 'active') return false
  if (!checks) return true
  const { value, at } = checks
  const age = now - at
  return (
    value.commit !== pr.sourceCommit ||
    value.reviewers !== pr.reviewers ||
    (value.build === 'running' && age >= FRESHNESS.checksRunning) ||
    age >= FRESHNESS.checksIdle
  )
}

export async function readChecks(http: AdoHttp, org: string, pr: PrRecord): Promise<CheckRecord> {
  const evaluations = await loadEvaluations(http, org, pr)
  return { build: buildStateOf(evaluations), policies: policyStateOf(evaluations), commit: pr.sourceCommit, reviewers: pr.reviewers }
}

export function buildStateOf(evaluations: RawEvaluation[]): BuildState {
  return worstOf(evaluations.filter(isBuildPolicy).map(evaluation => buildStateFor(evaluation.status)), BUILD_SEVERITY, 'none')
}

export function policyStateOf(evaluations: RawEvaluation[]): PolicyState {
  const counted = evaluations.filter(evaluation => !isBuildPolicy(evaluation) && isBlockingAndEnabled(evaluation))
  return worstOf(counted.map(evaluation => policyStateFor(evaluation.status)), POLICY_SEVERITY, 'none')
}

function worstOf<S extends string>(states: S[], severity: Record<S, number>, none: S): S {
  return states.reduce((worst, state) => (severity[state] > severity[worst] ? state : worst), none)
}

export function isBuildPolicy({ configuration }: RawEvaluation): boolean {
  const definitionId = configuration?.settings?.buildDefinitionId
  return configuration?.type?.displayName === BUILD_POLICY_TYPE || (definitionId !== undefined && definitionId !== null)
}

export function isBlockingAndEnabled({ configuration }: RawEvaluation): boolean {
  return configuration?.isBlocking !== false && configuration?.isEnabled !== false
}

export function buildIdOf(evaluation: RawEvaluation): number | null {
  const id = Number(evaluation.context?.buildId)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * Whether an enabled build check may run again: a failed or expired one re-queues, a manual one that never ran queues.
 * A build that is queued or running already, and every other policy, can't.
 */
export function requeueOf(evaluation: RawEvaluation): Requeue {
  if (typeof evaluation.evaluationId !== 'string' || evaluation.evaluationId === '') return null
  if (!isBuildPolicy(evaluation) || evaluation.configuration?.isEnabled === false) return null
  const { status } = evaluation
  // An expired build goes back to queued with its old build id; a live queued or running one isn't expired.
  if (status !== 'running' && status !== 'notApplicable' && evaluation.context?.isExpired === true) return 'requeue'
  if (status === 'queued' && buildIdOf(evaluation) === null) return 'queue'
  if (status === 'queued' || status === 'running' || status === 'notApplicable') return null
  if (status === 'rejected' || status === 'broken') return 'requeue'
  return null
}

function buildStateFor(status: string): BuildState {
  switch (status) {
    case 'queued':
    case 'running':
      return 'running'
    case 'approved':
      return 'succeeded'
    case 'rejected':
    case 'broken':
      return 'failed'
    default:
      return 'none'
  }
}

function policyStateFor(status: string): PolicyState {
  switch (status) {
    case 'queued':
    case 'running':
      return 'pending'
    case 'approved':
      return 'approved'
    case 'rejected':
    case 'broken':
      return 'rejected'
    default:
      return 'none'
  }
}
