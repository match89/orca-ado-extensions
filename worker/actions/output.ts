import { createHash } from 'node:crypto'
import type { DraftComment, HandbackDraft, HandbackOutput, PrDraft, PrSpec, ReviewDraft } from '../../src/shared/handback'
import { MAX_SIBLING_REPOS } from '../../src/shared/work'
import { MAX_REVIEW_COMMENT, type VoteChoice } from '../../src/shared/reviews'
import type { ActionFilesDraft, ProposedFile } from '../../src/shared/setup'
import {
  MAX_STEP_HUNKS,
  MAX_WALKTHROUGH_CRITERIA,
  MAX_WALKTHROUGH_FLAGS,
  MAX_WALKTHROUGH_STEPS,
  MAX_WALKTHROUGH_TEXT,
  type CriterionStatus,
  type FlagKind,
  type Walkthrough,
  type WalkthroughCriterion,
  type WalkthroughFlag,
  type WalkthroughHunk,
  type WalkthroughStep
} from '../../src/shared/walkthrough'
import { MAX_ACTION_BYTES, SETUP_INSTRUCTIONS_FILE } from './catalog'
import { actionIdOf } from './definition'

export const OUTPUT_FILE = 'output.json'
export const PUBLISHED_FILE = 'output.published.json'
export const DISMISSED_FILE = 'output.dismissed.json'
export const MAX_OUTPUT_BYTES = 512 * 1024
export const MAX_DRAFT_COMMENTS = 50
export const MAX_PR_TITLE = 400
export const MAX_PR_DESCRIPTION = 4000
export const MAX_DRAFT_ITEMS = 20
export const MAX_PROPOSED_FILES = 20
/** One pull request per repository of the work: its own and each sibling's. */
export const MAX_DRAFT_PRS = MAX_SIBLING_REPOS + 1

const VOTES: Record<string, VoteChoice> = {
  approve: 'approve',
  approveWithSuggestions: 'suggestions',
  waitForAuthor: 'waitForAuthor',
  reject: 'reject'
}

const REVIEW_CONTRACT = `## Hand back your review

Don't post anything to Azure DevOps yourself. When you are done, write your review as JSON to \`{{outputFile}}\` (relative to the workspace root); the user reads it in Orca and publishes what they choose.

\`\`\`json
{
  "summary": "Optional overall assessment, in Markdown",
  "vote": "Optional: approve, approveWithSuggestions, waitForAuthor or reject",
  "comments": [
    { "file": "/src/search.ts", "line": 42, "side": "new", "text": "The comment, in Markdown" }
  ]
}
\`\`\`

\`file\`, \`line\` and \`side\` are optional: leave out \`file\` for a comment on the whole pull request. Write paths as the pull request shows them, starting with /. Lines count in the new version of the file unless \`side\` is "old". At most ${MAX_DRAFT_COMMENTS} comments of up to ${MAX_REVIEW_COMMENT.toLocaleString('en-US')} characters each.`

const PR_CONTRACT = `## Hand back a pull request draft

Don't create the pull request yourself. When you are done, write a draft as JSON to \`{{outputFile}}\` (relative to the workspace root); the user reads it in Orca and creates the pull request. The branch must be pushed before it can be created.

\`\`\`json
{
  "title": "Up to ${MAX_PR_TITLE} characters",
  "description": "Markdown, up to ${MAX_PR_DESCRIPTION.toLocaleString('en-US')} characters",
  "targetBranch": "Optional: the branch to merge into; the repository's default branch when left out",
  "draft": false,
  "workItems": [1234]
}
\`\`\`

\`draft\` and \`workItems\` are optional. The work item this action started from is always linked.`

const MULTI_PR_CONTRACT = `### Changes in more than one repository

When you changed more than one of the repositories listed under Repositories, hand back one pull request per changed repository instead, as a list:

\`\`\`json
{
  "pullRequests": [
    { "repo": "web-app", "title": "...", "description": "...", "targetBranch": "main", "draft": false, "workItems": [] },
    { "repo": "api", "title": "...", "description": "..." }
  ]
}
\`\`\`

\`repo\` is the repository's name as listed under Repositories; each pull request is opened from that repository's branch. The pull requests are created together, and each one links to the others. Push every branch first.`

