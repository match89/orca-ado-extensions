import { createHash } from 'node:crypto'
import * as path from 'node:path'
import type { FoundFile, FoundKind } from '../../src/shared/setup'
import type { ActionFs } from '../actions/catalog'

export const MAX_FOUND_PER_FOLDER = 100
export const MAX_FOUND_BYTES = 256 * 1024
const MAX_DESCRIPTION = 300

/** A found file with the hash of its content, so a later look can tell it changed. */
export interface Found extends FoundFile { hash: string }

export interface Inventory { found: Found[]; instructions: string[] }

type Cli = FoundFile['cli']
type Where = FoundFile['where']

interface Place { kind: FoundKind; cli: Cli; folder: string; shape: 'file' | 'skill'; suffixes: string[] }

const PROJECT_PLACES: Place[] = [
  { kind: 'agent', cli: 'copilot', folder: '.github/agents', shape: 'file', suffixes: ['.agent.md', '.md'] },
  { kind: 'agent', cli: 'claude', folder: '.claude/agents', shape: 'file', suffixes: ['.md'] },
  { kind: 'skill', cli: 'copilot', folder: '.github/skills', shape: 'skill', suffixes: [] },
  { kind: 'skill', cli: 'claude', folder: '.claude/skills', shape: 'skill', suffixes: [] },
  { kind: 'prompt', cli: 'copilot', folder: '.github/prompts', shape: 'file', suffixes: ['.prompt.md'] }
]

const HOME_PLACES: Place[] = [
  { kind: 'agent', cli: 'copilot', folder: '.copilot/agents', shape: 'file', suffixes: ['.agent.md', '.md'] },
  { kind: 'agent', cli: 'claude', folder: '.claude/agents', shape: 'file', suffixes: ['.md'] },
  { kind: 'skill', cli: 'copilot', folder: '.copilot/skills', shape: 'skill', suffixes: [] },
  { kind: 'skill', cli: 'claude', folder: '.claude/skills', shape: 'skill', suffixes: [] }
]

const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md']
const INSTRUCTION_FOLDER = '.github/instructions'

/** The custom agents, skills and prompts the CLIs would find for this project, and for you. */
export async function readInventory(fs: ActionFs, { projectPath, home }: { projectPath: string; home: string }): Promise<Inventory> {
  const found: Found[] = []
  for (const place of PROJECT_PLACES) found.push(...(await readPlace(fs, projectPath, 'project', place)))
  for (const place of HOME_PLACES) found.push(...(await readPlace(fs, home, 'home', place)))
  const instructions: string[] = []
  for (const file of INSTRUCTION_FILES) if (await isFile(fs, path.join(projectPath, ...file.split('/')))) instructions.push(file)
  for (const name of (await names(fs, path.join(projectPath, ...INSTRUCTION_FOLDER.split('/')))).filter(name => name.endsWith('.instructions.md'))) {
    instructions.push(`${INSTRUCTION_FOLDER}/${name}`)
  }
  return { found, instructions }
}

/** One key per agent, skill or prompt, the same however often it is read. */
export function foundKey(found: Pick<FoundFile, 'kind' | 'cli' | 'where' | 'name'>): string {
  return `${found.kind}:${found.cli}:${found.where}:${found.name}`
}

async function readPlace(fs: ActionFs, root: string, where: Where, place: Place): Promise<Found[]> {
  const folder = path.join(root, ...place.folder.split('/'))
  const shown = (relative: string) => (where === 'home' ? `~/${place.folder}/${relative}` : `${place.folder}/${relative}`)
  const read: Found[] = []
  for (const entry of (await names(fs, folder)).slice(0, MAX_FOUND_PER_FOLDER)) {
    if (place.shape === 'skill') {
      const content = await contentOf(fs, path.join(folder, entry, 'SKILL.md'))
      if (content) read.push({ kind: place.kind, cli: place.cli, name: entry, where, file: shown(`${entry}/SKILL.md`), ...content })
      continue
    }
    const suffix = place.suffixes.find(each => entry.endsWith(each) && entry.length > each.length)
    if (!suffix) continue
    const content = await contentOf(fs, path.join(folder, entry))
    if (content) read.push({ kind: place.kind, cli: place.cli, name: entry.slice(0, -suffix.length), where, file: shown(entry), ...content })
  }
  // The same agent as name.agent.md and name.md: the CLI takes the first, so only that one counts.
  return read.filter((each, index) => read.findIndex(other => other.name === each.name) === index)
}

async function names(fs: ActionFs, folder: string): Promise<string[]> {
  try {
    return (await fs.readdir(folder)).filter(name => !name.startsWith('.')).sort()
  } catch {
    return []
  }
}

async function isFile(fs: ActionFs, file: string): Promise<boolean> {
  return (await fs.stat(file).catch(() => null))?.isFile() ?? false
}

async function contentOf(fs: ActionFs, file: string): Promise<{ hash: string; description: string | null } | null> {
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return null
  if (stat.size > MAX_FOUND_BYTES) return { hash: `size:${stat.size}`, description: null }
  const text = await fs.readFile(file, 'utf8').catch(() => null)
  if (text === null) return null
  return { hash: createHash('sha256').update(text).digest('hex').slice(0, 16), description: descriptionOf(text) }
}

/** The `description:` of a file's front matter, read loosely: agent files use full YAML. */
export function descriptionOf(text: string): string | null {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return null
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') return null
    const match = /^description:\s*(.*)$/.exec(line)
    if (!match) continue
    const raw = match[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim()
    if (raw === '' || raw === '|' || raw === '>' || raw === '|-' || raw === '>-') return null
    return raw.length > MAX_DESCRIPTION ? `${raw.slice(0, MAX_DESCRIPTION - 1)}…` : raw
  }
  return null
}
