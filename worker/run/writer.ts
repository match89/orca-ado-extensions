import { RUN_FILE, type RunWriteResult } from '../../src/shared/run'
import type { ReviewKey } from '../../src/shared/reviews'
import { messageOf } from '../../src/shared/messages'
import { BAD_AGENT, RUN } from '../messages'
import { launchSetupAgent, setupAgentOf, setupAgentPrompt, type SetupAgentDeps } from '../setup/agent-launch'
import { placeDirs, placeName, placeSection, type BranchPlace } from '../reviews/pr-place'

export interface RunWriterDeps extends SetupAgentDeps {
  branchWorkspace: (key: ReviewKey) => Promise<BranchPlace | null>
  /** The home folder, shown as `~` in folder names. */
  home: string
}

export const RUN_FILE_EXAMPLE = [
  '# How this repository runs',
  '',
  'The backend needs a local Kubernetes context; run `kubectl config use-context dev` once first.',
  '',
  '## Install',
  '- frontend: `npm ci`',
  '- backend: `./mvnw -q install -DskipTests`',
  '',
  '## Run',
  '- Backend in backend: `mycli deploy --profile dev`',
  '- Frontend in frontend: `npm start`',
  '- Docs: `npx serve docs`'
].join('\n')

/** What the agent is asked: look at the repository, then write `.orca/run.md` in the format the Run card reads. */
export function runFilePrompt(): string {
  return `Write ${RUN_FILE} for this repository, so Orca's Run button on a pull request can install its dependencies and start it locally.

Look at the repository first:
- Frontends: Angular (angular.json, the start or serve scripts in package.json) and other npm projects, and the folder each lives in.
- Backends: Maven (pom.xml, mvnw, the profiles in <profiles> meant for local runs), Gradle, Spring Boot.
- Custom CLIs or scripts that build, deploy or port-forward to Kubernetes (Makefile, scripts/, bin/, package.json scripts, Helm or Kustomize folders), and the flags or profiles a developer uses locally.
- README files, CONTRIBUTING, docs and existing scripts that say how to start the app.

The format, which Orca reads strictly:
- A heading named Install or Run (any level, any case) starts that section. Any other heading ends it.
- In Install, each step is a bullet: - <folder>: \`<command>\`. The steps run in order, each in its folder, in one terminal, and stop at the first that fails.
- In Run, each step is a bullet: - <Name> in <folder>: \`<command>\`, or - <Name>: \`<command>\` to run at the repository root. Each step gets its own terminal, so give each long-lived process its own step.
- A folder is relative to the repository root and must exist. It can't be absolute or leave the repository (no ..). . or root means the root itself.
- The command sits in backticks at the end of the same line, as one line for bash or zsh. Chain with && when a step needs more than one command. Wrap a command holding a backtick in double backticks.
- Everything else (paragraphs, bullets without a command, code blocks) is a note Orca ignores. Use notes for prerequisites such as a cluster, a VPN or secrets, and for alternatives. Inside Install and Run, a bullet holding backticks must be a step, so keep backticks out of note bullets there.
- The Run section needs at least one step.

For example:

${RUN_FILE_EXAMPLE}

Rules:
- Write only ${RUN_FILE}; change nothing else, and don't commit it. The person reviews it first.
- Don't start servers, watchers, deployments or anything else long-lived yourself. Reading files and listing scripts is fine.
- When you aren't sure which command or profile is right, pick the likeliest and say why in a note.`
}

/** Asks the setup agent, in the workspace on the pull request's branch, to write `.orca/run.md` in the checkout on it. */
export async function writeRunFile(deps: RunWriterDeps, key: ReviewKey): Promise<RunWriteResult> {
  const place = await deps.branchWorkspace(key)
  if (!place) return { status: 'refused', message: RUN.writerNoWorkspace }
  const agent = setupAgentOf(deps)
  if (!agent) return { status: 'refused', message: BAD_AGENT }
  const where = placeSection(place, `Write ${RUN_FILE} there, at the root of that checkout, not in this folder.`)
  const prompt = setupAgentPrompt(deps, agent, where ? `${runFilePrompt()}\n\n${where}` : runFilePrompt())
  const launched = await launchSetupAgent(deps, place.workspace, agent, prompt, placeDirs(place)).catch((error: unknown) => ({ status: 'refused' as const, message: messageOf(error) }))
  if ('status' in launched) return { status: 'refused', message: launched.message }
  return { status: 'sent', agent: agent.cli, workspace: placeName(place, deps.home), ...(launched.chat ? { chat: true as const } : {}) }
}
