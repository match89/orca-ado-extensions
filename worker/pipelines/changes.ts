// The Changes view of the run and release tabs. What a build brought in doesn't change, so answers are kept.
import type { ChangesView } from '../../src/shared/changes'
import { changesOf } from '../ado/changes'
import type { AdoHttp } from '../ado/http'
import { artifactBuild, getRelease, listReleases, type RawRelease } from '../ado/releases'
import { expectId } from '../ado/shape'
import { badRequest, BAD_RELEASE, BAD_RUN, CHANGES_FIRST_RELEASE, CHANGES_LOAD_FAILED, CHANGES_NOT_BUILD, changesSince } from '../messages'
import { loadFailure } from '../org-status'

export interface ChangesService {
  run(input: { org: string; projectId: string; buildId: number }): Promise<ChangesView>
  release(input: { org: string; projectId: string; releaseId: number }): Promise<ChangesView>
  dispose(): void
}

const MAX_KEPT = 50
const PREVIOUS_TOP = 25

export function createChangesService(http: AdoHttp): ChangesService {
  const kept = new Map<string, Promise<ChangesView>>()

  function remember(key: string, read: () => Promise<ChangesView>): Promise<ChangesView> {
    const hit = kept.get(key)
    if (hit) return hit
    const value = read().catch(error => {
      if (kept.get(key) === value) kept.delete(key)
      throw loadFailure(error, CHANGES_LOAD_FAILED)
    })
    kept.set(key, value)
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string)
    return value
  }

  async function readRelease(org: string, projectId: string, releaseId: number): Promise<ChangesView> {
    const release = await getRelease(http, org, projectId, releaseId)
    const build = artifactBuild(release)
    if (!build) return { commits: [], workItems: [], moreCommits: false, moreWorkItems: false, note: CHANGES_NOT_BUILD }
    const previous = await previousRelease(org, projectId, release, build.buildId)
    if (previous) {
      // Changes between builds need both runs from the same pipeline; when they aren't, show the build's own.
      const between = await changesOf(http, org, build.projectId, { fromBuildId: previous.buildId, toBuildId: build.buildId }, changesSince(previous.name, previous.version)).catch(
        () => null
      )
      if (between) return between
    }
    return changesOf(http, org, build.projectId, { buildId: build.buildId }, CHANGES_FIRST_RELEASE)
  }

  /** The newest earlier release of the same definition that deployed an older build from the same project. */
  async function previousRelease(org: string, projectId: string, release: RawRelease, buildId: number): Promise<{ buildId: number; name: string; version: string } | null> {
    const definitionId = release.releaseDefinition?.id
    const releaseId = expectId(release.id)
    if (typeof definitionId !== 'number') return null
    const current = artifactBuild(release)
    const earlier = await listReleases(http, org, projectId, { definitionId, top: PREVIOUS_TOP }).catch(() => [])
    for (const raw of earlier) {
      if (typeof raw.id !== 'number' || raw.id >= releaseId) continue
      const build = artifactBuild(raw)
      if (build && build.projectId === current?.projectId && build.buildId < buildId) {
        return { buildId: build.buildId, name: typeof raw.name === 'string' ? raw.name : `Release ${raw.id}`, version: versionOf(raw) }
      }
    }
    return null
  }

  return {
    async run({ org, projectId, buildId }) {
      if (!isId(buildId)) throw badRequest(BAD_RUN)
      return remember(`${org}:run:${buildId}`, () => changesOf(http, org, projectId, { buildId }, null))
    },
    async release({ org, projectId, releaseId }) {
      if (!isId(releaseId)) throw badRequest(BAD_RELEASE)
      return remember(`${org}:release:${releaseId}`, () => readRelease(org, projectId, releaseId))
    },
    dispose: () => kept.clear()
  }
}

function versionOf(release: RawRelease): string {
  const artifacts = release.artifacts ?? []
  const primary = artifacts.find(artifact => artifact.isPrimary === true) ?? artifacts[0]
  const name = primary?.definitionReference?.version?.name
  return typeof name === 'string' ? name : ''
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
