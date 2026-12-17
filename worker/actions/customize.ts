import * as path from 'node:path'
import type { ActionChoices, ActionCustom, ActionWorkspace } from '../../src/shared/actions'
import type { StorePort } from '../connections'
import { actionCustomBad } from '../messages'
import { validAgent } from '../workspace/command'
import { validRef } from '../workspace/arm'
import type { ActionFs } from './catalog'
import { EFFORT_NAME, MAX_INPUT_CHARS, MODEL_NAME, workspacesOf, type ActionDef } from './definition'

export const ACTION_CHOICES_KEY = 'actionChoices'
export const MAX_EXTRA_CHARS = 20_000
export const MAX_RECENT_MODELS = 8
const CHOICES_CAP = 500
const MAX_AGENTS = 100

/** The values a run uses: the file's, then the remembered ones, then this run's Customize. */
export interface Effective {
  cli: string
  model: string | null
  effort: string | null
  agentName: string | null
  inputs: Record<string, string>
  workspace: ActionWorkspace
  branch: string | null
  extra: string
  prompt: string | null
}

export interface FileValues { cli: string; model: string | null; effort: string | null; agentName: string | null; inputs: Record<string, string>; workspace: ActionWorkspace }

export interface ActionChoiceStore {
  get(scope: string, file: string): ActionChoices | null
  /** Keeps `choices` for the action, or forgets it when empty; a model joins the recent ones. */
  remember(scope: string, file: string, choices: ActionChoices, model: string | null): Promise<void>
  models(): string[]
}

export async function createActionChoices(store: StorePort): Promise<ActionChoiceStore> {
  const stored = await store.get<unknown>(ACTION_CHOICES_KEY)
  const saved = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const actions = new Map(Object.entries(isMap(saved.actions) ? saved.actions : {}).filter((entry): entry is [string, ActionChoices] => isMap(entry[1])))
  let models = Array.isArray(saved.models) ? saved.models.filter((model): model is string => typeof model === 'string' && MODEL_NAME.test(model)).slice(0, MAX_RECENT_MODELS) : []
  let writes: Promise<void> = Promise.resolve()
  const keyOf = (scope: string, file: string) => `${scope}\u0000${file}`
  return {
    get: (scope, file) => actions.get(keyOf(scope, file)) ?? null,
    remember(scope, file, choices, model) {
      const key = keyOf(scope, file)
      actions.delete(key)
      if (Object.keys(choices).length > 0) actions.set(key, choices)
      if (actions.size > CHOICES_CAP) actions.delete(actions.keys().next().value as string)
      if (model !== null) models = [model, ...models.filter(each => each !== model)].slice(0, MAX_RECENT_MODELS)
      const value = { actions: Object.fromEntries(actions), models }
      writes = writes.catch(() => {}).then(() => store.set(ACTION_CHOICES_KEY, value))
      return writes
    },
    models: () => [...models]
  }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function fileValues(action: ActionDef, defaultAgent: string): FileValues {
  return {
    cli: action.agent.cli ?? defaultAgent,
    model: action.agent.model,
    effort: action.agent.effort,
    agentName: action.agent.name,
    inputs: Object.fromEntries(action.inputs.map(input => [input.name, input.default ?? ''])),
    workspace: action.workspace
  }
}

/** The stored choices still valid for the action and different from its file: what a plain click changes. */
export function rememberedOf(action: ActionDef, defaultAgent: string, stored: ActionChoices | null): ActionChoices {
  if (!stored) return {}
  const checked = choicesOf(action, stored)
  return 'problem' in checked ? {} : differing(fileValues(action, defaultAgent), checked)
}

export function effectiveOf(action: ActionDef, defaultAgent: string, stored: ActionChoices | null, custom: ActionCustom | undefined): Effective | { problem: string } {
  const file = fileValues(action, defaultAgent)
  const remembered = rememberedOf(action, defaultAgent, stored)
  const given = custom ? choicesOf(action, custom) : {}
  if ('problem' in given) return given
  const extra = custom?.extra ?? ''
  if (typeof extra !== 'string' || extra.length > MAX_EXTRA_CHARS) return bad(`extra instructions are longer than ${MAX_EXTRA_CHARS} characters.`)
  const branch = custom?.branch ?? null
  if (branch !== null && (typeof branch !== 'string' || branch === '' || validRef(branch) !== branch)) return bad(`${JSON.stringify(branch)} isn't a branch name git takes.`)
  const prompt = custom?.prompt ?? null
  if (prompt !== null && (typeof prompt !== 'string' || prompt.trim() === '')) return bad('the prompt is empty.')
  const pick = <K extends keyof ActionChoices>(key: K): ActionChoices[K] | undefined => (key in given ? given[key] : key in remembered ? remembered[key] : undefined)
  const model = pick('model') === undefined ? file.model : (pick('model') as string | null)
  return {
    cli: pick('cli') ?? file.cli,
    model,
    // A new model drops the effort of the old one unless an effort is given with it.
    effort: model === null ? null : pick('effort') !== undefined ? (pick('effort') as string | null) : pick('model') === undefined ? file.effort : null,
    agentName: pick('agentName') === undefined ? file.agentName : (pick('agentName') as string | null),
    inputs: { ...file.inputs, ...remembered.inputs, ...given.inputs },
    workspace: pick('workspace') ?? file.workspace,
    branch,
    extra: extra.trim(),
    prompt
  }
}

/** The choices worth remembering after a customised run: those that differ from the file. */
export function choicesToKeep(action: ActionDef, defaultAgent: string, effective: Effective): ActionChoices {
  return differing(fileValues(action, defaultAgent), effective)
}

export function missingInputs(action: ActionDef, inputs: Record<string, string>): string[] {
  return action.inputs.filter(input => input.required && (inputs[input.name] ?? '').trim() === '').map(input => input.name)
}

export function inputVariables(inputs: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`input.${name}`, value]))
}

