import type { ReviewKey } from '../../src/shared/reviews'
import { isValidOrgName } from '../ado/org'
import { BAD_PR_TAB, badRequest, NO_LOCAL_WORKSPACE_PR } from '../messages'
import { openFile, type OpenDeps } from '../pipelines/run-file'

export const PR_FILE_EXTENSION = '.adopr'
const MAX_TITLE = 50
const MAX_KEY_PART = 100
// Characters a file name can't hold on some system, and the separator the org suffix uses.
const UNSAFE = /[\u0000-\u001f\u007f/\\:*?"<>|·]/g

function titlePart(title: string): string {
  const clean = title.replace(UNSAFE, ' ').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim()
  const chars = [...clean]
  const cut = chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 1).join('').trimEnd()}…` : clean
  return cut.replace(/[.\s]+$/, '')
}

const suffixOf = (org: string): string => ` · ${org}${PR_FILE_EXTENSION}`

/** `!4101 Fix login · fabrikam.adopr`: the tab shows the file name, so it starts with what people look for. */
export function prFileName(org: string, prId: number, title: string): string {
  if (!isValidOrgName(org) || !Number.isSafeInteger(prId) || prId <= 0) throw badRequest(BAD_PR_TAB)
  const part = titlePart(title)
  return `!${prId}${part ? ` ${part}` : ''}${suffixOf(org)}`
}

/** A file this pull request opened before, kept so its tab is found again after the title changes. */
export function earlierPrFile(names: readonly string[], org: string, prId: number): string | null {
  const suffix = suffixOf(org)
  return names.find(name => name.startsWith(`!${prId} `) && name.endsWith(suffix)) ?? null
}

const keyPart = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_KEY_PART

export async function openPrTab(deps: OpenDeps, input: ReviewKey & { title: string }): Promise<{ opened: boolean; message?: string }> {
  const { org, projectId, repoId, prId, title } = input
  if (!keyPart(projectId) || !keyPart(repoId) || typeof title !== 'string') throw badRequest(BAD_PR_TAB)
  const fresh = prFileName(org, prId, title)
  const text = `${JSON.stringify({ org, projectId, repoId, prId }, null, 2)}\n`
  const pick = async (folder: string): Promise<string> => {
    const names = await deps.fs.readdir(folder).catch(() => [] as string[])
    return earlierPrFile(names, org, prId) ?? fresh
  }
  return openFile(deps, pick, PR_FILE_EXTENSION, text, NO_LOCAL_WORKSPACE_PR)
}
