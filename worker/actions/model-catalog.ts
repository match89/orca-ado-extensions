import type { ModelOption } from '../../src/shared/actions'
import { EFFORT_NAME, MODEL_NAME } from './definition'
import type { OrcaRun } from './chat-launch'

/** The models Orca lists for each agent CLI, kept a while because the first listing is slow. */
export interface ModelCatalog {
  /** The CLI's models, or null when Orca can't list them. */
  of(cli: string): Promise<ModelOption[] | null>
  /** Forgets the lists, so the next ask reads them again. */
  forget(): void
}

export const CATALOG_KEEP_MS = 30 * 60_000
const FAILED_KEEP_MS = 60_000
const MAX_MODELS = 100
const MAX_TEXT = 200

export function createModelCatalog(run: OrcaRun, now: () => number): ModelCatalog {
  const kept = new Map<string, { at: number; models: Promise<ModelOption[] | null> }>()
  return {
    of(cli) {
      const entry = kept.get(cli)
      if (entry && now() - entry.at < CATALOG_KEEP_MS) return entry.models
      const at = now()
      const models = listed(run, cli).then(found => {
        // A failed listing is asked again soon, not kept for the whole while.
        if (found === null && kept.get(cli)?.models === models) kept.set(cli, { at: at - CATALOG_KEEP_MS + FAILED_KEEP_MS, models })
        return found
      })
      kept.set(cli, { at, models })
      return models
    },
    forget() {
      kept.clear()
    }
  }
}

async function listed(run: OrcaRun, cli: string): Promise<ModelOption[] | null> {
  try {
    const result = await run(['agent', 'models', `--agent=${cli}`, '--json'])
    return modelsOf(JSON.parse(result.stdout))
  } catch {
    return null
  }
}

/** The models in an `orca agent models --json` reply; null when it isn't one. */
export function modelsOf(reply: unknown): ModelOption[] | null {
  const root = mapOf(reply)
  const models = root?.ok === true ? mapOf(root.result)?.models : null
  if (!Array.isArray(models)) return null
  const found: ModelOption[] = []
  for (const raw of models.slice(0, MAX_MODELS)) {
    const model = mapOf(raw)
    const id = model?.id
    if (!model || typeof id !== 'string' || !MODEL_NAME.test(id) || found.some(each => each.id === id)) continue
    const efforts = (Array.isArray(model.efforts) ? model.efforts : [])
      .map(mapOf)
      .filter((effort): effort is Record<string, unknown> => effort !== null && typeof effort.value === 'string' && EFFORT_NAME.test(effort.value))
      .map(effort => ({ value: effort.value as string, label: textOf(effort.label) || (effort.value as string), description: textOf(effort.description) }))
    const defaultEffort = typeof model.defaultEffort === 'string' && efforts.some(effort => effort.value === model.defaultEffort) ? model.defaultEffort : null
    found.push({ id, label: textOf(model.label) || id, description: textOf(model.description), efforts, defaultEffort })
  }
  return found
}

function mapOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_TEXT) : ''
}
