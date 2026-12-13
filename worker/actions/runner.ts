import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ActionButton, ActionPreview, ItemActionInput, ItemActionResult, ItemActions } from '../../src/shared/actions'
import type { StartRefused, WorkItemDetails } from '../../src/shared/work'
import { branchName } from '../ado/pr-links'
import {
  ACTION_CHANGED,
  ACTION_GONE,
  ACTION_NEEDS_REPO,
  ACTION_NOT_LISTED,
  ACTION_PROMPT_TOO_LONG,
  ACTION_UNTRUSTED,
  agentNotFound,
  BAD_AGENT,
  contextNotWritten,
  NO_ITEM_WORKSPACE,
  NO_PROJECT
} from '../messages'
import type { DraftFs } from '../wiki/draft-files'
import { branchFor } from '../workspace/arm'
import { MAX_PROMPT_BYTES, MAX_WINDOWS_PROMPT_BYTES, validAgent } from '../workspace/command'
import { focusedWorkspace, isLocalWorkspace, listWorkspaces, type WorkspaceEntry } from '../workspace/focused'
import { createItemWorkspace, launchItemAgent, projectIdOf, refuse, type LaunchDeps } from '../workspace/launch'
import type { PendingLinks } from '../workspace/pending'
import type { RemoteSets } from '../workspace/remotes'
import { localRepos, type LocalRepo } from '../workspace/repo-candidates'
import { projectOf } from '../workspace/repo-for-item'
import { exclusively, refOf, workspaceOfItem, type Starting } from '../workspace/start'
import { claudeAgentLine, type AgentNames } from './agent-name'
import { readCatalog, trustScope, type ActionFs, type ActionTrust, type LoadedAction } from './catalog'
import { contextDirOf, contextFileNames, contextFiles, writeContext } from './context'
import { render, type ActionDef, type AgentCli, type Variables, type WorkItemWhen } from './definition'

export interface ActionDeps extends LaunchDeps {
  pending: PendingLinks
  remoteSets: RemoteSets
  fs: ActionFs & DraftFs
  home: string
  platform: string
  trust: ActionTrust
  agentNames: AgentNames
  item: (org: string, id: number) => Promise<{ id: number; title: string }>
  details: (org: string, id: number, comments: boolean) => Promise<WorkItemDetails>
  me: (org: string) => Promise<string | null>
  branchTemplate: () => string
  defaultAgent: () => string
}

interface Place { workspace: WorkspaceEntry | null; repo: LocalRepo | null; projectId: string | null; projectPath: string | null }

type RunInput = ItemActionInput & { key: string; hash: string; trust?: boolean }

const OUTPUT_FILE = 'output.json'

export function registerActionHandlers(orca: OrcaWorkerApi, deps: ActionDeps, starting: Starting): void {
  orca.panels.handle('work.actions', input => itemActions(deps, input))
  orca.panels.handle('work.previewAction', input => previewAction(deps, input))
  orca.panels.handle('work.runAction', input => exclusively(deps, starting, input, 'agent', () => runAction(deps, input)))
}

async function itemActions(deps: ActionDeps, input: ItemActionInput): Promise<ItemActions> {
  const details = await deps.details(input.org, input.id, false)
  const place = await placeOf(deps, input, details)
  const catalog = await readCatalog(deps.fs, { projectPath: place.projectPath, home: deps.home })
  const me = await meIfAsked(deps, input.org, catalog.actions)
  const shown = catalog.actions.filter(loaded => applies(loaded.action.when, details, me))
  return { actions: await Promise.all(shown.map(loaded => buttonOf(deps, place, loaded))), problems: catalog.problems }
}

async function previewAction(deps: ActionDeps, input: ItemActionInput & { key: string }): Promise<ActionPreview | StartRefused> {
  const details = await deps.details(input.org, input.id, false)
  const place = await placeOf(deps, input, details)
  const loaded = await findAction(deps, input, details, place)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  const { action } = loaded
  const branch = place.workspace ? branchName(place.workspace.branch ?? '') || place.workspace.name : branchFor(deps.branchTemplate(), details.item)
  const cli = cliOf(deps, action)
  return {
    key: loaded.key,
    title: action.title,
    hash: loaded.hash,
    trusted: trusted(deps, place, loaded),
    agent: cli,
    agentName: action.agent.name,
    context: contextFileNames(action.context).map(name => `${contextDirOf(action.id, input.id)}/${name}`),
    prompt: promptOf(action, cli, variablesOf(input, details, action, branch)),
    warning: await agentWarning(deps, place, action, cli)
  }
}

