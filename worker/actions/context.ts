import * as path from 'node:path'
import type { WorkItemDetails } from '../../src/shared/work'
import { CONTEXT_OUTSIDE } from '../messages'
import { ensureTabFolder, TAB_FOLDER } from '../tab-files'
import { assertInside, type DraftFs } from '../wiki/draft-files'
import type { ContextSource, WorkItemSource } from './definition'

export const CONTEXT_FOLDER = 'context'

const FILE_OF: Record<ContextSource, string> = {
  item: 'item.md',
  comments: 'comments.md',
  links: 'links.md',
  tasks: 'tasks.md',
  parent: 'parent.md',
  linkedPrs: 'linked-prs.md',
  pr: 'pr.md',
  changes: 'changes.md',
  diff: 'diff.md',
  threads: 'threads.md',
  linkedItems: 'linked-items.md',
  relatedPrs: 'related-prs.md',
  run: 'run.md',
  failures: 'failures.md',
  failedLogs: 'failed-logs.md',
  timeline: 'timeline.md',
  release: 'release.md',
  tests: 'tests.md',
  screenshots: 'screenshots',
  source: 'source.md'
}

/** Sources written as a folder of files named `<folder>/<file>`. */
const FOLDERS: ReadonlySet<string> = new Set([FILE_OF.screenshots])

/** Context file names to their text; a folder source's files are named `<folder>/<file>` and may be bytes. */
export type ContextFiles = Record<string, string | Buffer>

export interface ContextInput { details: WorkItemDetails; parent: WorkItemDetails | null }

/** `objectId` is the item id, or `pr-<id>` and `run-<id>`, so one action's folders never collide across kinds. */
export function contextDirOf(actionId: string, objectId: string | number): string {
  return `${TAB_FOLDER}/${CONTEXT_FOLDER}/${actionId}-${objectId}`
}

export function contextFileNames(sources: readonly ContextSource[]): string[] {
  return sources.map(source => (FOLDERS.has(FILE_OF[source]) ? `${FILE_OF[source]}/` : FILE_OF[source]))
}

export function filesOf<S extends ContextSource>(sources: readonly S[], markdown: (source: S) => string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const source of sources) files[FILE_OF[source]] = `${markdown(source).trimEnd()}\n`
  return files
}

export function contextFiles(sources: readonly WorkItemSource[], { details, parent }: ContextInput): Record<string, string> {
  return filesOf(sources, source => markdownOf(source, details, parent))
}

// Files of sources the action no longer asks for are removed, so a rerun never leaves stale context.
export async function writeContext(fs: DraftFs, workspacePath: string, folder: string, files: ContextFiles): Promise<void> {
  const relative = folder.slice(`${TAB_FOLDER}/`.length)
  // Checked before .orca-ado is made, so a committed symlink there can't take even the .gitignore elsewhere.
  await assertInside(fs, workspacePath, `${relative}/${FILE_OF.item}`, CONTEXT_OUTSIDE)
  await ensureTabFolder(fs, workspacePath)
  for (const name of new Set(Object.values(FILE_OF))) {
    const target = await assertInside(fs, workspacePath, `${relative}/${name}`, CONTEXT_OUTSIDE)
    if (FOLDERS.has(name)) {
      await fs.rm(target, { force: true, recursive: true })
      for (const [file, data] of Object.entries(files)) {
        if (!file.startsWith(`${name}/`)) continue
        const inner = file.slice(name.length + 1)
        if (!SAFE_FILE.test(inner)) continue
        const placed = await assertInside(fs, workspacePath, `${relative}/${name}/${inner}`, CONTEXT_OUTSIDE)
        await fs.mkdir(path.dirname(placed), { recursive: true })
        await fs.writeFile(placed, data)
      }
    } else if (name in files) {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, files[name])
    } else {
      await fs.rm(target, { force: true })
    }
  }
}

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/

function markdownOf(source: WorkItemSource, details: WorkItemDetails, parent: WorkItemDetails | null): string {
  switch (source) {
    case 'item':
      return itemMarkdown(details)
    case 'parent':
      return parent ? itemMarkdown(parent) : '# Parent\n\nThis item has no parent.'
    case 'comments':
      return commentsMarkdown(details)
    case 'links':
      return linksMarkdown(details)
    case 'tasks':
      return tasksMarkdown(details)
    case 'linkedPrs':
      return prsMarkdown(details)
  }
}

function itemMarkdown({ item, descriptionMd, acceptanceMd, assignee }: WorkItemDetails): string {
  const facts = [
    `- Type: ${item.type}`,
    `- State: ${item.state}`,
    item.column ? `- Board column: ${item.column}` : null,
    `- Assigned to: ${assignee?.displayName ?? item.assignedTo ?? 'nobody'}`,
    item.parentId ? `- Parent: #${item.parentId} ${item.parentTitle ?? ''}`.trimEnd() : null,
    `- Link: ${item.url}`
  ].filter(Boolean)
  return [
    `# ${item.type} #${item.id}: ${item.title}`,
    facts.join('\n'),
    `## Description\n\n${descriptionMd.trim() || '_None._'}`,
    `## Acceptance criteria\n\n${acceptanceMd.trim() || '_None._'}`
  ].join('\n\n')
}

function commentsMarkdown({ item, comments }: WorkItemDetails): string {
  if (comments.length === 0) return `# Comments on #${item.id}\n\nNo comments.`
  const shown = [...comments].sort((a, b) => a.createdAt - b.createdAt)
  return [`# Comments on #${item.id}`, ...shown.map(comment => `## ${comment.author}, ${new Date(comment.createdAt).toISOString()}\n\n${comment.textMd.trim()}`)].join('\n\n')
}

function linksMarkdown({ item, links }: WorkItemDetails): string {
  if (links.length === 0) return `# Links of #${item.id}\n\nNo links.`
  return `# Links of #${item.id}\n\n${links.map(link => `- ${link.kind}: [${link.title}](${link.url})`).join('\n')}`
}

function tasksMarkdown({ item, tasks, moreTasks }: WorkItemDetails): string {
  if (tasks.length === 0) return `# Tasks under #${item.id}\n\nNo tasks.`
  const rows = tasks.map(task => `- [${task.done ? 'x' : ' '}] #${task.id} ${task.title} (${task.state}${task.assignedTo ? `, ${task.assignedTo}` : ''}) ${task.url}`)
  if (moreTasks > 0) rows.push(`- … and ${moreTasks} more in Azure DevOps`)
  return `# Tasks under #${item.id}\n\n${rows.join('\n')}`
}

function prsMarkdown({ item, prs }: WorkItemDetails): string {
  if (prs.length === 0) return `# Pull requests linked to #${item.id}\n\nNo linked pull requests.`
  const rows = prs.map(pr => {
    const facts = [pr.state, pr.target && `into ${pr.target}`, pr.build && pr.build !== 'none' ? `build ${pr.build}` : null].filter(Boolean).join(', ')
    return `- !${pr.prId} ${pr.title ?? ''}${facts ? ` (${facts})` : ''} ${pr.url}`.replace(/ {2,}/g, ' ')
  })
  return `# Pull requests linked to #${item.id}\n\n${rows.join('\n')}`
}
