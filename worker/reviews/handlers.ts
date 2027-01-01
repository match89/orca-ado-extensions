import type { OrcaWorkerApi } from 'orca/worker'
import type { CheckoutResult, ReviewKey } from '../../src/shared/reviews'
import type { RunWriteResult } from '../../src/shared/run'
import type { Runs } from '../run/engine'
import type { ReviewActions } from './actions'
import type { Reviews } from './service'
import type { Walkthroughs } from './walkthrough'
import type { ReviewWrites } from './writes'

export interface ReviewHandlerDeps {
  reviews: Reviews
  actions: ReviewActions
  writes: ReviewWrites
  checkout: (key: ReviewKey) => Promise<CheckoutResult>
  openTab: (input: ReviewKey & { title: string }) => Promise<{ opened: boolean; message?: string }>
  runs: Runs
  writeRunFile: (key: ReviewKey) => Promise<RunWriteResult>
  walkthroughs: Walkthroughs
}

export function registerReviewHandlers(orca: OrcaWorkerApi, { reviews, actions, writes, checkout, openTab, runs, writeRunFile, walkthroughs }: ReviewHandlerDeps): void {
  orca.panels.handle('reviews.open', input => reviews.open(input))
  orca.panels.handle('reviews.diff', input => reviews.diff(input))
  orca.panels.handle('reviews.stats', input => reviews.stats(input))
  orca.panels.handle('reviews.context', input => reviews.context(input))
  orca.panels.handle('reviews.commits', input => reviews.commits(input))
  orca.panels.handle('reviews.vote', input => actions.vote(input))
  orca.panels.handle('reviews.reply', input => actions.reply(input))
  orca.panels.handle('reviews.setStatus', input => actions.setStatus(input))
  orca.panels.handle('reviews.comment', input => actions.comment(input))
  orca.panels.handle('reviews.completeOptions', input => writes.completeOptions(input))
  orca.panels.handle('reviews.complete', input => writes.complete(input))
  orca.panels.handle('reviews.cancelAutoComplete', input => writes.cancelAutoComplete(input))
  orca.panels.handle('reviews.setDraft', input => writes.setDraft(input))
  orca.panels.handle('reviews.edit', input => writes.edit(input))
  orca.panels.handle('reviews.requeue', input => writes.requeue(input))
  orca.panels.handle('reviews.checkout', input => checkout(input))
  orca.panels.handle('reviews.openTab', input => openTab(input))
  orca.panels.handle('reviews.runPlan', input => runs.view(input))
  orca.panels.handle('reviews.run', input => runs.run(input))
  orca.panels.handle('reviews.stop', input => runs.stop(input))
  orca.panels.handle('reviews.showRun', input => runs.show(input))
  orca.panels.handle('reviews.runInstall', input => runs.setInstall(input.install))
  orca.panels.handle('reviews.writeRunFile', input => writeRunFile(input))
  orca.panels.handle('reviews.walkthrough', input => walkthroughs.state(input))
  orca.panels.handle('reviews.walkthroughStart', input => walkthroughs.start(input))
  orca.panels.handle('reviews.walkthroughUnderstood', input => walkthroughs.understood(input))
  orca.panels.handle('reviews.walkthroughCancel', input => walkthroughs.cancel(input))
  orca.panels.handle('reviews.walkthroughShow', input => walkthroughs.show(input))
}