async function runAction(deps: ActionDeps, input: RunInput): Promise<ItemActionResult> {
  const { org, id } = input
  const ref = { org, itemId: id }
  const summary = await deps.details(org, id, false)
  const place = await placeOf(deps, input, summary)
  const loaded = await findAction(deps, input, summary, place)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  if (loaded.hash !== input.hash) return refuse(ACTION_CHANGED, 'warning')
  const { action } = loaded
  if (!trusted(deps, place, loaded)) {
    if (input.trust !== true) return refuse(ACTION_UNTRUSTED, 'warning')
    await deps.trust.trust(trustScope(loaded.source, place.projectId), loaded.file, loaded.hash)
  }
  const cli = cliOf(deps, action)
  if (!validAgent(cli)) return refuse(BAD_AGENT, 'danger')
  const details = action.context.includes('comments') ? await deps.details(org, id, true) : summary
  const parentId = details.item.parentId
  const parent = action.context.includes('parent') && parentId ? await deps.details(org, parentId, false).catch(() => null) : null

  let workspace = place.workspace
  let created = false
  if (!workspace) {
    if (action.workspace === 'current') return refuse(NO_ITEM_WORKSPACE, 'warning')
    if (!place.repo) return refuse(ACTION_NEEDS_REPO, 'warning')
    if (!place.projectId) return refuse(NO_PROJECT, 'danger')
    const branch = branchFor(deps.branchTemplate(), details.item)
    if (tooLong(deps, promptOf(action, cli, variablesOf(input, details, action, branch)))) return refuse(ACTION_PROMPT_TOO_LONG, 'danger')
    const made = await createItemWorkspace(deps, { projectId: place.projectId, branch, ref })
    if ('status' in made) return made
    workspace = (await listWorkspaces(deps.call)).find(entry => entry.id === made.workspaceId) ?? null
    if (!workspace) return { ...refuse(ACTION_NOT_LISTED, 'warning'), workspace: { id: made.workspaceId, name: branch } }
    created = true
  }

  const shown = refOf(workspace)
  // Once the workspace exists the panel must hear of it, even when the run stops short.
  const stopped = (refused: StartRefused): ItemActionResult => (created ? { ...refused, workspace: shown } : refused)
  const branch = branchName(workspace.branch ?? '') || workspace.name
  const prompt = promptOf(action, cli, variablesOf(input, details, action, branch))
  if (tooLong(deps, prompt)) return stopped(refuse(ACTION_PROMPT_TOO_LONG, 'danger'))
  try {
    await writeContext(deps.fs, workspace.path, contextDirOf(action.id, id), contextFiles(action.context, { details, parent }))
  } catch (error) {
    return stopped(refuse(contextNotWritten(error instanceof Error ? error.message : String(error)), 'danger'))
  }
  if (cli === 'copilot' && action.agent.name) deps.agentNames.expect(workspace.id, cli, action.agent.name)
  let launched: Awaited<ReturnType<typeof launchItemAgent>>
  try {
    launched = await launchItemAgent(deps, { workspaceId: workspace.id, agent: cli, prompt, ref })
  } catch (error) {
    deps.agentNames.forget(workspace.id)
    throw error
  }
  if ('status' in launched) {
    deps.agentNames.forget(workspace.id)
    return stopped(launched)
  }
  return created ? { status: 'created', branch, agent: cli, workspace: refOf(workspace) } : { status: 'sent', agent: cli, workspace: refOf(workspace) }
}

async function placeOf(deps: ActionDeps, { org, id, repo }: ItemActionInput, details: WorkItemDetails): Promise<Place> {
  const listed = await listWorkspaces(deps.call)
  const workspace = await workspaceOfItem(deps, listed, { org, id }, async () => details.item)
  let picked: LocalRepo | null = null
  let projectId = workspace?.projectId ?? null
  if (!workspace && repo !== undefined) {
    picked = (await localRepos(deps, listed)).find(each => each.key === repo) ?? null
    projectId = picked && projectIdOf(picked, (await focusedWorkspace(deps.call, listed))?.id ?? null)
  }
  return { workspace, repo: picked, projectId, projectPath: projectId ? await projectPathOf(deps, projectId) : null }
}

