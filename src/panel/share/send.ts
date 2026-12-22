import { atom, plugin, read, set, shell, update } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import { LINK_TEXTS, linkUrls } from '../../shared/share/plan'
import type { ShareResult } from '../../shared/share/types'
import { LONG_WAIT } from '../state'
import { composer, currentRun, intro, LINK_KINDS, linkOpening, links, prefs, sent, sharePlan, type LinkKind, type LinkResult, type Links } from './state'

export const sending = atom(false)

const notOpened = (kind: LinkKind, url: string, reason?: string): LinkResult => ({ ok: false, text: LINK_TEXTS[kind].notOpened, retry: url, ...(reason ? { reason } : {}) })

function openLink(kind: LinkKind, url: string): Promise<LinkResult> {
  return shell.openExternal(url).then(
    result => (result.opened ? { ok: true, text: LINK_TEXTS[kind].opened } : notOpened(kind, url, result.reason === 'consent-unavailable' ? OPEN_LINK_UNAVAILABLE : undefined)),
    error => notOpened(kind, url, messageOf(error))
  )
}

function startLinks(urls: Partial<Record<LinkKind, string | null>>): { held: Links; opening: Promise<Links> | null } {
  const held: Links = {}
  let opening: Promise<Links> | null = null
  let turn = true
  for (const kind of LINK_KINDS) {
    const url = urls[kind]
    if (url === undefined) continue
    if (url === null) held[kind] = { ok: false, text: LINK_TEXTS[kind].tooLong }
    else if (turn) {
      opening = openLink(kind, url).then(result => ({ [kind]: result }))
      turn = false
    } else held[kind] = { ...notOpened(kind, url), waiting: true }
  }
  return { held, opening }
}

export function share(): void {
  const input = read(composer)
  const loaded = read(prefs)
  const plan = sharePlan()
  if (!input || loaded.status !== 'ready' || !plan?.ready || read(sending)) return
  const { held, opening } = startLinks(linkUrls(plan.destinations, plan.message, input.subject, loaded.value.tenantId))
  const request = plugin.request(
    'share.send',
    { org: input.org, kind: input.kind, keys: plan.keys, intro: read(intro), destinations: plan.destinations },
    LONG_WAIT
  )
  set(sending, true)
  set(sent, null)
  set(links, held)
  void settle(currentRun(), request, opening)
}

async function settle(run: number, request: Promise<{ results: ShareResult[] }>, opening: Promise<Links> | null): Promise<void> {
  const answered = request.then(
    ({ results }) => ({ results }),
    error => ({ results: [], error: messageOf(error) })
  )
  await Promise.all([
    answered.then(answer => {
      if (run === currentRun()) set(sent, answer)
    }),
    opening?.then(opened => {
      if (run === currentRun()) update(links, current => ({ ...current, ...opened }))
    })
  ])
  set(sending, false)
}

export function retryLink(kind: LinkKind): void {
  const url = read(links)[kind]?.retry
  if (!url || read(linkOpening) || read(sending)) return
  const run = currentRun()
  const opening = openLink(kind, url)
  set(linkOpening, true)
  void opening.then(result => {
    if (run !== currentRun()) return
    update(links, current => ({ ...current, [kind]: result }))
    set(linkOpening, false)
  })
}
