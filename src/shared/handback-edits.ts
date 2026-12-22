import type { ActionSource } from './actions'
import { SUMMARY_INDEX, type Handback } from './handback'
import { MAX_REVIEW_COMMENT } from './reviews'

/** What the user made of an agent's review: which parts to publish and their text. */
export interface ReviewEdit { kind: 'review'; hash: string; summaryOn: boolean; summary: string; on: boolean[]; texts: string[] }
export interface FilesEdit { kind: 'files'; hash: string; files: { name: string; source: ActionSource; text: string }[] }
export type HandbackEdit = ReviewEdit | FilesEdit

/** The edits of each ready draft; what the user typed survives a reload while the draft itself is unchanged. */
export function editsOf(list: readonly Handback[], kept: Record<string, HandbackEdit>): Record<string, HandbackEdit> {
  const edits: Record<string, HandbackEdit> = {}
  for (const handback of list) {
    if (handback.state.status !== 'ready') continue
    const { hash, draft, posted } = handback.state
    const before = kept[handback.id]
    if (before?.hash === hash) edits[handback.id] = before
    else if (draft.kind === 'reviewComments') {
      edits[handback.id] = {
        kind: 'review',
        hash,
        summaryOn: false,
        summary: draft.summary ?? '',
        on: draft.comments.map((_, index) => !posted.includes(index)),
        texts: draft.comments.map(comment => comment.text)
      }
    } else if (draft.kind === 'actionFiles') {
      edits[handback.id] = { kind: 'files', hash, files: draft.files.map(({ name, source, text }) => ({ name, source, text })) }
    }
  }
  return edits
}

/** How many parts Publish would post: the ticked ones not posted yet. */
export function publishCount(edited: ReviewEdit, posted: readonly number[]): number {
  return (edited.summaryOn && !posted.includes(SUMMARY_INDEX) ? 1 : 0) + edited.on.filter((on, index) => on && !posted.includes(index)).length
}

/** True when a ticked part is longer than Azure DevOps takes. */
export function publishTooLong(edited: ReviewEdit): boolean {
  return (edited.summaryOn && edited.summary.length > MAX_REVIEW_COMMENT) || edited.texts.some((text, index) => edited.on[index] && text.length > MAX_REVIEW_COMMENT)
}

/** What Publish sends: the ticked parts and those posted already, which the worker skips. */
export function publishParts(edited: ReviewEdit, posted: readonly number[]): { summary: string | null; comments: { index: number; text: string }[] } {
  const summaryOn = edited.summaryOn || posted.includes(SUMMARY_INDEX)
  return {
    summary: summaryOn ? edited.summary : null,
    comments: edited.texts.flatMap((text, index) => (edited.on[index] || posted.includes(index) ? [{ index, text }] : []))
  }
}
