import type { ChatLaunch } from '../actions/chat-launch'
import type { ModelCatalog } from '../actions/model-catalog'
import type { GitRun } from '../actions/folder-worktree'
import type { OrcaWorkerApi } from 'orca/worker'
import type { CodeRepos } from '../ado/code-projects'
import type { AdoHttp } from '../ado/http'
import type { BoardsService } from '../boards/service'
import type { StorePort } from '../connections'
import type { Entities } from '../data/entities'
import { createAgentNames } from '../actions/agent-name'
import { createActionTrust, type ActionFs } from '../actions/catalog'
import { createActionChoices } from '../actions/customize'
import type { HandbackFs, Handbacks } from '../actions/handback'
import { registerActionHandlers } from '../actions/runner'
import type { ObjectSources } from '../actions/subjects'
import { createBaselines } from '../setup/baseline'
import { registerSetupHandlers } from '../setup/handlers'
import type { Links } from '../links/links'
import type { DraftFs } from '../wiki/draft-files'
import { createContextCache } from './agents'
import type { Arm } from './arm'
import { createCreateGuard, type CreateGuard } from './create-guard'
import type { FolderDeps, RootDeps } from './clone'
import { listWorkspaces, type HostCall } from './focused'
import type { SetupAgentDeps } from '../setup/agent-launch'
import { registerWorkspaceHooks } from './hooks'
import { createLinkStore, type LinkStore } from './links'
import { createPendingLinks } from './pending'
import type { RemoteSets } from './remotes'
import { createRepoChoices } from './repo-for-item'
import { watchWorkspaceSettings } from './settings'
import type { ShellHost } from './shell'
import { registerStartHandlers, type Starting } from './start'
import type { StartFiles } from './start-files'

export interface WorkspaceHandlerDeps {
  boards: BoardsService
  store: StorePort
  call: HostCall
  arm: Arm
  remoteSets: RemoteSets
  entities: Entities
  team: (org: string) => Promise<string | null>
  home: string
  hasGit: boolean
  /** Runs git, for the worktrees actions work in; null when git wasn't found. */
  git: GitRun | null
  /** Opens agents as Orca chats; null when the orca CLI wasn't found. */
  chat: ChatLaunch | null
  /** Orca's models per agent CLI; null when the orca CLI wasn't found. */
  models: ModelCatalog | null
  root: RootDeps
  codeRepos: (org: string) => CodeRepos
  folders: FolderDeps
  shell: ShellHost
  log: (message: string) => void
  files: StartFiles
  later: (ms: number, run: () => void) => void
  fs: ActionFs & DraftFs & HandbackFs
  handbacks: Handbacks
  me: (org: string) => Promise<string | null>
  objects: ObjectSources
  http: AdoHttp
  projects: Pick<Links, 'linkOf' | 'foldersOf' | 'expectProject' | 'focusChanged'>
}

export async function registerWorkspaceHandlers(
  orca: OrcaWorkerApi,
  { boards, store, call, arm, remoteSets, entities, team, home, hasGit, git, chat, models, root, codeRepos, folders, shell, log, files, later, fs, handbacks, me, objects, http, projects }: WorkspaceHandlerDeps
): Promise<{ links: LinkStore; setupAgent: SetupAgentDeps; creating: CreateGuard }> {
  const settings = await watchWorkspaceSettings(orca.settings, message => orca.log(message))
  const links = await createLinkStore(store, Date.now)
  const context = createContextCache()
  const pending = createPendingLinks(Date.now)
  const agentNames = createAgentNames(Date.now)
  const starting: Starting = new Map()
  const creating = createCreateGuard()
  const trust = await createActionTrust(store)
  registerWorkspaceHooks(orca, {
    arm,
    links,
    pending,
    context,
    itemInfo: (org, itemId, signal) => boards.itemInfo(org, itemId, signal),
    timeout: ms => AbortSignal.timeout(ms),
    agentContext: settings.agentContext,
    agentNames,
    creating,
    listed: () => listWorkspaces(call),
    projectAdded: () => projects.focusChanged()
  })

  orca.panels.handle('work.cancelWorkspace', input => {
    arm.disarm(input?.org === undefined ? undefined : input)
    return { ok: true as const }
  })
  registerStartHandlers(orca, {
    call,
    remoteSets,
    log,
    shell,
    links,
    pending,
    choices: await createRepoChoices(store),
    item: async (org, id) => boards.cachedItem(org, id) ?? (await boards.details(org, id, { comments: false })).item,
    details: (org, id, board) => boards.details(org, id, { comments: false, board }),
    prRefs: (org, id) => boards.prRefs(org, id),
    branchRefs: (org, id) => boards.branchRefs(org, id),
    tables: org => entities.of(org),
    team,
    cloneFolder: settings.cloneFolder,
    home,
    hasGit,
    root,
    codeRepos,
    folders,
    now: Date.now,
    defaultAgent: settings.defaultAgent,
    branchTemplate: settings.branchTemplate,
    disarm: () => arm.disarm(),
    files,
    later,
    projects,
    creating,
    agentNames
  }, starting)
  registerActionHandlers(orca, {
    call,
    links,
    pending,
    log,
    disarm: () => arm.disarm(),
    remoteSets,
    fs,
    handbacks,
    now: Date.now,
    home,
    platform: shell.platform,
    trust,
    agentNames,
    choices: await createActionChoices(store),
    modelSuggestions: settings.modelSuggestions,
    item: async (org, id) => boards.cachedItem(org, id) ?? (await boards.details(org, id, { comments: false })).item,
    details: (org, id, comments) => boards.details(org, id, { comments }),
    me,
    branchTemplate: settings.branchTemplate,
    runBranchTemplate: settings.runBranchTemplate,
    releaseBranchTemplate: settings.releaseBranchTemplate,
    defaultAgent: settings.defaultAgent,
    creating,
    projects,
    folders,
    git,
    chat,
    models,
    ...objects
  }, starting)
  registerSetupHandlers(orca, {
    call,
    fs,
    http,
    remoteSets,
    handbacks,
    trust,
    baselines: await createBaselines(store, Date.now),
    agentNames,
    defaultAgent: settings.defaultAgent,
    setupAgent: settings.setupAgent,
    chat,
    home,
    platform: shell.platform,
    now: Date.now,
    log
  })
  const setupAgent: SetupAgentDeps = { call, agentNames, defaultAgent: settings.defaultAgent, setupAgent: settings.setupAgent, platform: shell.platform, log, chat }
  return { links, setupAgent, creating }
}
