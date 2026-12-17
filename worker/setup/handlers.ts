import type { ChatLaunch } from '../actions/chat-launch'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ActionSource } from '../../src/shared/actions'
import type { ActionResult } from '../../src/shared/actions'
import type { HandbackResult } from '../../src/shared/handback'
import { messageOf } from '../../src/shared/messages'
import type { ActionFileRow, ActionFileText, ActionFilesDraft, ProjectTarget, SetupOverview, SetupRunInput, WriteActionFileInput } from '../../src/shared/setup'
import type { StartRefused } from '../../src/shared/work'
import type { AdoHttp } from '../ado/http'
import { claudeAgentLine, copilotChatAgentLine, type AgentNames } from '../actions/agent-name'
import {
  hashOf,
  MAX_ACTION_BYTES,
  PROJECT_ACTIONS_FOLDER,
  readCatalog,
  SETUP_INSTRUCTIONS_FILE,
  trustScope,
  USER_ACTIONS_FOLDER,
  type ActionCatalog,
  type ActionTrust,
  type LoadedAction
} from '../actions/catalog'
import { actionIdOf, readAction, render, type AgentCli } from '../actions/definition'
import { clearOutput, type HandbackFs, type Handbacks } from '../actions/handback'
import { finish, readyDraft, refused } from '../actions/handback-handlers'
import { OUTPUT_FILE, outputContract, PUBLISHED_FILE } from '../actions/output'
import {
  ACTION_CHANGED,
  ACTION_FILE_NOT_FOUND,
  ACTION_FILE_OUTSIDE,
  ACTION_PROMPT_TOO_LONG,
  actionFileProblem,
  actionFileWritten,
  adoNotRead,
  BAD_AGENT,
  contextNotWritten,
  HANDBACK_BUSY,
  HANDBACK_CHANGED,
  SETUP_NO_CHANGES,
  SETUP_NO_CHECKOUT,
  SETUP_NO_PROJECT,
  SETUP_NOT_LOCAL,
  SETUP_RUNNING
} from '../messages'
import { sameFile } from '../wiki/draft-files'
import { MAX_PROMPT_BYTES, MAX_WINDOWS_PROMPT_BYTES, validAgent } from '../workspace/command'
import { isLocalWorkspace, listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import { refuse, refusedBy } from '../workspace/launch'
import type { RemoteSets } from '../workspace/remotes'
import { refOf } from '../workspace/start'
import { readAdoFacts, type AdoFacts } from './ado-facts'
import type { Baselines } from './baseline'
import { changesOf, type TrustState } from './changes'
import { SETUP_CONTEXT_DIR, setupFiles, setupPrompt, writeSetupContext } from './context'
import { readInventory, type Inventory } from './inventory'

export const SETUP_TITLE = 'Set up actions'

export interface SetupDeps {
  call: HostCall
  fs: HandbackFs
  http: AdoHttp
  remoteSets: RemoteSets
  handbacks: Handbacks
  trust: ActionTrust
  baselines: Baselines
  agentNames: AgentNames
  defaultAgent: () => string
  setupAgent: () => string
  home: string
  platform: string
  now: () => number
  log: (message: string) => void
  /** Opens the agent as an Orca chat; null when the orca CLI wasn't found. */
  chat: ChatLaunch | null
}

interface HostProject { id: string; name: string; hostId: string | null; path: string; hidden?: boolean }

interface Project { id: string; name: string; path: string; repos: { project: string; repo: string; remote: string }[] }

/** What setup looks at for one project, read fresh each time. */
interface Survey {
  project: Project
  catalog: ActionCatalog
  inventory: Inventory
  facts: AdoFacts | null
  adoNote: string | null
}

export function registerSetupHandlers(orca: OrcaWorkerApi, deps: SetupDeps): void {
  const running = new Set<string>()
  orca.panels.handle('setup.overview', ({ org, projectId }) => overview(deps, org, projectId))
  orca.panels.handle('setup.run', async input => {
    if (running.has(input.projectId)) return refuse(SETUP_RUNNING, 'warning')
    running.add(input.projectId)
    try {
      return await runSetup(deps, input)
    } finally {
      running.delete(input.projectId)
    }
  })
  orca.panels.handle('setup.markSeen', async ({ org, projectId }) => {
    const project = await projectOf(deps, org, projectId)
    await deps.baselines.set(project.id, (await readInventory(deps.fs, { projectPath: project.path, home: deps.home })).found)
    return { ok: true as const }
  })
  orca.panels.handle('setup.fileText', ({ org, projectId, source, file }) => fileText(deps, org, projectId, source, file))
  orca.panels.handle('setup.trust', input => trustFile(deps, input))
  const writing = new Set<string>()
  orca.panels.handle('setup.writeFile', async input => {
    if (writing.has(input.id)) return refused(HANDBACK_BUSY)
    writing.add(input.id)
    try {
      return await writeFile(deps, input)
    } catch (error) {
      return refused(messageOf(error))
    } finally {
      writing.delete(input.id)
    }
  })
}

async function overview(deps: SetupDeps, org: string, projectId: string): Promise<SetupOverview> {
  const survey = await surveyOf(deps, org, projectId)
  const { project, catalog, inventory, facts, adoNote } = survey
  const trustOf = (loaded: LoadedAction) => trustStateOf(deps, project.id, loaded)
  const actions: ActionFileRow[] = [
    ...catalog.actions.map(loaded => ({
      source: loaded.source,
      file: loaded.file,
      title: loaded.action.title,
      on: loaded.action.on,
      hash: loaded.hash,
      trust: trustOf(loaded),
      problem: null
    })),
    ...catalog.problems.map(problem => ({ source: problem.source, file: problem.file, title: null, on: null, hash: null, trust: null, problem: problem.message }))
  ].sort((a, b) => a.source.localeCompare(b.source) || a.file.localeCompare(b.file))
  const baseline = deps.baselines.of(project.id)
  return {
    project: { id: project.id, name: project.name, path: project.path },
    actions,
    found: inventory.found.map(({ hash: _hash, ...found }) => found),
    instructions: inventory.instructions,
    changes: changesOf({ found: inventory.found, baseline, actions: catalog.actions, trustOf, defaultAgent: deps.defaultAgent(), facts }),
    baselineAt: baseline?.at ?? null,
    adoNote,
    blocked: (await checkoutOf(deps, project)) ? null : SETUP_NO_CHECKOUT
  }
}

async function runSetup(deps: SetupDeps, { org, projectId, changesOnly }: SetupRunInput): Promise<ActionResult> {
  let survey: Survey
  try {
    survey = await surveyOf(deps, org, projectId)
  } catch (error) {
    return refuse(messageOf(error), 'warning')
  }
  const { project, catalog, inventory, facts, adoNote } = survey
  const checkout = await checkoutOf(deps, project)
  if (!checkout) return refuse(SETUP_NO_CHECKOUT, 'warning')
  const agent = agentOf(deps)
  if (!agent) return refuse(BAD_AGENT, 'danger')
  const trustOf = (loaded: LoadedAction) => trustStateOf(deps, project.id, loaded)
  const changes = changesOf({ found: inventory.found, baseline: deps.baselines.of(project.id), actions: catalog.actions, trustOf, defaultAgent: deps.defaultAgent(), facts })
  if (changesOnly && changes.length === 0) return refuse(SETUP_NO_CHANGES, 'warning')
  const instructions = await readSmall(deps, path.join(project.path, ...PROJECT_ACTIONS_FOLDER.split('/'), SETUP_INSTRUCTIONS_FILE))
  const contextDir = SETUP_CONTEXT_DIR
  const asked = setupPrompt({ project: project.name, changesOnly, instructions: instructions !== null })
  const contract = render(outputContract('actionFiles'), { contextDir, outputFile: `${contextDir}/${OUTPUT_FILE}` })
  const body = `${asked}\n\n${contract}`
  const agentLine = !agent.name ? null : agent.cli === 'claude' ? claudeAgentLine(agent.name) : agent.cli === 'copilot' && deps.chat ? copilotChatAgentLine(agent.name) : null
  const prompt = agentLine ? `${agentLine}\n\n${body}` : body
  if (Buffer.byteLength(prompt) > (deps.platform === 'win32' ? MAX_WINDOWS_PROMPT_BYTES : MAX_PROMPT_BYTES)) return refuse(ACTION_PROMPT_TOO_LONG, 'danger')

  try {
    const texts = new Map<string, string>()
    for (const loaded of catalog.actions) {
      const text = await readSmall(deps, actionPath(deps, project, loaded.source, loaded.file))
      if (text !== null) texts.set(`${loaded.source}:${loaded.file}`, text)
    }
    const files = setupFiles({
      project: { name: project.name, repos: [...new Set(project.repos.map(each => `${each.project}/${each.repo}`))] },
      inventory,
      facts,
      adoNote,
      catalog,
      texts,
      changes: changesOnly ? changes : null,
      instructions
    })
    await writeSetupContext(deps.fs, checkout.path, files)
    await clearOutput(deps.fs, checkout.path, contextDir)
  } catch (error) {
    return refuse(contextNotWritten(messageOf(error)), 'danger')
  }

  const chat = deps.chat ? await deps.chat({ path: checkout.path, agent: agent.cli, prompt, model: null }) : null
  if (chat && 'failed' in chat) deps.log(`Couldn't open ${agent.cli} as a chat, so it opens in a terminal: ${chat.failed}`)
  if (chat === null || 'failed' in chat) {
    if (agent.cli === 'copilot' && agent.name) deps.agentNames.expect(checkout.id, 'copilot', { name: agent.name })
    let terminalId: string
    try {
      ;({ terminalId } = await deps.call('agent.launch', { workspaceId: checkout.id, agent: agent.cli, prompt }))
    } catch (error) {
      deps.agentNames.forget(checkout.id)
      return refusedBy(error)
    }
    deps.call('terminal.focus', { terminalId }).catch(() => undefined)
  }
  const target: ProjectTarget = { kind: 'project', org, projectId: project.id }
  await deps.handbacks.record({
    target,
    actionTitle: SETUP_TITLE,
    output: 'actionFiles',
    workspaceId: checkout.id,
    workspaceName: checkout.name,
    workspacePath: checkout.path,
    contextDir,
    startedAt: deps.now()
  })
  await deps.baselines.set(project.id, inventory.found)
  return { status: 'sent', agent: agent.cli, workspace: refOf(checkout), ...(chat && 'opened' in chat && chat.opened === 'chat' ? { chat: true as const } : {}) }
}

async function fileText(deps: SetupDeps, org: string, projectId: string, source: ActionSource, file: string): Promise<ActionFileText> {
  const project = await projectOf(deps, org, projectId)
  const catalog = await readCatalog(deps.fs, { projectPath: project.path, home: deps.home })
  const listed = catalog.actions.some(each => each.source === source && each.file === file) || catalog.problems.some(each => each.source === source && each.file === file)
  const text = listed ? await readSmall(deps, actionPath(deps, project, source, file)) : null
  if (text === null) throw new Error(ACTION_FILE_NOT_FOUND)
  return { source, file, text, hash: hashOf(text) }
}

async function trustFile(deps: SetupDeps, { org, projectId, source, file, hash }: { org: string; projectId: string; source: ActionSource; file: string; hash: string }): Promise<{ ok: true } | StartRefused> {
  const project = await projectOf(deps, org, projectId)
  const catalog = await readCatalog(deps.fs, { projectPath: project.path, home: deps.home })
  const loaded = catalog.actions.find(each => each.source === source && each.file === file)
  if (!loaded) return refuse(ACTION_FILE_NOT_FOUND, 'warning')
  if (loaded.hash !== hash) return refuse(ACTION_CHANGED, 'warning')
  await deps.trust.trust(trustScope(source, project.id), file, hash)
  return { ok: true }
}

async function writeFile(deps: SetupDeps, input: WriteActionFileInput): Promise<HandbackResult> {
  const ready = await readyDraft<ActionFilesDraft>(deps, input, 'actionFiles')
  if ('status' in ready) return ready
  const { record, hash, draft } = ready
  if (!draft.files[input.index]) return refused(HANDBACK_CHANGED)
  const name = input.name.trim()
  if (actionIdOf(name) === null || name === SETUP_INSTRUCTIONS_FILE) return refused(actionFileProblem('name the file with letters, digits, dots, dashes or underscores, ending in .md.'))
  const text = input.text.endsWith('\n') ? input.text : `${input.text}\n`
  if (Buffer.byteLength(text) > MAX_ACTION_BYTES) return refused(actionFileProblem(`it is larger than ${MAX_ACTION_BYTES / 1024} KB.`))
  const read = readAction(name, text)
  if ('problem' in read) return refused(actionFileProblem(read.problem))
  const project = await projectOf(deps, input.target.org, input.target.projectId)
  const [root, folder] = input.source === 'project' ? [project.path, PROJECT_ACTIONS_FOLDER] : [deps.home, USER_ACTIONS_FOLDER]
  await writeInside(deps.fs, root, folder, name, text)
  await deps.trust.trust(trustScope(input.source, project.id), name, hashOf(text))
  const posted = new Set([...ready.posted, input.index])
  await deps.handbacks.update(record.id, { posted: { hash, indices: [...posted] } })
  if (draft.files.every((_file, index) => posted.has(index))) await finish(deps, record, PUBLISHED_FILE)
  return { status: 'done', message: actionFileWritten(input.source === 'project' ? `${folder}/${name}` : `~/${folder}/${name}`) }
}

/** Writes `root/folder/name`, refusing a folder or file a symlink would take somewhere else. */
export async function writeInside(fs: HandbackFs, root: string, folder: string, name: string, text: string): Promise<void> {
  const real = await fs.realpath(root)
  const parts = [...folder.split('/'), name]
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const target = path.join(real, ...parts.slice(0, depth))
    const stat = await fs.lstat(target).catch(error => {
      if (error?.code === 'ENOENT') return null
      throw error
    })
    if (!stat) break
    const last = depth === parts.length
    if (last ? stat.isFile() : stat.isDirectory() && sameFile(await fs.realpath(target), target)) continue
    throw new Error(ACTION_FILE_OUTSIDE)
  }
  await fs.mkdir(path.join(real, ...folder.split('/')), { recursive: true })
  await fs.writeFile(path.join(real, ...parts), text)
}

