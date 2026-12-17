import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { targetKey, type ActionButton, type ActionCustom, type ActionCustomize, type ActionList, type ActionPreview, type ActionResult, type ActionRunInput, type ActionTarget, type ActionWorkspace, type ModelOption } from '../../src/shared/actions'
import type { StartRefused } from '../../src/shared/work'
import { ACTION_BRANCH_FIXED, ACTION_CHANGED, ACTION_GONE, ACTION_MODEL_IGNORED, ACTION_NOT_LISTED, ACTION_PROMPT_TOO_LONG, ACTION_RUNNING, ACTION_UNTRUSTED, actionInputMissing, agentNotFound, BAD_AGENT, contextNotWritten } from '../messages'
import type { DraftFs } from '../wiki/draft-files'
import { MAX_PROMPT_BYTES, MAX_WINDOWS_PROMPT_BYTES, validAgent } from '../workspace/command'
import { shownPath } from '../workspace/clone'
import { isLocalWorkspace, listWorkspaces, type WorkspaceEntry } from '../workspace/focused'
import { refuse } from '../workspace/launch'
import { reposSection, withRepos } from '../workspace/siblings'
import { exclusively, refOf, type Starting } from '../workspace/start'
import { siblingDirs } from '../workspace/start-siblings'
import { claudeAgentLine, copilotChatAgentLine, MODEL_CLIS, type AgentNames } from './agent-name'
import type { ChatLaunch } from './chat-launch'
import { readCatalog, trustScope, type ActionFs, type ActionTrust, type LoadedAction } from './catalog'
import { contextDirOf, contextFileNames, writeContext } from './context'
import { agentsFound, choicesToKeep, effectiveOf, fileValues, inputVariables, missingInputs, rememberedOf, type ActionChoiceStore, type Effective } from './customize'
import { render, workspacesOf, type ActionDef, type AgentCli, type Variables } from './definition'
import { ensureWorktree } from './folder-worktree'
import type { ModelCatalog } from './model-catalog'
import { clearOutput, type HandbackFs, type Handbacks } from './handback'
import { multiRepoContract, outputContract } from './output'
import { placeText, subjectOf, workspaceBranch, type Subject, type SubjectDeps, type Where } from './subjects'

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
  choices: ActionChoiceStore
  /** Models offered in Customize besides the recently used ones. */
  modelSuggestions: () => string[]
  /** Orca's models per CLI; null when the orca CLI wasn't found. */
  models: ModelCatalog | null
  /** Opens the agent as an Orca chat; null when the orca CLI wasn't found, so agents open in terminals. */
  chat: ChatLaunch | null
}

const KNOWN_CLIS = ['copilot', 'claude']

