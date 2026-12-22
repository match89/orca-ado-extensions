import * as path from 'node:path'
import { isReleaseId } from '../../src/shared/releases'
import { isBuildId } from '../../src/shared/runs'
import { isValidOrgName } from '../ado/org'
import { BAD_RELEASE, BAD_RUN, badRequest, NO_LOCAL_WORKSPACE_RELEASE, NO_LOCAL_WORKSPACE_RUN } from '../messages'
import { openTabFile, type TabFileFs } from '../tab-files'
import type { HostCall } from '../workspace/focused'

export const RUN_FILE_MAX_AGE_MS = 7 * 24 * 60 * 60_000

export type RunFileFs = TabFileFs & Pick<typeof import('node:fs/promises'), 'readdir' | 'stat' | 'unlink' | 'utimes'>

const RUN_FILE_EXTENSION = '.adorun'
const RELEASE_FILE_EXTENSION = '.adorelease'
const MAX_PRUNED = 50

export function runFileName(org: string, buildId: number): string {
  if (!isValidOrgName(org) || !isBuildId(buildId)) throw badRequest(BAD_RUN)
  return `${org}.${buildId}${RUN_FILE_EXTENSION}`
}

export function releaseFileName(org: string, releaseId: number): string {
  if (!isValidOrgName(org) || !isReleaseId(releaseId)) throw badRequest(BAD_RELEASE)
  return `${org}.r${releaseId}${RELEASE_FILE_EXTENSION}`
}

export type OpenDeps = { call: HostCall; fs: RunFileFs; now: () => number }

export async function openRun(deps: OpenDeps, input: { org: string; projectId: string; buildId: number }): Promise<{ opened: boolean; message?: string }> {
  const text = `${JSON.stringify({ org: input.org, projectId: input.projectId, buildId: input.buildId }, null, 2)}\n`
  return openFile(deps, runFileName(input.org, input.buildId), RUN_FILE_EXTENSION, text, NO_LOCAL_WORKSPACE_RUN)
}

export async function openRelease(deps: OpenDeps, input: { org: string; projectId: string; releaseId: number }): Promise<{ opened: boolean; message?: string }> {
  const text = `${JSON.stringify({ org: input.org, projectId: input.projectId, releaseId: input.releaseId }, null, 2)}\n`
  return openFile(deps, releaseFileName(input.org, input.releaseId), RELEASE_FILE_EXTENSION, text, NO_LOCAL_WORKSPACE_RELEASE)
}

/** Opens a tab file and deletes files of the same kind not opened for a week. */
export async function openFile(
  deps: OpenDeps,
  name: string | ((folder: string) => Promise<string>),
  extension: string,
  text: string,
  noWorkspace: string
): Promise<{ opened: boolean; message?: string }> {
  const opened = await openTabFile(deps, name, text, noWorkspace)
  if (!opened.opened) return opened
  const openedAt = new Date(deps.now())
  await deps.fs.utimes(opened.file, openedAt, openedAt).catch(() => {})
  await prune(deps.fs, path.dirname(opened.file), path.basename(opened.file), extension, deps.now() - RUN_FILE_MAX_AGE_MS)
  return { opened: true }
}

async function prune(fs: RunFileFs, folder: string, kept: string, extension: string, writtenBefore: number): Promise<void> {
  const names = await fs.readdir(folder).catch(() => [])
  let deletes = 0
  for (const name of names.sort()) {
    if (deletes === MAX_PRUNED) return
    if (name === kept || !name.endsWith(extension)) continue
    const file = path.join(folder, name)
    const stat = await fs.stat(file).catch(() => null)
    if (!stat || stat.mtimeMs >= writtenBefore) continue
    deletes += 1
    await fs.unlink(file).catch(() => {})
  }
}
