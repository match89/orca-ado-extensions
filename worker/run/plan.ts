import type * as fsPromises from 'node:fs/promises'
import * as path from 'node:path'
import { RUN_FILE, type InstallStep, type RunPlan, type RunProblem, type RunStep } from '../../src/shared/run'
import { RUN_PLAN } from '../messages'

/** Reads a repository by paths relative to its root; `.` is the root. */
export interface RepoFiles {
  /** A file's text, or null when it is missing, not a file or too large. */
  text(file: string): Promise<string | null>
  isFile(file: string): Promise<boolean>
  isFolder(folder: string): Promise<boolean>
  /** The names of a folder's subfolders. */
  folders(folder: string): Promise<string[]>
}

type Section = 'install' | 'run' | null

const HEADING = /^ {0,3}#{1,6}(?:\s+(.*))?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const BULLET = /^\s*[-*+]\s+(.*)$/
const ENTRY = /^([^`]*?):\s*(`+)\s*(.+?)\s*\2\s*$/
// Greedy, so the name is everything before the last " in ".
const RUN_LABEL = /^(.*\S)\s+in\s+(\S.*)$/
const ROOT_NAMES: ReadonlySet<string> = new Set(['.', './', 'root'])
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/
const SKIPPED: ReadonlySet<string> = new Set(['node_modules', 'target'])
const MAX_TEXT_BYTES = 1024 * 1024

export type Folder = { folder: string } | { problem: string }

/** A run.md folder as a clean relative path, or why it can't be one. */
export function normalFolder(raw: string): Folder {
  const text = raw.trim().replace(/^`(.*)`$/, '$1').trim()
  if (ROOT_NAMES.has(text.toLowerCase())) return { folder: '.' }
  if (CONTROL.test(text)) return { problem: RUN_PLAN.controlCharacter }
  if (/^[/\\~]/.test(text) || /^[A-Za-z]:/.test(text)) return { problem: RUN_PLAN.absolute(text) }
  const parts = text.split(/[/\\]+/).filter(part => part !== '' && part !== '.')
  if (parts.includes('..')) return { problem: RUN_PLAN.outside(text) }
  return { folder: parts.length === 0 ? '.' : parts.join('/') }
}

export interface ParsedRunFile {
  plan: RunPlan
  /** Each folder the steps name, with the first line that names it. */
  folders: { folder: string; line: number }[]
}

/** Reads `.orca/run.md`; it does not check that the folders exist. */
export function parseRunFile(text: string): ParsedRunFile {
  const install: InstallStep[] = []
  const run: RunStep[] = []
  const problems: RunProblem[] = []
  const folders = new Map<string, number>()
  const runHeadings: number[] = []
  let section: Section = null
  let fence: string | null = null
  text.split(/\r?\n/).forEach((source, index) => {
    const line = index + 1
    const fenced = FENCE.exec(source)
    if (fenced) {
      const mark = fenced[1]
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
      return
    }
    if (fence !== null) return
    const heading = HEADING.exec(source)
    if (heading) {
      const title = (heading[1] ?? '').replace(/\s+#+\s*$/, '').trim().toLowerCase()
      section = title === 'install' ? 'install' : title === 'run' ? 'run' : null
      if (section === 'run') runHeadings.push(line)
      return
    }
    const bullet = section ? BULLET.exec(source) : null
    // A bullet with no command in it is a note.
    if (!bullet || !bullet[1].includes('`')) return
    const entry = ENTRY.exec(bullet[1].trim())
    if (!entry) {
      problems.push({ line, message: section === 'install' ? RUN_PLAN.installLine : RUN_PLAN.runLine })
      return
    }
    const label = entry[1].trim()
    const command = entry[3]
    const named = section === 'run' ? RUN_LABEL.exec(label) : null
    const name = section === 'run' ? (named ? named[1].trim() : label) : ''
    if (section === 'run' && name === '') {
      problems.push({ line, message: RUN_PLAN.noName })
      return
    }
    const where = normalFolder(section === 'install' ? label : (named?.[2] ?? '.'))
    if ('problem' in where) {
      problems.push({ line, message: where.problem })
      return
    }
    if (!folders.has(where.folder)) folders.set(where.folder, line)
    if (section === 'install') install.push({ folder: where.folder, command })
    else run.push({ name, folder: where.folder, command })
  })
  if (run.length === 0) problems.push(runHeadings.length === 0 ? { message: RUN_PLAN.noRunSection } : { line: runHeadings[0], message: RUN_PLAN.emptyRun })
  return { plan: { source: 'file', install, run, problems: byLine(problems) }, folders: [...folders].map(([folder, line]) => ({ folder, line })) }
}

/** The run.md plan when there is one, with missing folders as problems; otherwise what the repository looks like it runs with. */
export async function planFor(files: RepoFiles): Promise<RunPlan> {
  const text = await files.text(RUN_FILE)
  if (text === null) return detectPlan(files)
  const { plan, folders } = parseRunFile(text)
  const missing = await Promise.all(folders.map(async ({ folder, line }) => ((await files.isFolder(folder)) ? null : { line, message: RUN_PLAN.missing(folder) })))
  return { ...plan, problems: byLine([...plan.problems, ...missing.filter(problem => problem !== null)]) }
}

/** npm and Maven projects at the root and in its direct subfolders. */
export async function detectPlan(files: RepoFiles): Promise<RunPlan> {
  const subfolders = (await files.folders('.')).filter(name => !name.startsWith('.') && !SKIPPED.has(name)).sort((a, b) => a.localeCompare(b))
  const install: InstallStep[] = []
  const run: RunStep[] = []
  const rootWrapper = await files.isFile('mvnw')
  for (const folder of ['.', ...subfolders]) {
    const label = folder === '.' ? 'root' : folder
    if (hasStartScript(await files.text(inside(folder, 'package.json')))) {
      install.push({ folder, command: (await files.isFile(inside(folder, 'package-lock.json'))) ? 'npm ci' : 'npm install' })
      run.push({ name: `${label} (npm start)`, folder, command: 'npm start' })
    }
    if (await files.isFile(inside(folder, 'pom.xml'))) {
      const mvn = (await files.isFile(inside(folder, 'mvnw'))) ? './mvnw' : rootWrapper ? '../mvnw' : 'mvn'
      install.push({ folder, command: `${mvn} -q install -DskipTests` })
      run.push({ name: `${label} (${mvn} spring-boot:run)`, folder, command: `${mvn} spring-boot:run` })
    }
  }
  if (run.length === 0) return { source: 'none', install: [], run: [], problems: [], note: RUN_PLAN.nothingFound }
  return { source: 'detected', install, run, problems: [] }
}

function byLine(problems: RunProblem[]): RunProblem[] {
  return problems.map((problem, index) => ({ problem, index })).sort((a, b) => (a.problem.line ?? Infinity) - (b.problem.line ?? Infinity) || a.index - b.index).map(({ problem }) => problem)
}

function hasStartScript(text: string | null): boolean {
  if (text === null) return false
  try {
    const scripts = (JSON.parse(text) as { scripts?: unknown } | null)?.scripts
    return typeof scripts === 'object' && scripts !== null && typeof (scripts as Record<string, unknown>).start === 'string'
  } catch {
    return false
  }
}

function inside(folder: string, name: string): string {
  return folder === '.' ? name : `${folder}/${name}`
}

type Fs = Pick<typeof fsPromises, 'stat' | 'readFile' | 'readdir' | 'realpath'>

/** The repository at `root` on this computer; a folder must resolve inside it, so a link can't lead out. */
export function repoFilesAt(fs: Fs, root: string): RepoFiles {
  const full = (relative: string) => path.join(root, relative)
  const quiet = async <T,>(read: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await read()
    } catch {
      return fallback
    }
  }
  return {
    text: file =>
      quiet(async () => {
        const stat = await fs.stat(full(file))
        return stat.isFile() && stat.size <= MAX_TEXT_BYTES ? await fs.readFile(full(file), 'utf8') : null
      }, null),
    isFile: file => quiet(async () => (await fs.stat(full(file))).isFile(), false),
    isFolder: folder =>
      quiet(async () => {
        const [base, real] = await Promise.all([fs.realpath(root), fs.realpath(full(folder))])
        const relative = path.relative(base, real)
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false
        return (await fs.stat(real)).isDirectory()
      }, false),
    folders: folder => quiet(async () => (await fs.readdir(full(folder), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name), [])
  }
}
