import { PATH_CONTROL, validAgent } from '../workspace/command'

const EXPECT_MS = 60_000
const CAP = 20
// The CLIs that take more folders to work in with --add-dir.
const ADD_DIR_CLIS: ReadonlySet<string> = new Set(['copilot', 'claude'])

export interface LaunchExtras {
  /** A Copilot custom agent, picked with --agent. */
  name?: string | null
  /** More folders the agent works in, such as the item's sibling workspaces. */
  dirs?: readonly string[]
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
    expect(workspaceId, cli, { name = null, dirs = [] }) {
      if (name !== null && !validAgent(name)) throw new Error(`Not an agent name: ${JSON.stringify(name)}`)
      const flags = [
        ...(name !== null && cli === 'copilot' ? [`--agent ${name}`] : []),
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
