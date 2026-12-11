import { sprintFileText } from '../../src/sprint/ref'
import { isValidOrgName } from '../ado/org'
import { BAD_SPRINT, badRequest, NO_LOCAL_WORKSPACE_SPRINT } from '../messages'
import { openTabFile, type TabFileFs } from '../tab-files'
import type { HostCall } from '../workspace/focused'

const ID = /^[A-Za-z0-9-]{1,64}$/

// The editor tab is titled with its file name, so the name carries the team and organization.
export function sprintFileName(org: string, teamId: string, teamName?: string | null): string {
  if (!isValidOrgName(org) || !ID.test(teamId)) throw badRequest(BAD_SPRINT)
  const label = (teamName ?? '').replace(/[^\p{L}\p{N} _().,&'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return label ? `Sprint - ${label} (${org}).adosprint` : `${org}.${teamId}.adosprint`
}

export async function openSprintBoard(
  deps: { call: HostCall; fs: TabFileFs; teamName?: (org: string, projectId: string, teamId: string) => Promise<string | null> },
  input: { org: string; projectId: string; teamId: string }
): Promise<{ opened: boolean; message?: string }> {
  const teamName = await deps.teamName?.(input.org, input.projectId, input.teamId).catch(() => null)
  const name = sprintFileName(input.org, input.teamId, teamName)
  const opened = await openTabFile(deps, name, sprintFileText(input), NO_LOCAL_WORKSPACE_SPRINT)
  return opened.opened ? { opened: true } : opened
}