async function surveyOf(deps: SetupDeps, org: string, projectId: string): Promise<Survey> {
  const project = await projectOf(deps, org, projectId)
  const [catalog, inventory] = await Promise.all([
    readCatalog(deps.fs, { projectPath: project.path, home: deps.home }),
    readInventory(deps.fs, { projectPath: project.path, home: deps.home })
  ])
  const remote = project.repos.find(each => each.remote === 'origin') ?? project.repos[0]
  let facts: AdoFacts | null = null
  let adoNote: string | null = null
  if (!remote) adoNote = adoNotRead('the project has no Azure DevOps remote in this organization.')
  else {
    try {
      facts = await readAdoFacts(deps.http, org, remote.project)
    } catch (error) {
      adoNote = adoNotRead(messageOf(error))
    }
  }
  return { project, catalog, inventory, facts, adoNote }
}

async function projectOf(deps: SetupDeps, org: string, projectId: string): Promise<Project> {
  const project = (await hostProjects(deps)).find(each => each.id === projectId)
  if (!project) throw new Error(SETUP_NO_PROJECT)
  if (!isLocal(project)) throw new Error(SETUP_NOT_LOCAL)
  return { id: project.id, name: project.name, path: project.path, repos: await reposOf(deps, project.path, org) }
}

async function hostProjects(deps: SetupDeps): Promise<HostProject[]> {
  const { projects }: { projects: HostProject[] } = await deps.call('project.list')
  return projects
}