const FILES_CONTRACT = `## Hand back the action files

Don't create or change files in .github/ado-actions or ~/.orca-azure-devops/actions yourself. When you are done, write your proposals as JSON to \`{{outputFile}}\` (relative to the workspace root); the user reads each one in Orca, may edit it, and writes the ones they want.

\`\`\`json
{
  "notes": "Optional: what you found and why you propose these, in Markdown",
  "files": [
    { "name": "implement-story.md", "where": "project", "reason": "Why this action helps", "text": "---\\ntitle: ...\\n---\\nThe prompt" }
  ]
}
\`\`\`

\`where\` is "project" for the repository's .github/ado-actions, shared with the team, or "user" for the user's own folder. \`name\` is the file name: letters, digits, dots, dashes or underscores, ending in .md. Using the name of an existing file proposes a new version of it. At most ${MAX_PROPOSED_FILES} files of up to ${MAX_ACTION_BYTES / 1024} KB each.`

const WALKTHROUGH_CONTRACT = `## Hand back the walkthrough

Don't post anything to Azure DevOps and don't change any files. When you are done, write the walkthrough as JSON to \`{{outputFile}}\` (relative to the workspace root); the user reads it in Orca's pull request tab.

\`\`\`json
{
  "summary": "Markdown: what this pull request achieves for the PBI",
  "criteria": [{ "text": "An acceptance criterion", "status": "met", "note": "Optional: how, or what is missing" }],
  "steps": [
    {
      "title": "Short title",
      "what": "Markdown: what changes",
      "why": "Markdown: why it is needed",
      "ties": "Markdown: how it serves the Task or PBI",
      "hunks": [{ "file": "/src/a.ts", "startLine": 10, "endLine": 40 }]
    }
  ],
  "flags": [{ "kind": "risk", "text": "Markdown", "file": "/src/a.ts", "line": 3 }]
}
\`\`\`

\`status\` is met, partial or not-addressed. \`kind\` is risk, question or outOfScope; \`file\` and \`line\` are optional. Write paths as the pull request shows them, starting with /; lines count in the new version of the file. \`criteria\`, \`hunks\` and \`flags\` may be empty. At most ${MAX_WALKTHROUGH_STEPS} steps, ${MAX_WALKTHROUGH_CRITERIA} criteria, ${MAX_WALKTHROUGH_FLAGS} flags and ${MAX_STEP_HUNKS} hunks per step; each text at most ${MAX_WALKTHROUGH_TEXT.toLocaleString('en-US')} characters.`

/** Appended after the Repositories section when a pull request draft's work spans repositories. */
export function multiRepoContract(): string {
  return MULTI_PR_CONTRACT
}

/** Appended to the action's prompt; `{{outputFile}}` is filled in like the prompt's own variables. */
export function outputContract(output: HandbackOutput): string {
  if (output === 'actionFiles') return FILES_CONTRACT
  if (output === 'walkthrough') return WALKTHROUGH_CONTRACT
  return output === 'reviewComments' ? REVIEW_CONTRACT : PR_CONTRACT
}

export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

export type ParsedOutput = { draft: HandbackDraft } | { problem: string }

export function parseOutput(output: HandbackOutput, text: string): ParsedOutput {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { problem: `${OUTPUT_FILE} isn't valid JSON.` }
  }
  if (!isObject(data)) return { problem: `${OUTPUT_FILE} must hold a JSON object.` }
  try {
    if (output === 'actionFiles') return { draft: filesDraft(data) }
    if (output === 'walkthrough') return { draft: walkthroughOf(data) }
    return { draft: output === 'reviewComments' ? reviewDraft(data) : prDraft(data) }
  } catch (error) {
    if (error instanceof Invalid) return { problem: error.message }
    throw error
  }
}

class Invalid extends Error {}

function reviewDraft(data: Record<string, unknown>): ReviewDraft {
  const summary = optionalText(data.summary, 'summary', MAX_REVIEW_COMMENT)
  const vote = data.vote === undefined || data.vote === null ? null : VOTES[String(data.vote)]
  if (vote === undefined) throw new Invalid(`vote must be approve, approveWithSuggestions, waitForAuthor or reject, not ${JSON.stringify(data.vote)}.`)
  const list = data.comments === undefined || data.comments === null ? [] : data.comments
  if (!Array.isArray(list)) throw new Invalid('comments must be a list.')
  if (list.length > MAX_DRAFT_COMMENTS) throw new Invalid(`There are ${list.length} comments; at most ${MAX_DRAFT_COMMENTS} can be handed back.`)
  const comments = list.map((each, index) => commentOf(each, index + 1))
  if (summary === null && comments.length === 0 && vote === null) throw new Invalid('The review has no summary, vote or comments.')
  return { kind: 'reviewComments', summary, vote, comments }
}

