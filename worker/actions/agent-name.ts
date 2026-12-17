import { PATH_CONTROL, validAgent } from '../workspace/command'

const EXPECT_MS = 60_000
const CAP = 20
// The CLIs that take more folders to work in with --add-dir.
const ADD_DIR_CLIS: ReadonlySet<string> = new Set(['copilot', 'claude'])
// The CLIs that take --model.
export const MODEL_CLIS: ReadonlySet<string> = new Set(['copilot', 'claude'])
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,99}$/
const EFFORT = /^[a-z][a-z0-9-]{0,19}$/
// The flag each CLI takes a reasoning effort with in a terminal.
const EFFORT_FLAGS: Readonly<Record<string, string>> = { copilot: '--reasoning-effort' }

export interface LaunchExtras {
  /** A Copilot custom agent, picked with --agent. */
  name?: string | null
  /** More folders the agent works in, such as the item's sibling workspaces. */
  dirs?: readonly string[]
  /** The model, picked with --model. */
  model?: string | null
  /** The model's reasoning effort, for the CLIs that take one in a terminal. */
  effort?: string | null
}

export interface AgentNames {
  expect(workspaceId: string, cli: string, extras: LaunchExtras): void
  forget(workspaceId: string): void
  commandFor(event: { agent: string; workspaceId: string | null; command: string }): string | null
}

// The plugin can only add flags as Orca builds the launch command, which a POSIX shell reads.
export function createAgentNames(now: () => number, platform: string = process.platform): AgentNames {
  const waiting = new Map<string, { cli: string; flags: string; at: number }>()
  return {
    expect(workspaceId, cli, { name = null, dirs = [], model = null, effort = null }) {
      if (name !== null && !validAgent(name)) throw new Error(`Not an agent name: ${JSON.stringify(name)}`)
      if (model !== null && !MODEL.test(model)) throw new Error(`Not a model name: ${JSON.stringify(model)}`)
      if (effort !== null && !EFFORT.test(effort)) throw new Error(`Not a reasoning effort: ${JSON.stringify(effort)}`)
      const flags = [
        ...(name !== null && cli === 'copilot' ? [`--agent ${name}`] : []),
        ...(model !== null && MODEL_CLIS.has(cli) ? [`--model ${model}`] : []),
        ...(model !== null && effort !== null && EFFORT_FLAGS[cli] ? [`${EFFORT_FLAGS[cli]} ${effort}`] : []),
        ...(ADD_DIR_CLIS.has(cli) && platform !== 'win32' ? dirs.filter(dir => dir !== '' && !PATH_CONTROL.test(dir)).map(dir => `--add-dir ${quoted(dir)}`) : [])
      ].join(' ')
      waiting.delete(workspaceId)
      if (flags === '') return
      waiting.set(workspaceId, { cli, flags, at: now() })
      if (waiting.size > CAP) waiting.delete(waiting.keys().next().value as string)
    },
    forget(workspaceId) {
      waiting.delete(workspaceId)
    },
    commandFor({ agent, workspaceId, command }) {
      const entry = workspaceId === null ? undefined : waiting.get(workspaceId)
      if (!entry || entry.cli !== agent) return null
      waiting.delete(workspaceId as string)
      return now() - entry.at <= EXPECT_MS ? `${command} ${entry.flags}` : null
    }
  }
}

function quoted(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

export function claudeAgentLine(name: string): string {
  return `Use the ${name} subagent for this task.`
}

export function copilotChatAgentLine(name: string): string {
  return `Hand this task to the ${name} custom agent with your task tool, and let it do the work.`
}
