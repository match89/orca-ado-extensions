import type { OrcaWorkerApi } from 'orca/worker'
import { watchSettings } from '../settings-watcher'
import { DEFAULT_BRANCH_TEMPLATE, DEFAULT_RELEASE_BRANCH_TEMPLATE, DEFAULT_RUN_BRANCH_TEMPLATE } from './arm'
import { DEFAULT_CLONE_FOLDER } from './clone'

const DEFAULT_AGENT = 'claude'

export interface WorkspaceSettings {
  agentContext(): boolean
  defaultAgent(): string
  branchTemplate(): string
  runBranchTemplate(): string
  releaseBranchTemplate(): string
  /** The agent setup runs, as cli:name or just a CLI; empty for the Default agent. */
  setupAgent(): string
  cloneFolder(): string
  /** Models offered in an action's Customize. */
  modelSuggestions(): string[]
}

export async function watchWorkspaceSettings(settings: OrcaWorkerApi['settings'], log: (message: string) => void): Promise<WorkspaceSettings> {
  const values = await watchSettings(settings, log)
  return {
    agentContext: () => values().agentContext === true,
    defaultAgent: () => {
      const agent = values().defaultAgent
      return (typeof agent === 'string' && agent.trim()) || DEFAULT_AGENT
    },
    branchTemplate: () => {
      const template = values().branchTemplate
      return typeof template === 'string' ? template : DEFAULT_BRANCH_TEMPLATE
    },
    runBranchTemplate: () => {
      const template = values().runBranchTemplate
      return typeof template === 'string' ? template : DEFAULT_RUN_BRANCH_TEMPLATE
    },
    releaseBranchTemplate: () => {
      const template = values().releaseBranchTemplate
      return typeof template === 'string' ? template : DEFAULT_RELEASE_BRANCH_TEMPLATE
    },
    setupAgent: () => {
      const agent = values().setupAgent
      return typeof agent === 'string' ? agent.trim() : ''
    },
    modelSuggestions: () => {
      const models = values().modelSuggestions
      return typeof models === 'string' ? [...new Set(models.split(',').map(model => model.trim()).filter(Boolean))].slice(0, 30) : []
    },
    cloneFolder: () => {
      const folder = values().cloneFolder
      return typeof folder === 'string' && folder.trim() ? folder : DEFAULT_CLONE_FOLDER
    }
  }
}