function commentOf(value: unknown, number: number): DraftComment {
  const where = `Comment ${number}`
  if (!isObject(value)) throw new Invalid(`${where} must be an object.`)
  const text = requiredText(value.text, `${where}: text`, MAX_REVIEW_COMMENT)
  const raw = optionalText(value.file, `${where}: file`, 1000)
  const file = raw === null ? null : raw.startsWith('/') ? raw : `/${raw}`
  const line = value.line === undefined || value.line === null ? null : value.line
  if (line !== null && (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1)) throw new Invalid(`${where}: line must be a whole number from 1 up.`)
  if (line !== null && file === null) throw new Invalid(`${where}: a line needs a file.`)
  const side = value.side === undefined || value.side === null ? null : value.side
  if (side !== null && side !== 'new' && side !== 'old') throw new Invalid(`${where}: side must be new or old.`)
  return { file, line, side, text }
}

function prDraft(data: Record<string, unknown>): PrDraft {
  if (data.pullRequests === undefined || data.pullRequests === null) return { kind: 'pullRequestDraft', pullRequests: [prSpec(data, '', null)] }
  const list = data.pullRequests
  if (!Array.isArray(list) || list.length === 0) throw new Invalid('pullRequests must be a list of pull requests.')
  if (list.length > MAX_DRAFT_PRS) throw new Invalid(`There are ${list.length} pull requests; at most ${MAX_DRAFT_PRS} can be handed back.`)
  const pullRequests = list.map((each, index) => {
    const where = `Pull request ${index + 1}: `
    if (!isObject(each)) throw new Invalid(`Pull request ${index + 1} must be an object.`)
    return prSpec(each, where, requiredText(each.repo, `${where}repo`, 250))
  })
  const repos = pullRequests.map(spec => (spec.repo ?? '').toLowerCase())
  const twice = pullRequests.find((spec, index) => repos.indexOf(repos[index]) !== index)
  if (twice) throw new Invalid(`${twice.repo} has more than one pull request.`)
  return { kind: 'pullRequestDraft', pullRequests }
}

