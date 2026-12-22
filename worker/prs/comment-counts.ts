import type { PrComments } from '../../src/shared/prs'
import { isResolved } from '../../src/shared/reviews'
import type { RawThread } from '../ado/pr-review'
import { isLiveComment, statusOf } from '../reviews/threads'

/** Counts the threads people wrote in: open (active or pending) and resolved. System threads and deleted ones don't count. */
export function commentCounts(threads: readonly RawThread[]): PrComments {
  let open = 0
  let resolved = 0
  for (const thread of threads) {
    if (thread?.isDeleted === true || !Array.isArray(thread.comments) || !thread.comments.some(comment => comment && isLiveComment(comment))) continue
    const status = statusOf(thread.status)
    if (status === 'active' || status === 'pending') open += 1
    else if (isResolved(status)) resolved += 1
  }
  return { open, resolved }
}
