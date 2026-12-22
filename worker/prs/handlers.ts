import type { OrcaWorkerApi } from 'orca/worker'
import { NOTHING_TO_COPY } from '../messages'
import type { Clipboard } from '../sys/clipboard'
import type { PrActions } from './actions'
import type { PrsService } from './service'

export interface PrHandlerDeps { prs: PrsService; actions: PrActions; clipboard: Pick<Clipboard, 'writePlain'> }

const MAX_COPY_CHARS = 4_000

export function registerPrHandlers(orca: OrcaWorkerApi, { prs, actions, clipboard }: PrHandlerDeps): void {
  orca.panels.handle('prs.copy', async input => {
    if (typeof input.text !== 'string' || input.text === '' || input.text.length > MAX_COPY_CHARS) throw new Error(NOTHING_TO_COPY)
    await clipboard.writePlain(input.text)
    return { copied: true as const }
  })
  orca.panels.handle('prs.snapshot', input => prs.snapshot(input.org))
  orca.panels.handle('prs.refresh', input => prs.refresh(input.org))
  orca.panels.handle('prs.approve', input => actions.approveAll(input))
  orca.panels.handle('prs.autoComplete', input => actions.autoCompleteAll(input))
}
