import { assert, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { NOTHING_TO_COPY } from '../messages'
import type { PrActions } from './actions'
import { registerPrHandlers } from './handlers'
import type { PrsService } from './service'

type Handler = (input: { text: string }) => Promise<unknown>

function copyHandler(copied: string[]): Handler {
  const handlers = new Map<string, Handler>()
  const host = { panels: { handle: (name: string, handler: Handler) => void handlers.set(name, handler) } } as unknown as OrcaWorkerApi
  registerPrHandlers(host, { prs: {} as PrsService, actions: {} as PrActions, clipboard: { writePlain: async text => void copied.push(text) } })
  const handler = handlers.get('prs.copy')
  assert.ok(handler, 'prs.copy is registered')
  return handler
}

test('prs.copy writes the text as plain text', async () => {
  const copied: string[] = []
  const copy = copyHandler(copied)
  assert.deepEqual(await copy({ text: 'feature/login' }), { copied: true })
  assert.deepEqual(copied, ['feature/login'])
})

test('prs.copy refuses empty, oversized or non-text input without touching the clipboard', async () => {
  const copied: string[] = []
  const copy = copyHandler(copied)
  for (const text of ['', 'x'.repeat(4_001), 42 as unknown as string]) {
    await assert.rejects(copy({ text }), (error: unknown) => error instanceof Error && error.message === NOTHING_TO_COPY)
  }
  assert.deepEqual(copied, [])
})
