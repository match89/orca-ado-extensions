import type { ReviewKey } from '../shared/reviews'

export function parsePrRef(text: string): ReviewKey | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { org, projectId, repoId, prId } = value as Record<string, unknown>
  if (!filled(org) || !filled(projectId) || !filled(repoId)) return null
  if (typeof prId !== 'number' || !Number.isSafeInteger(prId) || prId <= 0) return null
  return { org, projectId, repoId, prId }
}

function filled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
