import { validAgent } from '../workspace/command'
import type { AgentCli } from './definition'

const EXPECT_MS = 60_000
const CAP = 20

export interface AgentNames {
  expect(workspaceId: string, cli: AgentCli, name: string): void
  forget(workspaceId: string): void
  commandFor(event: { agent: string; workspaceId: string | null; command: string }): string | null
}

// Copilot picks a custom agent with --agent; the plugin can only add it as Orca builds the launch command.
export function createAgentNames(now: () => number): AgentNames {
  const waiting = new Map<string, { cli: AgentCli; name: string; at: number }>()
  return {
    expect(workspaceId, cli, name) {
      if (!validAgent(name)) throw new Error(`Not an agent name: ${JSON.stringify(name)}`)
      waiting.delete(workspaceId)
      waiting.set(workspaceId, { cli, name, at: now() })
      if (waiting.size > CAP) waiting.delete(waiting.keys().next().value as string)
    },
    forget(workspaceId) {
      waiting.delete(workspaceId)
    },
    commandFor({ agent, workspaceId, command }) {
      const entry = workspaceId === null ? undefined : waiting.get(workspaceId)
      if (!entry || entry.cli !== agent) return null
      waiting.delete(workspaceId as string)
      return now() - entry.at <= EXPECT_MS ? `${command} --agent ${entry.name}` : null
    }
  }
}

export function claudeAgentLine(name: string): string {
  return `Use the ${name} subagent for this task.`
}