function choicesOf(action: ActionDef, raw: ActionChoices): ActionChoices | { problem: string } {
  const choices: ActionChoices = {}
  if (raw.cli !== undefined) {
    if (typeof raw.cli !== 'string' || !validAgent(raw.cli)) return bad('the CLI must be an agent name such as copilot or claude.')
    choices.cli = raw.cli
  }
  if (raw.model !== undefined) {
    if (raw.model !== null && (typeof raw.model !== 'string' || !MODEL_NAME.test(raw.model))) return bad(`${JSON.stringify(raw.model)} isn't a model name.`)
    choices.model = raw.model
  }
  if (raw.effort !== undefined) {
    if (raw.effort !== null && (typeof raw.effort !== 'string' || !EFFORT_NAME.test(raw.effort))) return bad(`${JSON.stringify(raw.effort)} isn't a reasoning effort.`)
    choices.effort = raw.effort
  }
  if (raw.agentName !== undefined) {
    if (raw.agentName !== null && (typeof raw.agentName !== 'string' || !validAgent(raw.agentName))) return bad('a custom agent name may hold letters, digits, dots, dashes and underscores only.')
    choices.agentName = raw.agentName
  }
  if (raw.workspace !== undefined) {
    if (!workspacesOf(action.on).includes(raw.workspace)) return bad(`workspace must be ${workspacesOf(action.on).join(' or ')}.`)
    choices.workspace = raw.workspace
  }
  if (raw.inputs !== undefined) {
    if (!isMap(raw.inputs)) return bad('inputs must be names and values.')
    const inputs: Record<string, string> = {}
    for (const [name, value] of Object.entries(raw.inputs)) {
      const def = action.inputs.find(input => input.name === name)
      if (!def) return bad(`this action has no input ${JSON.stringify(name)}.`)
      if (typeof value !== 'string' || value.length > MAX_INPUT_CHARS) return bad(`${def.title} must be text of at most ${MAX_INPUT_CHARS} characters.`)
      if (def.options && value !== '' && !def.options.includes(value)) return bad(`${def.title} must be one of ${def.options.join(', ')}.`)
      inputs[name] = value
    }
    choices.inputs = inputs
  }
  return choices
}

function differing(file: FileValues, chosen: ActionChoices): ActionChoices {
  const kept: ActionChoices = {}
  if (chosen.cli !== undefined && chosen.cli !== file.cli) kept.cli = chosen.cli
  if (chosen.model !== undefined && chosen.model !== file.model) kept.model = chosen.model
  // A remembered model without an effort already means the model's own level.
  const effortKept = chosen.effort === null ? file.effort !== null && kept.model === undefined : chosen.effort !== file.effort || kept.model !== undefined
  if (chosen.effort !== undefined && effortKept) kept.effort = chosen.effort
  if (chosen.agentName !== undefined && chosen.agentName !== file.agentName) kept.agentName = chosen.agentName
  if (chosen.workspace !== undefined && chosen.workspace !== file.workspace) kept.workspace = chosen.workspace
  const inputs = Object.entries(chosen.inputs ?? {}).filter(([name, value]) => value !== (file.inputs[name] ?? ''))
  if (inputs.length > 0) kept.inputs = Object.fromEntries(inputs)
  return kept
}

function bad(what: string): { problem: string } {
  return { problem: actionCustomBad(what) }
}

/** Custom agent names per CLI, from the project's and the user's agent folders. */
export async function agentsFound(fs: ActionFs, roots: { project: string | null; home: string }): Promise<Record<string, string[]>> {
  const folders: [string, string, string[]][] = [
    ['copilot', path.join(roots.home, '.copilot', 'agents'), ['.agent.md', '.md']],
    ['claude', path.join(roots.home, '.claude', 'agents'), ['.md']],
    ...(roots.project
      ? ([
          ['copilot', path.join(roots.project, '.github', 'agents'), ['.agent.md', '.md']],
          ['claude', path.join(roots.project, '.claude', 'agents'), ['.md']]
        ] as [string, string, string[]][])
      : [])
  ]
  const found: Record<string, Set<string>> = { copilot: new Set(), claude: new Set() }
  for (const [cli, folder, suffixes] of folders) {
    const names = await fs.readdir(folder).catch(() => [] as string[])
    for (const file of names) {
      const suffix = suffixes.find(each => file.endsWith(each))
      const name = suffix ? file.slice(0, -suffix.length) : null
      if (name && validAgent(name) && found[cli].size < MAX_AGENTS) found[cli].add(name)
    }
  }
  return Object.fromEntries(Object.entries(found).map(([cli, names]) => [cli, [...names].sort()]))
}