async function projectPathOf(deps: ActionDeps, projectId: string): Promise<string | null> {
  const { projects }: { projects: { id: string; hostId: string | null; path: string }[] } = await deps.call('project.list')
  const project = projects.find(each => each.id === projectId)
  return project && isLocalWorkspace({ hostId: project.hostId } as WorkspaceEntry) ? project.path : null
}

async function findAction(deps: ActionDeps, input: ItemActionInput & { key: string }, details: WorkItemDetails, place: Place): Promise<LoadedAction | null> {
  const catalog = await readCatalog(deps.fs, { projectPath: place.projectPath, home: deps.home })
  const loaded = catalog.actions.find(each => each.key === input.key)
  if (!loaded) return null
  return applies(loaded.action.when, details, await meIfAsked(deps, input.org, [loaded])) ? loaded : null
}

async function buttonOf(deps: ActionDeps, place: Place, loaded: LoadedAction): Promise<ActionButton> {
  const isTrusted = trusted(deps, place, loaded)
  return {
    key: loaded.key,
    title: loaded.action.title,
    source: loaded.source,
    workspace: loaded.action.workspace,
    hash: loaded.hash,
    trusted: isTrusted,
    confirm: !isTrusted || loaded.action.confirm === true,
    warning: await agentWarning(deps, place, loaded.action, cliOf(deps, loaded.action))
  }
}

function trusted(deps: ActionDeps, place: Place, loaded: LoadedAction): boolean {
  return deps.trust.trusted(trustScope(loaded.source, place.projectId), loaded.file, loaded.hash)
}

export function applies(when: WorkItemWhen, { item, assignee }: WorkItemDetails, me: string | null): boolean {
  const named = (names: string[] | null, value: string) => names === null || names.some(name => name.toLowerCase() === value.toLowerCase())
  if (!named(when.type, item.type) || !named(when.state, item.state)) return false
  if (when.assignedToMe === null) return true
  const mine = me !== null && assignee !== null && assignee.uniqueName.toLowerCase() === me.toLowerCase()
  return mine === when.assignedToMe
}

async function meIfAsked(deps: ActionDeps, org: string, actions: LoadedAction[]): Promise<string | null> {
  return actions.some(loaded => loaded.action.when.assignedToMe !== null) ? deps.me(org).catch(() => null) : null
}

function cliOf(deps: ActionDeps, action: ActionDef): string {
  return action.agent.cli ?? deps.defaultAgent()
}

function variablesOf({ org, id }: ItemActionInput, { item }: WorkItemDetails, action: ActionDef, branch: string): Variables {
  const contextDir = contextDirOf(action.id, id)
  return {
    contextDir,
    outputFile: `${contextDir}/${OUTPUT_FILE}`,
    branch,
    org,
    project: projectOf(item.url) ?? '',
    'item.id': String(item.id),
    'item.type': item.type,
    'item.title': item.title,
    'item.url': item.url
  }
}

function promptOf(action: ActionDef, cli: string, values: Variables): string {
  const body = render(action.body, values)
  return cli === 'claude' && action.agent.name ? `${claudeAgentLine(action.agent.name)}\n\n${body}` : body
}

function tooLong(deps: ActionDeps, prompt: string): boolean {
  return Buffer.byteLength(prompt) > (deps.platform === 'win32' ? MAX_WINDOWS_PROMPT_BYTES : MAX_PROMPT_BYTES)
}

async function agentWarning(deps: ActionDeps, place: Place, action: ActionDef, cli: string): Promise<string | null> {
  const name = action.agent.name
  if (name === null || (cli !== 'copilot' && cli !== 'claude')) return null
  const roots = [place.workspace?.path ?? place.projectPath, deps.home].filter((root): root is string => root !== null)
  const candidates = roots.flatMap(root => agentFiles(root, root === deps.home, cli as AgentCli, name))
  for (const file of candidates) if ((await deps.fs.stat(file).catch(() => null))?.isFile()) return null
  return agentNotFound(name, cli)
}

function agentFiles(root: string, home: boolean, cli: AgentCli, name: string): string[] {
  if (cli === 'claude') return [path.join(root, '.claude', 'agents', `${name}.md`)]
  const folder = home ? path.join(root, '.copilot', 'agents') : path.join(root, '.github', 'agents')
  return [path.join(folder, `${name}.agent.md`), path.join(folder, `${name}.md`)]
}
