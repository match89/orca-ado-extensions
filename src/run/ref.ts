import { isReleaseId } from '../shared/releases'
import { isBuildId } from '../shared/runs'

/** A pipeline run or a classic release; for a release, buildId carries the release id. */
export interface RunRef {
  kind: 'run' | 'release'
  org: string
  projectId: string
  buildId: number
}

export function parseRunRef(text: string): RunRef | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { org, projectId, buildId, releaseId } = value as Record<string, unknown>
  if (!filled(org) || !filled(projectId)) return null
  if (isBuildId(buildId)) return { kind: 'run', org, projectId, buildId }
  if (isReleaseId(releaseId)) return { kind: 'release', org, projectId, buildId: releaseId }
  return null
}

function filled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