function prSpec(data: Record<string, unknown>, where: string, repo: string | null): PrSpec {
  const title = requiredText(data.title, `${where}title`, MAX_PR_TITLE)
  const description = optionalText(data.description, `${where}description`, MAX_PR_DESCRIPTION) ?? ''
  const target = optionalText(data.targetBranch, `${where}targetBranch`, 250)
  const draft = data.draft === undefined || data.draft === null ? false : data.draft
  if (typeof draft !== 'boolean') throw new Invalid(`${where}draft must be true or false.`)
  const list = data.workItems === undefined || data.workItems === null ? [] : data.workItems
  if (!Array.isArray(list) || list.some(id => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)) {
    throw new Invalid(`${where}workItems must be a list of work item ids.`)
  }
  if (list.length > MAX_DRAFT_ITEMS) throw new Invalid(`${where}${where === '' ? 'L' : 'l'}ist at most ${MAX_DRAFT_ITEMS} work items.`)
  return { repo, title, description, targetBranch: target?.replace(/^refs\/heads\//, '') ?? null, draft, workItems: [...new Set(list as number[])] }
}

function filesDraft(data: Record<string, unknown>): ActionFilesDraft {
  const notes = optionalText(data.notes, 'notes', MAX_PR_DESCRIPTION)
  const list = data.files === undefined || data.files === null ? [] : data.files
  if (!Array.isArray(list)) throw new Invalid('files must be a list.')
  if (list.length > MAX_PROPOSED_FILES) throw new Invalid(`There are ${list.length} files; at most ${MAX_PROPOSED_FILES} can be handed back.`)
  const files = list.map((each, index) => proposedFile(each, index + 1))
  const names = files.map(file => `${file.source}:${file.name.toLowerCase()}`)
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice !== undefined) throw new Invalid(`${twice.slice(twice.indexOf(':') + 1)} is proposed twice for the same folder.`)
  if (files.length === 0 && notes === null) throw new Invalid('The draft has no files and no notes.')
  return { kind: 'actionFiles', notes, files }
}

function proposedFile(value: unknown, number: number): ProposedFile {
  const where = `File ${number}`
  if (!isObject(value)) throw new Invalid(`${where} must be an object.`)
  const name = requiredText(value.name, `${where}: name`, 120)
  if (actionIdOf(name) === null || name === SETUP_INSTRUCTIONS_FILE) {
    throw new Invalid(`${where}: name the file with letters, digits, dots, dashes or underscores, ending in .md.`)
  }
  const source = value.where === undefined || value.where === null ? 'project' : value.where
  if (source !== 'project' && source !== 'user') throw new Invalid(`${where}: where must be project or user.`)
  const reason = optionalText(value.reason, `${where}: reason`, 1000)
  if (typeof value.text !== 'string' || value.text.trim() === '') throw new Invalid(`${where}: text is required.`)
  if (Buffer.byteLength(value.text) > MAX_ACTION_BYTES) throw new Invalid(`${where}: text is larger than ${MAX_ACTION_BYTES / 1024} KB.`)
  return { name, source, reason, text: value.text.endsWith('\n') ? value.text : `${value.text}\n` }
}

const STATUSES: readonly CriterionStatus[] = ['met', 'partial', 'not-addressed']
const FLAG_KINDS: readonly FlagKind[] = ['risk', 'question', 'outOfScope']

function walkthroughOf(data: Record<string, unknown>): Walkthrough {
  const summary = requiredText(data.summary, 'summary', MAX_WALKTHROUGH_TEXT)
  const steps = listOf(data.steps, 'steps', 'Step', MAX_WALKTHROUGH_STEPS, stepOf)
  if (steps.length === 0) throw new Invalid('The walkthrough has no steps.')
  return {
    kind: 'walkthrough',
    summary,
    criteria: listOf(data.criteria, 'criteria', 'Criterion', MAX_WALKTHROUGH_CRITERIA, criterionOf),
    steps,
    flags: listOf(data.flags, 'flags', 'Flag', MAX_WALKTHROUGH_FLAGS, flagOf)
  }
}

function listOf<T>(value: unknown, key: string, label: string, max: number, each: (value: Record<string, unknown>, where: string) => T, prefix = ''): T[] {
  const list = value === undefined || value === null ? [] : value
  if (!Array.isArray(list)) throw new Invalid(`${prefix}${key} must be a list.`)
  if (list.length > max) throw new Invalid(`${prefix}There are ${list.length} ${key}; at most ${max} can be handed back.`)
  return list.map((item, index) => {
    const where = `${prefix}${label} ${index + 1}`
    if (!isObject(item)) throw new Invalid(`${where} must be an object.`)
    return each(item, where)
  })
}

function criterionOf(value: Record<string, unknown>, where: string): WalkthroughCriterion {
  const text = requiredText(value.text, `${where}: text`, MAX_WALKTHROUGH_TEXT)
  const status = value.status as CriterionStatus
  if (!STATUSES.includes(status)) throw new Invalid(`${where}: status must be met, partial or not-addressed.`)
  return { text, status, note: optionalText(value.note, `${where}: note`, MAX_WALKTHROUGH_TEXT) }
}

function stepOf(value: Record<string, unknown>, where: string): WalkthroughStep {
  return {
    title: requiredText(value.title, `${where}: title`, MAX_WALKTHROUGH_TEXT),
    what: requiredText(value.what, `${where}: what`, MAX_WALKTHROUGH_TEXT),
    why: optionalText(value.why, `${where}: why`, MAX_WALKTHROUGH_TEXT) ?? '',
    ties: optionalText(value.ties, `${where}: ties`, MAX_WALKTHROUGH_TEXT) ?? '',
    hunks: listOf(value.hunks, 'hunks', 'hunk', MAX_STEP_HUNKS, hunkOf, `${where}: `)
  }
}

function hunkOf(value: Record<string, unknown>, where: string): WalkthroughHunk {
  const file = pathOf(requiredText(value.file, `${where}: file`, 1000))
  const startLine = lineOf(value.startLine, `${where}: startLine`)
  const endLine = lineOf(value.endLine, `${where}: endLine`)
  if (startLine === null || endLine === null) throw new Invalid(`${where}: startLine and endLine are required.`)
  if (endLine < startLine) throw new Invalid(`${where}: endLine comes before startLine.`)
  return { file, startLine, endLine }
}

function flagOf(value: Record<string, unknown>, where: string): WalkthroughFlag {
  const kind = value.kind as FlagKind
  if (!FLAG_KINDS.includes(kind)) throw new Invalid(`${where}: kind must be risk, question or outOfScope.`)
  const text = requiredText(value.text, `${where}: text`, MAX_WALKTHROUGH_TEXT)
  const raw = optionalText(value.file, `${where}: file`, 1000)
  const line = lineOf(value.line, `${where}: line`)
  if (line !== null && raw === null) throw new Invalid(`${where}: a line needs a file.`)
  return { kind, text, file: raw === null ? null : pathOf(raw), line }
}

function pathOf(file: string): string {
  return file.startsWith('/') ? file : `/${file}`
}

function lineOf(value: unknown, key: string): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Invalid(`${key} must be a whole number from 1 up.`)
  return value
}

function requiredText(value: unknown, key: string, max: number): string {
  const text = optionalText(value, key, max)
  if (text === null) throw new Invalid(`${key} is required.`)
  return text
}

function optionalText(value: unknown, key: string, max: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Invalid(`${key} must be text.`)
  const text = value.trim()
  if (text.length > max) throw new Invalid(`${key} is longer than ${max.toLocaleString('en-US')} characters.`)
  return text === '' ? null : text
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
