import type { RunResult } from '../sys/run'

/** Runs the `orca` CLI with these arguments. */
export type OrcaRun = (args: string[]) => Promise<RunResult>

export interface ChatRequest {
  /** The local workspace folder the agent opens in. */
  path: string
  agent: string
  prompt: string
  model: string | null
  /** The model's reasoning effort; Orca takes it only with a model. */
  effort?: string | null
}

/** `chat`: Orca opened a chat tab; `terminal`: Orca chose a terminal itself; `failed`: nothing opened. */
export type ChatOpened = { opened: 'chat' | 'terminal' } | { failed: string }

export type ChatLaunch = (request: ChatRequest) => Promise<ChatOpened>

/**
 * Opens an agent as an Orca chat through `orca agent launch --surface chat`; the plugin host API
 * only starts agents in terminals. Values go as `--flag=value`, so text starting with `-` stays text.
 */
export function createChatLaunch(run: OrcaRun): ChatLaunch {
  return async ({ path, agent, prompt, model, effort = null }) => {
    const chosen = model ? [`--model=${model}`, ...(effort ? [`--effort=${effort}`] : [])] : []
    const args = ['agent', 'launch', `--agent=${agent}`, `--worktree=path:${path}`, '--surface=chat', `--prompt=${prompt}`, ...chosen, '--focus', '--json']
    let result: RunResult
    try {
      result = await run(args)
    } catch (error) {
      return { failed: error instanceof Error ? error.message : String(error) }
    }
    const reply = parsed(result.stdout)
    if (!reply) return { failed: firstLine(result.stderr) ?? `orca exited with ${result.code}` }
    if (reply.ok !== true) return { failed: reply.error?.message ?? 'Orca refused the launch' }
    return { opened: reply.result?.outcome?.kind === 'structured' ? 'chat' : 'terminal' }
  }
}

interface LaunchReply {
  ok?: boolean
  error?: { message?: string }
  result?: { outcome?: { kind?: string } }
}

function parsed(stdout: string): LaunchReply | null {
  try {
    const value: unknown = JSON.parse(stdout)
    return typeof value === 'object' && value !== null ? (value as LaunchReply) : null
  } catch {
    return null
  }
}

function firstLine(text: string): string | null {
  return text.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? null
}
