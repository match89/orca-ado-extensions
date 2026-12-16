import * as path from 'node:path'
import type { SetupChange } from '../../src/shared/setup'
import { PROJECT_ACTIONS_FOLDER, USER_ACTIONS_FOLDER, type ActionCatalog } from '../actions/catalog'
import { CONTEXT_FOLDER } from '../actions/context'
import { formatReference } from '../actions/definition'
import { CONTEXT_OUTSIDE } from '../messages'
import { ensureTabFolder, TAB_FOLDER } from '../tab-files'
import { assertInside, type DraftFs } from '../wiki/draft-files'
import type { AdoFacts } from './ado-facts'
import type { Inventory } from './inventory'

export const SETUP_CONTEXT_DIR = `${TAB_FOLDER}/${CONTEXT_FOLDER}/setup`
export const MAX_ACTIONS_CONTEXT_BYTES = 200 * 1024
const MAX_PIPELINES_LISTED = 300

const FILES = ['format.md', 'inventory.md', 'ado.md', 'actions.md', 'changes.md', 'setup-instructions.md'] as const

export interface SetupContextInput {
  project: { name: string; repos: string[] }
  inventory: Inventory
  facts: AdoFacts | null
  adoNote: string | null
  catalog: ActionCatalog
  texts: Map<string, string>
  changes: SetupChange[] | null
  instructions: string | null
}

export function setupFiles(input: SetupContextInput): Record<string, string> {
  const files: Record<string, string> = {
    'format.md': formatReference(),
    'inventory.md': inventoryMarkdown(input),
    'ado.md': adoMarkdown(input),
    'actions.md': actionsMarkdown(input)
  }
  if (input.changes) files['changes.md'] = changesMarkdown(input.changes)
  if (input.instructions !== null) files['setup-instructions.md'] = input.instructions
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, `${text.trimEnd()}\n`]))
}

export function setupPrompt({ project, changesOnly, instructions }: { project: string; changesOnly: boolean; instructions: boolean }): string {
  const dir = SETUP_CONTEXT_DIR
  const parts = [
    `Set up Azure DevOps actions for the ${project} project in Orca. An action is a Markdown file that adds a button to a work item, a pull request, a pipeline run, a release or failed tests; pressing it starts an agent with the action's prompt and the object's details.`,
    `Read ${dir}/format.md for the action file format, ${dir}/inventory.md for the custom agents, skills, prompts and pipeline files found, ${dir}/ado.md for the Azure DevOps project's work item types, states, pipelines and release definitions, and ${dir}/actions.md for the action files that already exist. Look at the repository too: its README, how it builds and tests, its pipeline files, and the agents' and skills' own files.`,
    `Propose a small set of actions that put this project's agents and skills to work on its work items, pull requests, runs, releases and failed tests, such as implementing a story, reviewing a pull request, investigating a failed run or release, or fixing a failed test from its error and screenshots. Suggest release actions only when ado.md lists release definitions, and failed test actions when its pipelines publish test results. Prefer the project's own agents and skills. Use filters so each button shows only where it helps, and ask for a draft with output where the agent would otherwise write to Azure DevOps. Don't duplicate existing actions; propose a new version of one only to fix or improve it.`
  ]
  if (changesOnly) {
    parts.push(`Things changed since the last setup; they are listed in ${dir}/changes.md. Propose only the new or updated action files those changes call for. If none are needed, propose no files and say why in notes.`)
  }
  if (instructions) parts.push(`The project adds its own instructions for this setup in ${dir}/setup-instructions.md. Follow them.`)
  return parts.join('\n\n')
}

// Files the run no longer writes are removed, so a rerun never leaves stale context.
export async function writeSetupContext(fs: DraftFs, workspacePath: string, files: Record<string, string>): Promise<void> {
  const relative = SETUP_CONTEXT_DIR.slice(`${TAB_FOLDER}/`.length)
  await assertInside(fs, workspacePath, `${relative}/${FILES[0]}`, CONTEXT_OUTSIDE)
  await ensureTabFolder(fs, workspacePath)
  for (const name of FILES) {
    const target = await assertInside(fs, workspacePath, `${relative}/${name}`, CONTEXT_OUTSIDE)
    if (name in files) {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, files[name])
    } else {
      await fs.rm(target, { force: true })
    }
  }
}

