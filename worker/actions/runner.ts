import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionResult, type ActionRunInput, type ActionTarget } from '../../src/shared/actions'
import type { StartRefused } from '../../src/shared/work'
import { ACTION_CHANGED, ACTION_GONE, ACTION_NOT_LISTED, ACTION_PROMPT_TOO_LONG, ACTION_RUNNING, ACTION_UNTRUSTED, agentNotFound, BAD_AGENT, contextNotWritten } from '../messages'
import type { DraftFs } from '../wiki/draft-files'
import { MAX_PROMPT_BYTES, MAX_WINDOWS_PROMPT_BYTES, validAgent } from '../workspace/command'
import { listWorkspaces, type WorkspaceEntry } from '../workspace/focused'
import { refuse } from '../workspace/launch'
import { reposSection, withRepos } from '../workspace/siblings'
import { exclusively, refOf, type Starting } from '../workspace/start'
import { siblingDirs } from '../workspace/start-siblings'
import { claudeAgentLine, type AgentNames } from './agent-name'
import { readCatalog, trustScope, type ActionFs, type ActionTrust, type LoadedAction } from './catalog'
import { contextDirOf, contextFileNames, writeContext } from './context'
import { render, type ActionDef, type AgentCli, type Variables } from './definition'
import { clearOutput, type HandbackFs, type Handbacks } from './handback'
import { multiRepoContract, outputContract } from './output'
import { placeText, subjectOf, workspaceBranch, type Subject, type SubjectDeps } from './subjects'

export { applies } from './subjects'

export interface ActionDeps extends SubjectDeps {
  fs: ActionFs & DraftFs & HandbackFs
  handbacks: Handbacks
  now: () => number
  home: string
  platform: string
  trust: ActionTrust
  agentNames: AgentNames
  defaultAgent: () => string
}

export function registerActionHandlers(orca: OrcaWorkerApi, deps: ActionDeps, starting: Starting): void {
  const running = new Set<string>()
  orca.panels.handle('actions.list', ({ target }) => listActions(deps, target))
  orca.panels.handle('actions.preview', ({ target, key }) => previewAction(deps, target, key))
  orca.panels.handle('actions.run', input => {
    const { target } = input
    if (target.kind === 'workItem') return exclusively(deps, starting, target, 'agent', () => runAction(deps, input))
    return alone(running, targetKey(target), () => runAction(deps, input))
  })
}

async function alone<T>(running: Set<string>, key: string, run: () => Promise<T>): Promise<T | StartRefused> {
  if (running.has(key)) return refuse(ACTION_RUNNING, 'warning')
  running.add(key)
  try {
    return await run()
  } finally {
    running.delete(key)
  }
}

async function listActions(deps: ActionDeps, target: ActionTarget): Promise<ActionList> {
  const subject = await subjectOf(deps, target)
  const catalog = await readCatalog(deps.fs, { projectPath: subject.projectPath, home: deps.home })
  const shown: LoadedAction[] = []
  for (const loaded of catalog.actions) if (await subject.applies(loaded.action)) shown.push(loaded)
  return { actions: await Promise.all(shown.map(loaded => buttonOf(deps, subject, loaded))), problems: catalog.problems }
}

async function previewAction(deps: ActionDeps, target: ActionTarget, key: string): Promise<ActionPreview | StartRefused> {
  const subject = await subjectOf(deps, target)
  const loaded = await findAction(deps, subject, key)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  const { action } = loaded
  const where = await subject.where(action)
  if ('status' in where) return where
  const others = await subject.others(action)
  if (!Array.isArray(others)) return others
  const cli = cliOf(deps, action)
  const dir = contextDirOf(action.id, subject.objectId)
  return {
    key: loaded.key,
    title: action.title,
    hash: loaded.hash,
    trusted: trusted(deps, subject, loaded),
    agent: cli,
    agentName: action.agent.name,
    place: placeText(where),
    context: contextFileNames(action.context).map(name => `${dir}/${name}`),
    ...(others.length > 0 ? { also: others } : {}),
    prompt: promptOf(action, cli, subject.variables(action, 'workspace' in where ? workspaceBranch(where.workspace) : where.create.name)),
    warning: await agentWarning(deps, subject, action, cli)
  }
}

