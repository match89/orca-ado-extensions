export interface SprintRef { org: string; projectId: string; teamId: string }

export function sprintFileText(ref: SprintRef): string {
  return `${JSON.stringify({ org: ref.org, projectId: ref.projectId, teamId: ref.teamId }, null, 2)}\n`
}

export function parseSprintRef(text: string): SprintRef | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { org, projectId, teamId } = value as Record<string, unknown>
  return filled(org) && filled(projectId) && filled(teamId) ? { org, projectId, teamId } : null
}

function filled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
