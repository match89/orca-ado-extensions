import type { DetailPr } from '../../src/shared/work'
import { votePhrase, type PrReview, type ReviewThread } from '../../src/shared/reviews'
import { fenceFor } from '../ado/html-blocks'
import type { PrSource } from './definition'
import { filesOf } from './context'

export const MAX_DIFF_CONTEXT_BYTES = 200 * 1024
export const MAX_LINKED_ITEMS = 20
export const MAX_RELATED_ITEMS = 10

/** Another pull request of the same work items, often the same change in another repository. */
export interface RelatedPr extends DetailPr { repo: string | null; items: number[] }

export interface FileDiffText { path: string; text: string | null; message?: string }

export interface PrContextInput {
  review: PrReview
  diff: { files: FileDiffText[]; omitted: string[] } | null
  linked: { id: number; title: string | null; url: string }[]
  related: RelatedPr[]
}

export function prContextFiles(sources: readonly PrSource[], input: PrContextInput): Record<string, string> {
  return filesOf(sources, source => markdownOf(source, input))
}

function markdownOf(source: PrSource, { review, diff, linked, related }: PrContextInput): string {
  switch (source) {
    case 'pr':
      return prMarkdown(review)
    case 'changes':
      return changesMarkdown(review)
    case 'diff':
      return diffMarkdown(review, diff)
    case 'threads':
      return threadsMarkdown(review)
    case 'linkedItems':
      return linkedMarkdown(review, linked)
    case 'relatedPrs':
      return relatedMarkdown(`!${review.pr.prId}`, related)
  }
}

function prMarkdown({ pr, description }: PrReview): string {
  const reviewers = pr.reviewers.map(each => `- ${each.name}${each.isRequired ? ' (required)' : ''}: ${each.hasDeclined ? 'Declined' : votePhrase(each.vote)}`)
  const facts = [
    `- Repository: ${pr.projectName}/${pr.repoName}`,
    `- Branches: ${pr.source} into ${pr.target}`,
    `- Author: ${pr.createdBy.name}`,
    `- Status: ${pr.status}${pr.isDraft ? ', draft' : ''}`,
    `- Merge: ${pr.mergeStatus}`,
    pr.checks ? `- Checks: build ${pr.checks.build}, policies ${pr.checks.policies}` : null,
    `- Link: ${pr.url}`
  ].filter(Boolean)
  return [
    `# Pull request !${pr.prId}: ${pr.title}`,
    facts.join('\n'),
    `## Reviewers\n\n${reviewers.join('\n') || '_None._'}`,
    `## Description\n\n${description.trim() || '_None._'}`
  ].join('\n\n')
}

function changesMarkdown({ pr, files, moreFiles }: PrReview): string {
  if (files.length === 0) return `# Files changed in !${pr.prId}\n\nNo changed files.`
  const rows = files.map(file => `- ${file.kind}: ${file.path}${file.originalPath && file.originalPath !== file.path ? ` (from ${file.originalPath})` : ''}`)
  if (moreFiles) rows.push('- … more files in Azure DevOps')
  return `# Files changed in !${pr.prId}\n\n${rows.join('\n')}`
}

function diffMarkdown({ pr }: PrReview, diff: PrContextInput['diff']): string {
  if (!diff || (diff.files.length === 0 && diff.omitted.length === 0)) return `# Diff of !${pr.prId}\n\nNo changes.`
  const parts = [`# Diff of !${pr.prId}`]
  for (const file of diff.files) {
    if (file.text === null) {
      parts.push(`## ${file.path}\n\n_${file.message ?? 'No text diff.'}_`)
      continue
    }
    const fence = fenceFor(file.text, 3)
    parts.push(`## ${file.path}\n\n${fence}diff\n${file.text.trimEnd()}\n${fence}`)
  }
  if (diff.omitted.length > 0) parts.push(`## Not included\n\nThe diff was cut to keep this file small. Read these files in the workspace:\n\n${diff.omitted.map(path => `- ${path}`).join('\n')}`)
  return parts.join('\n\n')
}

function threadsMarkdown({ pr, threads, threadCount }: PrReview): string {
  if (threads.length === 0) return `# Comments on !${pr.prId}\n\nNo comments.`
  const parts = [`# Comments on !${pr.prId}`, ...threads.map(threadMarkdown)]
  if (threadCount > threads.length) parts.push(`_${threadCount - threads.length} more threads in Azure DevOps._`)
  return parts.join('\n\n')
}

function threadMarkdown(thread: ReviewThread): string {
  const where = thread.anchor ? `${thread.anchor.path}${thread.anchor.line !== null ? `:${thread.anchor.line}` : ''}${thread.anchor.side === 'old' ? ' (old side)' : ''}` : 'General'
  const comments = thread.comments.map(comment => `**${comment.author}**, ${new Date(comment.at).toISOString()}:\n\n${comment.content.trim()}`)
  if (thread.hidden > 0) comments.push(`_${thread.hidden} more replies in Azure DevOps._`)
  return [`## Thread ${thread.id}: ${where} (${thread.status})`, ...comments].join('\n\n')
}

function linkedMarkdown({ pr }: PrReview, linked: PrContextInput['linked']): string {
  if (linked.length === 0) return `# Work items linked to !${pr.prId}\n\nNo linked work items.`
  const rows = linked.map(item => `- #${item.id}${item.title ? ` ${item.title}` : ''} ${item.url}`)
  if (pr.workItemIds.length > linked.length) rows.push(`- … and ${pr.workItemIds.length - linked.length} more in Azure DevOps`)
  return `# Work items linked to !${pr.prId}\n\n${rows.join('\n')}`
}

/** `of` names the object, `!12` or `run 20251214.3`; `related` is null when it has no work items to go by. */
export function relatedMarkdown(of: string, related: RelatedPr[] | null): string {
  const title = `# Other pull requests for the work items of ${of}`
  if (related === null) return `${title}\n\nThis run didn't build a pull request, so there are no work items to find them by.`
  if (related.length === 0) return `${title}\n\nNone.`
  const rows = related.map(pr => {
    const facts = [pr.state, pr.target && `into ${pr.target}`, pr.build && pr.build !== 'none' ? `build ${pr.build}` : null].filter(Boolean).join(', ')
    const items = pr.items.map(id => `#${id}`).join(', ')
    return `- ${pr.repo ? `${pr.repo} ` : ''}!${pr.prId} ${pr.title ?? ''}${facts ? ` (${facts})` : ''}, for ${items}: ${pr.url}`.replace(/ {2,}/g, ' ')
  })
  return `${title}\n\nOften the same change in another repository; review or fix them together.\n\n${rows.join('\n')}`
}
