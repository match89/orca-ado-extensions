import type { PrReview, VoteChoice } from '../shared/reviews'
import { button, el } from './view'
import { alsoRunCheck } from './walkthrough-view'

/** `write` is the pull request write running now, such as Complete; one at a time. `edit` saves the title or description. */
export type ActionKind = 'vote' | 'autoComplete' | 'cancelAutoComplete' | 'draft' | 'checkout' | 'write' | 'edit'

export interface ActionsModel {
  review: PrReview
  busy: ReadonlySet<ActionKind>
  /** True while Reject waits for its confirm. */
  confirmingReject: boolean
  /** Set while Check out waits for a workspace to open the pull request in. */
  armed: { message: string } | null
  /** Walk me through also starts the pull request's Run. */
  alsoRun: boolean
  /** True while Cancel auto-complete waits for its confirm. */
  confirmingCancelAutoComplete?: boolean
  /** The Complete dialog is open. */
  completeOpen?: boolean
  /** Azure DevOps is still merging after Complete. */
  completing?: boolean
}

export interface ActionsHandlers {
  vote(choice: VoteChoice): void
  askReject(): void
  cancelReject(): void
  autoComplete(): void
  askCancelAutoComplete(): void
  keepAutoComplete(): void
  cancelAutoComplete(): void
  publish(): void
  markDraft(): void
  complete(): void
  checkout(): void
  cancelCheckout(): void
  share(): void
  /** Opens the Walkthrough section, and starts one when there is none yet. */
  walkthrough(): void
  alsoRun(on: boolean): void
}

const VOTES: readonly { choice: VoteChoice; label: string; value: number }[] = [
  { choice: 'approve', label: 'Approve', value: 10 },
  { choice: 'suggestions', label: 'Approve with suggestions', value: 5 },
  { choice: 'waitForAuthor', label: 'Wait for author', value: -5 },
  { choice: 'reject', label: 'Reject', value: -10 }
]

/** Why votes are off, or null when they can be cast. */
export function votesOff(review: PrReview): string | null {
  if (review.pr.status !== 'active') return 'Votes are off once a pull request is closed.'
  if (review.pr.isDraft) return 'Votes are off while a pull request is a draft.'
  return null
}

export function canAutoComplete(review: PrReview): boolean {
  return canComplete(review) && !review.pr.autoComplete
}

export function canCancelAutoComplete(review: PrReview): boolean {
  return review.pr.status === 'active' && review.pr.autoComplete
}

export function canPublish(review: PrReview): boolean {
  return review.pr.status === 'active' && review.pr.isDraft
}

export function canMarkDraft(review: PrReview): boolean {
  return review.pr.status === 'active' && !review.pr.isDraft
}

export function canComplete(review: PrReview): boolean {
  return review.pr.status === 'active' && !review.pr.isDraft
}

/** True while a pull request write runs or Azure DevOps is still completing, so no other write starts. */
export function writing(model: Pick<ActionsModel, 'busy' | 'completing'>): boolean {
  return model.busy.has('write') || model.busy.has('autoComplete') || model.busy.has('cancelAutoComplete') || model.busy.has('draft') || model.busy.has('edit') || model.completing === true
}