function inventoryMarkdown({ project, inventory }: SetupContextInput): string {
  const lines = [`# ${project.name}`, '', `Azure DevOps repositories: ${project.repos.join(', ') || 'none found'}`, '']
  for (const [kind, heading] of [['agent', 'Custom agents'], ['skill', 'Skills'], ['prompt', 'Prompts']] as const) {
    const found = inventory.found.filter(each => each.kind === kind)
    lines.push(`## ${heading}`, '')
    if (found.length === 0) lines.push('None found.')
    for (const each of found) {
      const owner = each.where === 'home' ? "the user's own" : 'the repository'
      lines.push(`- ${each.name}: ${each.cli === 'copilot' ? 'Copilot' : 'Claude'}, ${owner}, ${each.file}${each.description ? `. ${each.description}` : ''}`)
    }
    lines.push('')
  }
  lines.push('## Instructions files', '', ...(inventory.instructions.length > 0 ? inventory.instructions.map(file => `- ${file}`) : ['None found.']), '')
  lines.push('## Pipeline files', '')
  if (inventory.pipelines.length === 0) lines.push('None found.')
  for (const each of inventory.pipelines) lines.push(`- ${each.file}${each.hints.length > 0 ? `: ${each.hints.join(', ')}` : ''}`)
  return lines.join('\n')
}

function adoMarkdown({ facts, adoNote }: SetupContextInput): string {
  if (!facts) return `# Azure DevOps\n\n${adoNote ?? "The project's Azure DevOps details couldn't be read."}`
  const lines = ['# Azure DevOps', '', '## Work item types and their states', '']
  for (const type of facts.types) lines.push(`- ${type.name}: ${type.states.join(', ') || 'no states listed'}`)
  lines.push('', '## Pipelines', '')
  if (facts.pipelines.length === 0) lines.push('None.')
  for (const pipeline of facts.pipelines.slice(0, MAX_PIPELINES_LISTED)) lines.push(`- ${pipeline.name}${pipeline.folder !== '\\' ? ` (folder ${pipeline.folder})` : ''}`)
  if (facts.pipelines.length > MAX_PIPELINES_LISTED) lines.push(`- …and ${facts.pipelines.length - MAX_PIPELINES_LISTED} more`)
  lines.push('', '## Release definitions', '')
  if (facts.releases === null) lines.push("Couldn't be read; the project may not use classic releases.")
  else if (facts.releases.length === 0) lines.push('None.')
  for (const definition of (facts.releases ?? []).slice(0, MAX_PIPELINES_LISTED)) lines.push(`- ${definition.name}${definition.folder !== '\\' ? ` (folder ${definition.folder})` : ''}`)
  if ((facts.releases?.length ?? 0) > MAX_PIPELINES_LISTED) lines.push(`- …and ${(facts.releases?.length ?? 0) - MAX_PIPELINES_LISTED} more`)
  return lines.join('\n')
}

function actionsMarkdown({ catalog, texts }: SetupContextInput): string {
  const lines = ['# Existing action files', '']
  if (catalog.actions.length === 0 && catalog.problems.length === 0) lines.push('None yet.')
  let used = 0
  for (const loaded of catalog.actions) {
    const where = `${folderOf(loaded.source)}/${loaded.file}`
    const text = texts.get(`${loaded.source}:${loaded.file}`) ?? ''
    used += Buffer.byteLength(text)
    lines.push(`## ${where}`, '')
    if (used > MAX_ACTIONS_CONTEXT_BYTES) lines.push(`"${loaded.action.title}", on ${loaded.action.on}; its text is left out for size.`, '')
    else lines.push('````markdown', text.trimEnd(), '````', '')
  }
  for (const problem of catalog.problems) lines.push(`## ${folderOf(problem.source)}/${problem.file}`, '', `Not usable: ${problem.message}`, '')
  return lines.join('\n')
}

function changesMarkdown(changes: SetupChange[]): string {
  return ['# Changes since the last setup', '', ...(changes.length > 0 ? changes.map(change => `- ${change.text}`) : ['None.'])].join('\n')
}

function folderOf(source: 'project' | 'user'): string {
  return source === 'project' ? PROJECT_ACTIONS_FOLDER : `~/${USER_ACTIONS_FOLDER}`
}
