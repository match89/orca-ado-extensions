// Classic releases (Release Management): the Releases tab and the release tab.
import type { RunState, StageChip } from './pipelines'

export type ReleaseFilter = 'mine' | 'running' | 'failed'

export interface ReleaseKey {
  projectId: string
  releaseId: number
}

export interface ReleaseSummary extends ReleaseKey {
  org: string
  name: string
  definition: { id: number; name: string }
  url: string
  /** The primary artifact's version and branch, like "20261215.1 · main". */
  source: string
  createdBy: { id: string; name: string }
  createdAt: number
  /** When a stage last started or finished. */
  changedAt: number
  state: RunState
  stages: StageChip[]
  /** A stage is deploying or waiting for an approval, a gate or an agent. */
  active: boolean
  mine: boolean
  watched: boolean
}

export interface ReleasesSnapshot {
  org: string
  projectId: string
  releases: ReleaseSummary[]
  updatedAt: number
  stale: boolean
  message?: string
}

export const RELEASE_FAILED_WINDOW_MS = 7 * 24 * 60 * 60_000

export function releasesFor(filter: ReleaseFilter, releases: readonly ReleaseSummary[], now: number): ReleaseSummary[] {
  if (filter === 'mine') return releases.filter(release => release.mine)
  if (filter === 'running') return releases.filter(release => release.active)
  return releases.filter(release => release.state === 'failed' && now - release.changedAt < RELEASE_FAILED_WINDOW_MS)
}

export function releaseCounts(releases: readonly ReleaseSummary[], now: number): Record<ReleaseFilter, number> {
  return {
    mine: releasesFor('mine', releases, now).length,
    running: releasesFor('running', releases, now).length,
    failed: releasesFor('failed', releases, now).length
  }
}

export function isReleaseId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
