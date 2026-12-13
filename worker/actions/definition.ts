import type { ActionWorkspace } from '../../src/shared/actions'
import { validAgent } from '../workspace/command'
import { splitFrontMatter, type Yaml, type YamlMap } from './front-matter'

export const WORK_ITEM_SOURCES = ['item', 'comments', 'links', 'tasks', 'parent', 'linkedPrs'] as const

export type WorkItemSource = (typeof WORK_ITEM_SOURCES)[number]

export type AgentCli = 'copilot' | 'claude'

export interface WorkItemWhen { type: string[] | null; state: string[] | null; assignedToMe: boolean | null }

export interface ActionDef {
  id: string
  title: string
  on: 'workItem'
  when: WorkItemWhen
  workspace: ActionWorkspace
  agent: { cli: AgentCli | null; name: string | null }
  context: WorkItemSource[]
  confirm: boolean | null
  body: string
}

export const WORK_ITEM_VARIABLES = ['contextDir', 'outputFile', 'branch', 'org', 'project', 'item.id', 'item.type', 'item.title', 'item.url'] as const

export type Variables = Record<(typeof WORK_ITEM_VARIABLES)[number], string>

export const MAX_TITLE_CHARS = 60

const ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const KEYS = new Set(['title', 'on', 'when', 'workspace', 'agent', 'context', 'output', 'confirm'])
const LATER_ON = new Set(['pullRequest', 'run'])
const LATER_WORKSPACE = new Set(['prSource', 'runBranch'])
const LATER_OUTPUT = new Set(['pullRequestDraft', 'reviewComments'])
const CLIS: ReadonlySet<string> = new Set<AgentCli>(['copilot', 'claude'])
const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g

class Invalid extends Error {}

export function actionIdOf(file: string): string | null {
  const id = file.endsWith('.md') ? file.slice(0, -3) : null
  return id !== null && ACTION_ID.test(id) ? id : null
}

export function readAction(file: string, text: string): { action: ActionDef } | { problem: string } {
  const id = actionIdOf(file)
  if (id === null) return { problem: 'Name the file with letters, digits, dots, dashes or underscores, ending in .md.' }
  const parsed = splitFrontMatter(text)
  if ('error' in parsed) return { problem: parsed.error }
  try {
    return { action: actionOf(id, parsed.data, parsed.body) }
  } catch (error) {
    if (error instanceof Invalid) return { problem: error.message }
    throw error
  }
}

export function variablesIn(body: string): string[] {
  return [...new Set([...body.matchAll(VARIABLE)].map(match => match[1]))]
}

export function render(body: string, values: Variables): string {
  return body.replace(VARIABLE, (_, name: string) => values[name as keyof Variables])
}

function actionOf(id: string, data: YamlMap, body: string): ActionDef {
  const unknown = Object.keys(data).filter(key => !KEYS.has(key))
  if (unknown.length > 0) throw new Invalid(`Unknown key ${quoted(unknown[0])}. Keys: ${[...KEYS].join(', ')}.`)
  const title = text(data.title, 'title')
  if (title.length > MAX_TITLE_CHARS) throw new Invalid(`The title is longer than ${MAX_TITLE_CHARS} characters.`)

  const on = text(data.on, 'on')
  if (LATER_ON.has(on)) throw new Invalid(`on: ${on} is supported in a later version.`)
  if (on !== 'workItem') throw new Invalid(`on must be workItem, pullRequest or run, not ${quoted(on)}.`)

  const workspace = text(data.workspace, 'workspace')
  if (LATER_WORKSPACE.has(workspace)) throw new Invalid(`workspace: ${workspace} is for a pull request or run action, supported in a later version.`)
  if (workspace !== 'newBranch' && workspace !== 'current') throw new Invalid(`workspace must be newBranch or current for a work item, not ${quoted(workspace)}.`)

  const output = data.output === undefined || data.output === null ? 'none' : text(data.output, 'output')
  if (LATER_OUTPUT.has(output)) throw new Invalid(`output: ${output} is supported in a later version.`)
  if (output !== 'none') throw new Invalid(`output must be none, pullRequestDraft or reviewComments, not ${quoted(output)}.`)

  const confirm = data.confirm === undefined || data.confirm === null ? null : flag(data.confirm, 'confirm')
  if (body === '') throw new Invalid('The prompt after the front matter is empty.')
  const unknownVariable = variablesIn(body).find(name => !(WORK_ITEM_VARIABLES as readonly string[]).includes(name))
  if (unknownVariable !== undefined) throw new Invalid(`Unknown variable {{${unknownVariable}}}. Variables: ${WORK_ITEM_VARIABLES.join(', ')}.`)

  return { id, title, on, when: whenOf(data.when), workspace, agent: agentOf(data.agent), context: contextOf(data.context), confirm, body }
}