async function runAction(deps: ActionDeps, { target, key, hash, trust }: ActionRunInput): Promise<ActionResult> {
  const subject = await subjectOf(deps, target)
  const loaded = await findAction(deps, subject, key)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  if (loaded.hash !== hash) return refuse(ACTION_CHANGED, 'warning')
  const { action } = loaded
  if (!trusted(deps, subject, loaded)) {
    if (trust !== true) return refuse(ACTION_UNTRUSTED, 'warning')
    await deps.trust.trust(trustScope(loaded.source, subject.projectId), loaded.file, loaded.hash)
  }
  const cli = cliOf(deps, action)
  if (!validAgent(cli)) return refuse(BAD_AGENT, 'danger')
  const where = await subject.where(action)
  if ('status' in where) return where
  const others = await subject.others(action)
  if (!Array.isArray(others)) return others

  let workspace: WorkspaceEntry
  let created = false
  if ('create' in where) {
    const { name } = where.create
    if (tooLong(deps, promptOf(action, cli, subject.variables(action, name)))) return refuse(ACTION_PROMPT_TOO_LONG, 'danger')
    const made = await subject.create(where.create)
    if ('status' in made) return made
    const listed = (await listWorkspaces(deps.call)).find(entry => entry.id === made.workspaceId)
    if (!listed) return { ...refuse(ACTION_NOT_LISTED, 'warning'), workspace: { id: made.workspaceId, name } }
    workspace = listed
    created = true
  } else {
    workspace = where.workspace
  }

  // Once the workspace exists the panel must hear of it, even when the run stops short.
  const stopped = (refused: StartRefused): ActionResult => (created ? { ...refused, workspace: refOf(workspace) } : refused)
  const branch = workspaceBranch(workspace)
  const repos = await subject.repos(action, workspace, created)
  if ('status' in repos) return stopped(repos)
  const multiPr = action.output === 'pullRequestDraft' && repos.siblings.length > 0
  const prompt = withRepos(promptOf(action, cli, subject.variables(action, branch)), [reposSection(repos.here, repos.siblings), multiPr ? multiRepoContract() : ''].filter(Boolean).join('\n\n'))
  if (tooLong(deps, prompt)) return stopped(refuse(ACTION_PROMPT_TOO_LONG, 'danger'))
  const contextDir = contextDirOf(action.id, subject.objectId)
  try {
    await writeContext(deps.fs, workspace.path, contextDir, await subject.context(action))
    if (action.output) await clearOutput(deps.fs, workspace.path, contextDir)
  } catch (error) {
    return stopped(refuse(contextNotWritten(error instanceof Error ? error.message : String(error)), 'danger'))
  }
  const name = cli === 'copilot' ? action.agent.name : null
  const dirs = siblingDirs(repos.siblings)
  if (name || dirs.length > 0) deps.agentNames.expect(workspace.id, cli, { name, dirs })
  let launched: Awaited<ReturnType<Subject['launch']>>
  try {
    launched = await subject.launch({ workspaceId: workspace.id, agent: cli, prompt })
  } catch (error) {
    deps.agentNames.forget(workspace.id)
    throw error
  }
  if ('status' in launched) {
    deps.agentNames.forget(workspace.id)
    return stopped(launched)
  }
  if (action.output) {
    await deps.handbacks.record({
      target,
      actionTitle: action.title,
      output: action.output,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path,
      contextDir,
      startedAt: deps.now()
    })
  }
  return created ? { status: 'created', branch, agent: cli, workspace: refOf(workspace) } : { status: 'sent', agent: cli, workspace: refOf(workspace) }
}

async function findAction(deps: ActionDeps, subject: Subject, key: string): Promise<LoadedAction | null> {
  const catalog = await readCatalog(deps.fs, { projectPath: subject.projectPath, home: deps.home })
  const loaded = catalog.actions.find(each => each.key === key)
  return loaded && (await subject.applies(loaded.action)) ? loaded : null
}

async function buttonOf(deps: ActionDeps, subject: Subject, loaded: LoadedAction): Promise<ActionButton> {
  const isTrusted = trusted(deps, subject, loaded)
  const where = await subject.where(loaded.action)
  return {
    key: loaded.key,
    title: loaded.action.title,
    source: loaded.source,
    workspace: loaded.action.workspace,
    hash: loaded.hash,
    trusted: isTrusted,
    confirm: !isTrusted || loaded.action.confirm === true,
    warning: await agentWarning(deps, subject, loaded.action, cliOf(deps, loaded.action)),
    blocked: 'status' in where ? where.message : null,
    ...(subject.covered ? { tests: subject.covered(loaded.action) } : {})
  }
}

function trusted(deps: ActionDeps, subject: Subject, loaded: LoadedAction): boolean {
  return deps.trust.trusted(trustScope(loaded.source, subject.projectId), loaded.file, loaded.hash)
}

function cliOf(deps: ActionDeps, action: ActionDef): string {
  return action.agent.cli ?? deps.defaultAgent()
}

function promptOf(action: ActionDef, cli: string, values: Variables): string {
  const asked = render(action.body, values)
  const body = action.output ? `${asked}\n\n${render(outputContract(action.output), values)}` : asked
  return cli === 'claude' && action.agent.name ? `${claudeAgentLine(action.agent.name)}\n\n${body}` : body
}

function tooLong(deps: ActionDeps, prompt: string): boolean {
  return Buffer.byteLength(prompt) > (deps.platform === 'win32' ? MAX_WINDOWS_PROMPT_BYTES : MAX_PROMPT_BYTES)
}

async function agentWarning(deps: ActionDeps, subject: Subject, action: ActionDef, cli: string): Promise<string | null> {
  const name = action.agent.name
  if (name === null || (cli !== 'copilot' && cli !== 'claude')) return null
  const roots = [subject.workspace?.path ?? subject.projectPath, deps.home].filter((root): root is string => root !== null)
  const candidates = roots.flatMap(root => agentFiles(root, root === deps.home, cli as AgentCli, name))
  for (const file of candidates) if ((await deps.fs.stat(file).catch(() => null))?.isFile()) return null
  return agentNotFound(name, cli)
}

function agentFiles(root: string, home: boolean, cli: AgentCli, name: string): string[] {
  if (cli === 'claude') return [path.join(root, '.claude', 'agents', `${name}.md`)]
  const folder = home ? path.join(root, '.copilot', 'agents') : path.join(root, '.github', 'agents')
  return [path.join(folder, `${name}.agent.md`), path.join(folder, `${name}.md`)]
}
