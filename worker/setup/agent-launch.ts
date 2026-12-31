import type { StartRefused } from '../../src/shared/work'
import type { ChatLaunch } from '../actions/chat-launch'
import { claudeAgentLine, copilotChatAgentLine, type AgentNames } from '../actions/agent-name'
import type { AgentCli } from '../actions/definition'
import { MAX_PROMPT_BYTES, MAX_WINDOWS_PROMPT_BYTES, validAgent } from '../workspace/command'
import type { HostCall } from '../workspace/focused'
import { refusedBy } from '../workspace/launch'

/** What launching the setup agent needs: the setupAgent and defaultAgent settings, and the ways to open it. */
export interface SetupAgentDeps {
  call: HostCall
  agentNames: AgentNames
  defaultAgent: () => string
  setupAgent: () => string
  platform: string
  log: (message: string) => void
  /** Opens the agent as an Orca chat; null when the orca CLI wasn't found. */
  chat: ChatLaunch | null
}

export interface SetupAgent { cli: string; name: string | null }

/** The setupAgent setting (`cli:name` or a CLI), else the Default agent; null when it isn't a usable name. */
export function setupAgentOf(deps: Pick<SetupAgentDeps, 'setupAgent' | 'defaultAgent'>): SetupAgent | null {
  const setting = deps.setupAgent()
  const [cli, name] = setting === '' ? [deps.defaultAgent(), null] : setting.includes(':') ? setting.split(':', 2) : [setting, null]
  if (!validAgent(cli) || (name !== null && (name === '' || !validAgent(name)))) return null
  if (name !== null && !isNamedCli(cli)) return null
  return { cli, name }
}

function isNamedCli(cli: string): cli is AgentCli {
  return cli === 'copilot' || cli === 'claude'
}

/** The prompt, led by the line that hands it to a custom agent where the CLI needs one. */
export function setupAgentPrompt(deps: Pick<SetupAgentDeps, 'chat'>, agent: SetupAgent, body: string): string {
  const agentLine = !agent.name ? null : agent.cli === 'claude' ? claudeAgentLine(agent.name) : agent.cli === 'copilot' && deps.chat ? copilotChatAgentLine(agent.name) : null
  return agentLine ? `${agentLine}\n\n${body}` : body
}

export function promptTooLong(deps: Pick<SetupAgentDeps, 'platform'>, prompt: string): boolean {
  return Buffer.byteLength(prompt) > (deps.platform === 'win32' ? MAX_WINDOWS_PROMPT_BYTES : MAX_PROMPT_BYTES)
}

/** Opens the agent as a chat in the workspace, or in a terminal when that fails. */
export async function launchSetupAgent(
  deps: SetupAgentDeps,
  workspace: { id: string; path: string },
  agent: SetupAgent,
  prompt: string,
  /** More folders the agent works in, such as the checkout it's told about. */
  dirs: readonly string[] = []
): Promise<{ chat: boolean } | StartRefused> {
  const chat = deps.chat ? await deps.chat({ path: workspace.path, agent: agent.cli, prompt, model: null }) : null
  if (chat && 'failed' in chat) deps.log(`Couldn't open ${agent.cli} as a chat, so it opens in a terminal: ${chat.failed}`)
  if (chat === null || 'failed' in chat) {
    const name = agent.cli === 'copilot' ? agent.name : null
    if (name || dirs.length > 0) deps.agentNames.expect(workspace.id, agent.cli, { name, dirs })
    let terminalId: string
    try {
      ;({ terminalId } = await deps.call('agent.launch', { workspaceId: workspace.id, agent: agent.cli, prompt }))
    } catch (error) {
      deps.agentNames.forget(workspace.id)
      return refusedBy(error)
    }
    deps.call('terminal.focus', { terminalId }).catch(() => undefined)
  }
  return { chat: chat !== null && 'opened' in chat && chat.opened === 'chat' }
}