async function reposOf(deps: SetupDeps, projectPath: string, org: string): Promise<Project['repos']> {
  try {
    return (await deps.remoteSets(projectPath)).ado.filter(remote => remote.org.toLowerCase() === org.toLowerCase())
  } catch (error) {
    deps.log(`Couldn't read the remotes of ${projectPath}: ${messageOf(error)}`)
    return []
  }
}

// The main checkout is the project's own folder, open as a local workspace.
async function checkoutOf(deps: SetupDeps, project: Project): Promise<WorkspaceEntry | null> {
  return (await listWorkspaces(deps.call)).find(entry => isLocalWorkspace(entry) && sameFile(path.resolve(entry.path), path.resolve(project.path))) ?? null
}

function isLocal(project: HostProject): boolean {
  return project.hostId === null || project.hostId === undefined || project.hostId === 'local'
}

function agentOf(deps: SetupDeps): { cli: string; name: string | null } | null {
  const setting = deps.setupAgent()
  const [cli, name] = setting === '' ? [deps.defaultAgent(), null] : setting.includes(':') ? setting.split(':', 2) : [setting, null]
  if (!validAgent(cli) || (name !== null && (name === '' || !validAgent(name)))) return null
  if (name !== null && !isNamedCli(cli)) return null
  return { cli, name }
}

function isNamedCli(cli: string): cli is AgentCli {
  return cli === 'copilot' || cli === 'claude'
}

function trustStateOf(deps: SetupDeps, projectId: string, loaded: LoadedAction): TrustState {
  const scope = trustScope(loaded.source, projectId)
  if (deps.trust.trusted(scope, loaded.file, loaded.hash)) return 'trusted'
  return deps.trust.known(scope, loaded.file) ? 'changed' : 'new'
}

function actionPath(deps: SetupDeps, project: Project, source: ActionSource, file: string): string {
  const [root, folder] = source === 'project' ? [project.path, PROJECT_ACTIONS_FOLDER] : [deps.home, USER_ACTIONS_FOLDER]
  return path.join(root, ...folder.split('/'), file)
}

async function readSmall(deps: SetupDeps, file: string): Promise<string | null> {
  const stat = await deps.fs.stat(file).catch(() => null)
  if (!stat?.isFile() || stat.size > MAX_ACTION_BYTES) return null
  return deps.fs.readFile(file, 'utf8').catch(() => null)
}