export function actionsBar(model: ActionsModel, handlers: ActionsHandlers): HTMLElement {
  const { review } = model
  const bar = el('div', 'actions-bar')
  const off = votesOff(review)
  const voting = model.busy.has('vote')
  const votes = el('div', 'votes')
  votes.setAttribute('role', 'group')
  votes.setAttribute('aria-label', 'Your vote')
  if (model.confirmingReject) {
    const confirm = el('div', 'confirm')
    confirm.setAttribute('role', 'alertdialog')
    confirm.setAttribute('aria-label', 'Confirm reject')
    const yes = button(voting ? 'Rejecting…' : 'Reject', () => handlers.vote('reject'), 'button danger small')
    yes.dataset.key = 'reject-confirm'
    yes.disabled = voting || off !== null
    const no = button('Cancel', handlers.cancelReject, 'button secondary small')
    no.dataset.key = 'reject-cancel'
    confirm.append(el('span', '', 'Reject this pull request?'), yes, no)
    votes.append(confirm)
  } else {
    for (const vote of VOTES) {
      const mine = review.myVote === vote.value
      const node = button('', () => (vote.choice === 'reject' ? handlers.askReject() : handlers.vote(vote.choice)), `vote-button ${vote.choice}${mine ? ' mine' : ''}`)
      node.dataset.key = `vote:${vote.choice}`
      node.setAttribute('aria-pressed', String(mine))
      if (mine) node.append(el('span', 'vote-check', '✓'))
      node.append(document.createTextNode(vote.label))
      node.disabled = voting || off !== null
      if (off) node.title = off
      else if (mine) node.title = 'Your current vote'
      votes.append(node)
    }
  }
  bar.append(votes)
  const more = el('div', 'more-actions')
  const gated = writing(model)
  const drafting = model.busy.has('draft')
  if (canPublish(review)) {
    const publish = button(drafting ? 'Publishing…' : 'Publish', handlers.publish, 'button small')
    publish.dataset.key = 'publish'
    publish.title = 'Publish this draft so reviewers are notified and can vote'
    // aria-disabled keeps focus on the button while the write runs.
    if (gated) publish.setAttribute('aria-disabled', 'true')
    more.append(publish)
  }
  if (canComplete(review)) {
    const completing = model.completing === true || model.busy.has('write')
    const complete = button(completing ? 'Completing…' : 'Complete', handlers.complete, 'button small')
    complete.dataset.key = 'complete'
    complete.title = 'Merge the pull request now'
    complete.setAttribute('aria-expanded', String(model.completeOpen === true))
    complete.disabled = gated
    more.append(complete)
  }
  if (canAutoComplete(review)) {
    const auto = button(model.busy.has('autoComplete') ? 'Setting…' : 'Auto-complete', handlers.autoComplete, 'button secondary small')
    auto.dataset.key = 'auto-complete'
    auto.title = 'Complete the pull request once its policies pass'
    auto.disabled = gated
    more.append(auto)
  }
  if (canCancelAutoComplete(review)) more.append(autoCompleteOn(model, handlers, gated))
  if (canMarkDraft(review)) {
    const mark = button(drafting ? 'Marking…' : 'Mark as draft', handlers.markDraft, 'button secondary small')
    mark.dataset.key = 'mark-draft'
    mark.title = 'Turn this pull request back into a draft while you keep working on it'
    if (gated) mark.setAttribute('aria-disabled', 'true')
    more.append(mark)
  }
  const checking = model.busy.has('checkout')
  if (model.armed) {
    const armed = el('div', 'armed')
    armed.setAttribute('role', 'status')
    const cancel = button('Cancel', handlers.cancelCheckout, 'button secondary small')
    cancel.dataset.key = 'checkout-cancel'
    cancel.disabled = checking
    armed.append(el('span', 'muted small', model.armed.message), cancel)
    more.append(armed)
  } else {
    const checkout = button('', handlers.checkout, 'button small')
    checkout.dataset.key = 'checkout'
    checkout.title = 'Open the source branch in an Orca workspace, created on it when you have none'
    checkout.disabled = checking
    checkout.append(document.createTextNode(checking ? 'Checking out…' : 'Check out in Orca'))
    more.append(checkout)
  }
  const walk = button('Walk me through', handlers.walkthrough, 'button secondary small')
  walk.dataset.key = 'walkthrough'
  walk.title = 'Have your default agent walk you through this pull request, step by step'
  more.append(walk, alsoRunCheck(model.alsoRun, false, handlers.alsoRun, 'walkthrough-also-run'))
  const share = button('Share…', handlers.share, 'button secondary small')
  share.dataset.key = 'share'
  share.title = 'Send this pull request to a Teams chat or channel, or add reviewers'
  more.append(share)
  bar.append(more)
  return bar
}

function autoCompleteOn(model: ActionsModel, handlers: ActionsHandlers, gated: boolean): HTMLElement {
  if (model.confirmingCancelAutoComplete) {
    const confirm = el('div', 'confirm')
    confirm.setAttribute('role', 'alertdialog')
    confirm.setAttribute('aria-label', 'Confirm cancel auto-complete')
    confirm.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      handlers.keepAutoComplete()
    })
    const yes = button('Cancel auto-complete', handlers.cancelAutoComplete, 'button danger small')
    yes.dataset.key = 'cancel-ac-confirm'
    yes.disabled = gated
    const keep = button('Keep it', handlers.keepAutoComplete, 'button secondary small')
    keep.dataset.key = 'cancel-ac-keep'
    confirm.append(el('span', '', 'Cancel auto-complete?'), yes, keep)
    return confirm
  }
  const cancel = button(model.busy.has('cancelAutoComplete') ? 'Canceling…' : 'Cancel auto-complete', handlers.askCancelAutoComplete, 'button secondary small')
  cancel.dataset.key = 'cancel-auto-complete'
  cancel.title = 'Stop Azure DevOps from completing the pull request once its policies pass'
  // aria-disabled keeps focus on the button while the cancel runs.
  if (gated) cancel.setAttribute('aria-disabled', 'true')
  return cancel
}