export function registerActionHandlers(orca: OrcaWorkerApi, deps: ActionDeps, starting: Starting): void {
  const running = new Set<string>()
  orca.panels.handle('actions.list', ({ target, fresh }) => {
    if (fresh) deps.models?.forget()
    return listActions(deps, target)
  })
  orca.panels.handle('actions.preview', ({ target, key, custom }) => previewAction(deps, target, key, custom))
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

async function previewAction(deps: ActionDeps, target: ActionTarget, key: string, custom: ActionCustom | undefined): Promise<ActionPreview | StartRefused> {
  const subject = await subjectOf(deps, target)
  const loaded = await findAction(deps, subject, key)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  const { action } = loaded
  const chosen = effectiveOf(action, deps.defaultAgent(), storedOf(deps, subject, loaded), custom)
  if ('problem' in chosen) return refuse(chosen.problem, 'warning')
  const catalog = await catalogOf(deps, chosen.cli)
  const effective = withKnownEffort(chosen, catalog)
  const where = await subject.where(withWorkspace(action, effective.workspace))
  if ('status' in where) return where
  if (effective.branch !== null && !renamable(where)) return refuse(ACTION_BRANCH_FIXED, 'warning')
  const others = await subject.others(action)
  if (!Array.isArray(others)) return others
  const dir = contextDirOf(action.id, subject.objectId)
  const branch = branchOf(where, effective)
  return {
    key: loaded.key,
    title: action.title,
    hash: loaded.hash,
    trusted: trusted(deps, subject, loaded),
    agent: effective.cli,
    agentName: effective.agentName,
    place: placeText(named(where, branch)),
    context: contextFileNames(action.context).map(name => `${dir}/${name}`),
    ...(others.length > 0 ? { also: others } : {}),
    prompt: effective.prompt ?? promptOf(deps, action, effective, subject.variables(action, branch)),
    warning: await agentWarning(deps, subject, effective),
    customize: await customizeOf(deps, subject, action, effective, where, catalog)
  }
}

async function catalogOf(deps: ActionDeps, cli: string): Promise<ModelOption[]> {
  return MODEL_CLIS.has(cli) ? ((await deps.models?.of(cli)) ?? []) : []
}

/** Drops an effort the catalog says the model doesn't take, such as one remembered for another model. */
function withKnownEffort(effective: Effective, catalog: ModelOption[]): Effective {
  const levels = catalog.find(model => model.id === effective.model)?.efforts ?? []
  return effective.effort !== null && levels.length > 0 && !levels.some(level => level.value === effective.effort) ? { ...effective, effort: null } : effective
}

async function customizeOf(
  deps: ActionDeps,
  subject: Subject,
  action: ActionDef,
  effective: Effective,
  where: Exclude<Where, StartRefused>,
  catalog: ModelOption[]
): Promise<ActionCustomize> {
  const defaultAgent = deps.defaultAgent()
  const file = fileValues(action, defaultAgent)
  const others = [effective.model, file.model, ...deps.choices.models(), ...deps.modelSuggestions()].filter((model): model is string => model !== null && model !== '')
  const plain = (id: string): ModelOption => ({ id, label: id, description: '', efforts: [], defaultEffort: null })
  const models = [...catalog, ...[...new Set(others)].filter(id => !catalog.some(model => model.id === id)).map(plain)]
  return {
    cli: effective.cli,
    model: effective.model,
    effort: effective.effort,
    agentName: effective.agentName,
    inputs: effective.inputs,
    workspace: effective.workspace,
    branch: renamable(where) ? branchOf(where, effective) : null,
    file,
    inputDefs: action.inputs.map(input => ({ ...input })),
    missing: missingInputs(action, effective.inputs),
    clis: [...new Set([effective.cli, file.cli, defaultAgent, ...KNOWN_CLIS])],
    models: MODEL_CLIS.has(effective.cli) ? models : [],
    workspaces: [...workspacesOf(action.on)] as ActionWorkspace[],
    agents: await agentsFound(deps.fs, { project: subject.workspace?.path ?? subject.projectPath, home: deps.home })
  }
}

function withWorkspace(action: ActionDef, workspace: ActionWorkspace): ActionDef {
  return workspace === action.workspace ? action : ({ ...action, workspace } as ActionDef)
}

function renamable(where: Exclude<Where, StartRefused>): boolean {
  if ('create' in where) return where.create.fresh === true
  return 'folder' in where && where.folder.fresh === true
}

function branchOf(where: Exclude<Where, StartRefused>, effective: Effective): string {
  if ('workspace' in where) return workspaceBranch(where.workspace)
  const planned = 'create' in where ? where.create.name : where.folder.name
  return renamable(where) && effective.branch !== null ? effective.branch : planned
}

function named(where: Exclude<Where, StartRefused>, name: string): Exclude<Where, StartRefused> {
  if ('create' in where) return { create: { ...where.create, name } }
  if ('folder' in where) return { folder: { ...where.folder, name } }
  return where
}

function storedOf(deps: ActionDeps, subject: Subject, loaded: LoadedAction) {
  return deps.choices.get(trustScope(loaded.source, subject.projectId), loaded.file)
}

async function runAction(deps: ActionDeps, { target, key, hash, trust, custom }: ActionRunInput): Promise<ActionResult> {
  const subject = await subjectOf(deps, target)
  const loaded = await findAction(deps, subject, key)
  if (!loaded) return refuse(ACTION_GONE, 'warning')
  if (loaded.hash !== hash) return refuse(ACTION_CHANGED, 'warning')
  const { action } = loaded
  if (!trusted(deps, subject, loaded)) {
    if (trust !== true) return refuse(ACTION_UNTRUSTED, 'warning')
    await deps.trust.trust(trustScope(loaded.source, subject.projectId), loaded.file, loaded.hash)
  }
  const chosen = effectiveOf(action, deps.defaultAgent(), storedOf(deps, subject, loaded), custom)
  if ('problem' in chosen) return refuse(chosen.problem, 'warning')
  const effective = withKnownEffort(chosen, await catalogOf(deps, chosen.cli))
  const { cli } = effective
  if (!validAgent(cli)) return refuse(BAD_AGENT, 'danger')
  const missing = missingInputs(action, effective.inputs)
  if (missing.length > 0) return refuse(actionInputMissing(missing.map(name => action.inputs.find(input => input.name === name)?.title ?? name)), 'warning')
  const where = await subject.where(withWorkspace(action, effective.workspace))
  if ('status' in where) return where
  if (effective.branch !== null && !renamable(where)) return refuse(ACTION_BRANCH_FIXED, 'warning')
  const others = await subject.others(action)
  if (!Array.isArray(others)) return others
  const promptFor = (branch: string) => effective.prompt ?? promptOf(deps, action, effective, subject.variables(action, branch))

  let workspace: WorkspaceEntry
  let created = false
  let worktree: { repo: string; branch: string; path: string; movedFrom?: string } | null = null
  if ('folder' in where) {
    const name = branchOf(where, effective)
    if (tooLong(deps, promptFor(name))) return refuse(ACTION_PROMPT_TOO_LONG, 'danger')
    const { host, clone, parent, repo, baseBranch } = where.folder
    const release = deps.creating.hold(name)
    let made: Awaited<ReturnType<typeof ensureWorktree>>
    try {
      const keep = (await listWorkspaces(deps.call)).filter(isLocalWorkspace).map(entry => entry.path)
      made = await ensureWorktree({ git: deps.git, fs: deps.fs, log: deps.log }, { clone, parent, repo, name, baseBranch, keep })
    } finally {
      release()
    }
    if ('status' in made) return made
    worktree = { repo, branch: name, path: made.path, ...(made.movedFrom ? { movedFrom: made.movedFrom } : {}) }
    workspace = host
  } else if ('create' in where) {
    const name = branchOf(where, effective)
    if (tooLong(deps, promptFor(name))) return refuse(ACTION_PROMPT_TOO_LONG, 'danger')
    const made = await subject.create({ ...where.create, name })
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
  const branch = worktree?.branch ?? workspaceBranch(workspace)
  const repos = await subject.repos(action, workspace, created)
  if ('status' in repos) return stopped(repos)
  const multiPr = action.output === 'pullRequestDraft' && repos.siblings.length > 0
  const sections = [worktree ? worktreeSection(worktree) : '', reposSection(repos.here, repos.siblings), multiPr ? multiRepoContract() : '']
  const prompt = withRepos(promptFor(branch), sections.filter(Boolean).join('\n\n'))
  if (tooLong(deps, prompt)) return stopped(refuse(ACTION_PROMPT_TOO_LONG, 'danger'))
  const contextDir = contextDirOf(action.id, subject.objectId)
  try {
    await writeContext(deps.fs, workspace.path, contextDir, await subject.context(action))
    if (action.output) await clearOutput(deps.fs, workspace.path, contextDir)
  } catch (error) {
    return stopped(refuse(contextNotWritten(error instanceof Error ? error.message : String(error)), 'danger'))
  }
  const name = cli === 'copilot' ? effective.agentName : null
  const model = MODEL_CLIS.has(cli) ? effective.model : null
  const effort = model !== null ? effective.effort : null
  const chat = deps.chat && isLocalWorkspace(workspace) ? await deps.chat({ path: workspace.path, agent: cli, prompt, model, effort }) : null
  if (chat && 'failed' in chat) deps.log(`Couldn't open ${cli} as a chat, so it opens in a terminal: ${chat.failed}`)
  const inChat = chat !== null && 'opened' in chat && chat.opened === 'chat'
  if (chat === null || 'failed' in chat) {
    const dirs = [...(worktree ? [worktree.path] : []), ...siblingDirs(repos.siblings)]
    if (name || model || dirs.length > 0) deps.agentNames.expect(workspace.id, cli, { name, dirs, model, effort })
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
  }
  if (custom) await deps.choices.remember(trustScope(loaded.source, subject.projectId), loaded.file, choicesToKeep(action, deps.defaultAgent(), effective), effective.model)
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
  const asChat = inChat ? { chat: true as const } : {}
  if (created) return { status: 'created', branch, agent: cli, workspace: refOf(workspace), ...asChat }
  const inWorktree = worktree
    ? { worktree: { branch: worktree.branch, folder: shownPath(worktree.path, deps.home), ...(worktree.movedFrom ? { movedFrom: shownPath(worktree.movedFrom, deps.home) } : {}) } }
    : {}
  return { status: 'sent', agent: cli, workspace: refOf(workspace), ...inWorktree, ...asChat }
}

function worktreeSection({ repo, branch, path: folder }: { repo: string; branch: string; path: string }): string {
  const shown = (text: string) => text.replace(/[\u0000-\u001f\u007f`]/g, "'")
  return [
    '## Where to work',
    `The code is in a git worktree of ${shown(repo)} at \`${shown(folder)}\`, on branch \`${shown(branch)}\`. It is not this folder.`,
    'Read, change, build, commit and push there. Keep the context files of this action where they are.'
  ].join('\n\n')
}

async function findAction(deps: ActionDeps, subject: Subject, key: string): Promise<LoadedAction | null> {
  const catalog = await readCatalog(deps.fs, { projectPath: subject.projectPath, home: deps.home })
  const loaded = catalog.actions.find(each => each.key === key)
  return loaded && (await subject.applies(loaded.action)) ? loaded : null
}

async function buttonOf(deps: ActionDeps, subject: Subject, loaded: LoadedAction): Promise<ActionButton> {
  const isTrusted = trusted(deps, subject, loaded)
  const { action } = loaded
  const stored = storedOf(deps, subject, loaded)
  const effective = effectiveOf(action, deps.defaultAgent(), stored, undefined) as Effective
  const where = await subject.where(withWorkspace(action, effective.workspace))
  const choices = rememberedOf(action, deps.defaultAgent(), stored)
  return {
    key: loaded.key,
    title: action.title,
    source: loaded.source,
    workspace: effective.workspace,
    hash: loaded.hash,
    trusted: isTrusted,
    confirm: !isTrusted || action.confirm === true,
    warning: await agentWarning(deps, subject, effective),
    blocked: 'status' in where ? where.message : null,
    ...(subject.covered ? { tests: subject.covered(action) } : {}),
    ...(Object.keys(choices).length > 0 ? { choices } : {}),
    ...(missingInputs(action, effective.inputs).length > 0 ? { needsInput: true } : {})
  }
}

function trusted(deps: ActionDeps, subject: Subject, loaded: LoadedAction): boolean {
  return deps.trust.trusted(trustScope(loaded.source, subject.projectId), loaded.file, loaded.hash)
}

function promptOf(deps: ActionDeps, action: ActionDef, effective: Effective, values: Variables): string {
  const all = { ...values, ...inputVariables(effective.inputs) }
  const asked = [render(action.body, all), effective.extra].filter(Boolean).join('\n\n')
  const body = action.output ? `${asked}\n\n${render(outputContract(action.output), all)}` : asked
  const { cli, agentName } = effective
  if (!agentName) return body
  if (cli === 'claude') return `${claudeAgentLine(agentName)}\n\n${body}`
  // A chat can't be started with a custom agent, so the prompt asks for it.
  if (cli === 'copilot' && deps.chat) return `${copilotChatAgentLine(agentName)}\n\n${body}`
  return body
}

function tooLong(deps: ActionDeps, prompt: string): boolean {
  return Buffer.byteLength(prompt) > (deps.platform === 'win32' ? MAX_WINDOWS_PROMPT_BYTES : MAX_PROMPT_BYTES)
}

async function agentWarning(deps: ActionDeps, subject: Subject, { cli, agentName: name, model }: Effective): Promise<string | null> {
  if (model !== null && !MODEL_CLIS.has(cli)) return ACTION_MODEL_IGNORED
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
