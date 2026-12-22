import { sameArm, type ArmIdentity } from '../../src/shared/work'
import type { Job, Scheduler } from '../poll/scheduler'

export const DEFAULT_BRANCH_TEMPLATE = 'feature/{id}-{slug}'
export const DEFAULT_RUN_BRANCH_TEMPLATE = 'fix/{pipeline}-{runNumber}'
export const DEFAULT_RELEASE_BRANCH_TEMPLATE = 'fix/{definition}-{release}'

const ARMED_MS = 600_000
const SLUG_MAX = 40
const EXPIRY_JOB = 'workspace.arm'

export type ArmedBranch = { org: string; branch: string; base: string; prId: number }

export interface Arm {
  arm(armed: ArmedBranch): number
  take(): ArmedBranch | null
  disarm(only?: ArmIdentity): void
}

export interface ArmWatch {
  scheduler: Pick<Scheduler, 'upsert' | 'remove'>
  /** `taken` is the branch a workspace is being created on, when the arm was used rather than dropped. */
  changed(current: ArmIdentity | null, taken?: ArmedBranch): void
}

function slugOf(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, '')
  return slug || 'item'
}

function validSegment(raw: string): string {
  let segment = raw.replace(/\.{2,}/g, '.').replace(/^[.-]+/, '')
  for (let previous = ''; previous !== segment; ) {
    previous = segment
    segment = segment.replace(/(\.lock)+$/, '').replace(/[.-]+$/, '')
  }
  return segment
}

export function validRef(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._/-]+/g, '-').split('/').map(validSegment).filter(Boolean).join('/')
}

function expand(template: string, item: { id: number; title: string }): string {
  return validRef(template.split('{id}').join(String(item.id)).split('{slug}').join(slugOf(item.title)))
}

export function branchFor(template: string, item: { id: number; title: string }): string {
  return expand(template, item) || expand(DEFAULT_BRANCH_TEMPLATE, item)
}

export interface RunNaming { pipeline: string; runNumber: string; runId: number; branch: string }

/** A branch for fixing a run: {pipeline} is slugged, {runNumber}, {runId} and {branch} are kept as far as git allows. */
export function runBranchFor(template: string, run: RunNaming): string {
  const fill = (text: string) =>
    validRef(
      text
        .split('{pipeline}')
        .join(slugOf(run.pipeline))
        .split('{runNumber}')
        .join(run.runNumber)
        .split('{runId}')
        .join(String(run.runId))
        .split('{branch}')
        .join(run.branch)
    )
  return fill(template) || fill(DEFAULT_RUN_BRANCH_TEMPLATE)
}

export interface ReleaseNaming { definition: string; release: string; releaseId: number; branch: string }

/** A branch for fixing a release: {definition} and {release} are slugged, {releaseId} and {branch} kept as far as git allows. */
export function releaseBranchFor(template: string, release: ReleaseNaming): string {
  const fill = (text: string) =>
    validRef(
      text
        .split('{definition}')
        .join(slugOf(release.definition))
        .split('{release}')
        .join(slugOf(release.release))
        .split('{releaseId}')
        .join(String(release.releaseId))
        .split('{branch}')
        .join(release.branch)
    )
  return fill(template) || fill(DEFAULT_RELEASE_BRANCH_TEMPLATE)
}

function identityOf(armed: ArmedBranch): ArmIdentity {
  return { org: armed.org, prId: armed.prId }
}

export function createArm(now: () => number, watch?: ArmWatch): Arm {
  let armed: { value: ArmedBranch; until: number } | null = null

  const expiry: Job = {
    key: EXPIRY_JOB,
    visibleMs: ARMED_MS,
    backgroundMs: ARMED_MS,
    run: async () => {
      if (armed && now() >= armed.until) change(null)
    }
  }

  function change(next: { value: ArmedBranch; until: number } | null, taken?: ArmedBranch): void {
    armed = next
    watch?.scheduler.remove(EXPIRY_JOB)
    if (next) watch?.scheduler.upsert(expiry)
    if (taken) watch?.changed(null, taken)
    else watch?.changed(next && identityOf(next.value))
  }

  return {
    arm(value) {
      const next = { value, until: now() + ARMED_MS }
      change(next)
      return next.until
    },
    take() {
      const current = armed
      if (!current) return null
      const live = now() < current.until
      change(null, live ? current.value : undefined)
      return live ? current.value : null
    },
    disarm(only) {
      if (armed && (only === undefined || sameArm(identityOf(armed.value), only))) change(null)
    }
  }
}