function whenOf(value: Yaml | undefined): WorkItemWhen {
  if (value === undefined || value === null) return { type: null, state: null, assignedToMe: null }
  const map = mapOf(value, 'when')
  const unknown = Object.keys(map).find(key => key !== 'type' && key !== 'state' && key !== 'assignedToMe')
  if (unknown !== undefined) throw new Invalid(`when.${unknown} isn't a work item filter. Filters: type, state, assignedToMe.`)
  return {
    type: map.type === undefined ? null : names(map.type, 'when.type'),
    state: map.state === undefined ? null : names(map.state, 'when.state'),
    assignedToMe: map.assignedToMe === undefined ? null : flag(map.assignedToMe, 'when.assignedToMe')
  }
}

function agentOf(value: Yaml | undefined): ActionDef['agent'] {
  if (value === undefined || value === null) return { cli: null, name: null }
  const map = mapOf(value, 'agent')
  const unknown = Object.keys(map).find(key => key !== 'cli' && key !== 'name')
  if (unknown !== undefined) throw new Invalid(`agent.${unknown} isn't known. Use agent.cli and agent.name.`)
  const cli = map.cli === undefined || map.cli === null ? null : text(map.cli, 'agent.cli')
  if (cli !== null && !CLIS.has(cli)) throw new Invalid(`agent.cli must be copilot or claude, not ${quoted(cli)}.`)
  const name = map.name === undefined || map.name === null ? null : text(map.name, 'agent.name')
  if (name !== null && !validAgent(name)) throw new Invalid('agent.name may hold letters, digits, dots, dashes and underscores only.')
  return { cli: cli as AgentCli | null, name }
}

function contextOf(value: Yaml | undefined): WorkItemSource[] {
  if (value === undefined || value === null) return ['item']
  const sources = names(value, 'context')
  const unknown = sources.find(source => !(WORK_ITEM_SOURCES as readonly string[]).includes(source))
  if (unknown !== undefined) throw new Invalid(`context ${quoted(unknown)} isn't known. Sources: ${WORK_ITEM_SOURCES.join(', ')}.`)
  return [...new Set(sources)] as WorkItemSource[]
}

function text(value: Yaml | undefined, key: string): string {
  if (value === undefined || value === null) throw new Invalid(`${key} is required.`)
  if (typeof value !== 'string' || value.trim() === '') throw new Invalid(`${key} must be text.`)
  return value.trim()
}

function flag(value: Yaml, key: string): boolean {
  if (typeof value !== 'boolean') throw new Invalid(`${key} must be true or false.`)
  return value
}

function names(value: Yaml, key: string): string[] {
  const list = Array.isArray(value) ? value : [value]
  if (list.length === 0 || list.some(each => typeof each !== 'string' || each.trim() === '')) throw new Invalid(`${key} must be a name or a list of names.`)
  return (list as string[]).map(each => each.trim())
}

function mapOf(value: Yaml, key: string): YamlMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Invalid(`${key} must hold indented keys.`)
  return value
}

function quoted(value: string): string {
  return JSON.stringify(value)
}
