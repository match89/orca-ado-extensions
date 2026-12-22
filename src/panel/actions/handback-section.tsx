import { atom, Button, Callout, Input, plugin, read, Row, Select, set, shell, Stack, Text, Textarea, type OrcaNode } from 'orca'
import { filesDraftTitle, fromWorkspace, HANDBACK_LABELS, unreadableTitle, waitingLine } from '../../shared/action-flow'
import type { Handback, HandbackResult, HandbackTarget } from '../../shared/handback'
import { editsOf, type FilesEdit, type HandbackEdit as Edit } from '../../shared/handback-edits'
import { OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import type { ActionFilesDraft, ProjectTarget } from '../../shared/setup'
import { LONG_WAIT, messageOf } from '../state'
import { slotKeyOf } from './slot-key'

type Listing = { status: 'loading' } | { status: 'ready'; list: Handback[] } | { status: 'failed'; message: string }

interface Notice { tone: 'success' | 'warning' | 'danger'; text: string; url?: string }

interface Slot {
  listing: Listing
  edits: Record<string, Edit>
  busy: boolean
  notice: Notice | null
}

const EMPTY: Slot = { listing: { status: 'loading' }, edits: {}, busy: false, notice: null }

// One slot per object, as for the action buttons; tickets keep a late reply off a newer one.
const slots = atom<Record<string, Slot>>({})
const asked = new Map<string, number>()
let tickets = 0

function slotOf(key: string): Slot {
  return read(slots)[key] ?? EMPTY
}

function patch(key: string, change: Partial<Slot> | ((slot: Slot) => Partial<Slot>)): void {
  const all = read(slots)
  const slot = all[key] ?? EMPTY
  set(slots, { ...all, [key]: { ...slot, ...(typeof change === 'function' ? change(slot) : change) } })
}

/** Asks again for the drafts of an object that is shown, after an action ran or an agent finished. */
export function reloadHandbacks(target: HandbackTarget): void {
  if (asked.has(slotKeyOf(target))) void reload(target)
}

/** Forgets which objects were asked about; the next panel run starts with fresh state. */
export function forgetHandbacks(): void {
  asked.clear()
  set(slots, {})
}

function loadWhenNew(target: HandbackTarget): void {
  const key = slotKeyOf(target)
  if (asked.has(key)) return
  asked.set(key, 0)
  void Promise.resolve().then(() => reload(target))
}

async function reload(target: HandbackTarget): Promise<void> {
  const key = slotKeyOf(target)
  const ticket = ++tickets
  asked.set(key, ticket)
  let listing: Listing
  try {
    listing = { status: 'ready', list: await plugin.request('actions.handbacks', { target }) }
  } catch (error) {
    listing = { status: 'failed', message: messageOf(error) }
  }
  if (asked.get(key) !== ticket) return
  patch(key, slot => ({ listing, edits: listing.status === 'ready' ? editsOf(listing.list, slot.edits) : slot.edits }))
}

function edit<E extends Edit>(key: string, id: string, change: (current: E) => E): void {
  patch(key, slot => {
    const current = slot.edits[id] as E | undefined
    return current ? { edits: { ...slot.edits, [id]: change(current) } } : {}
  })
}

async function act(target: HandbackTarget, work: () => Promise<HandbackResult | null>): Promise<void> {
  const key = slotKeyOf(target)
  patch(key, { busy: true, notice: null })
  try {
    const result = await work()
    if (result) {
      const tone = result.status === 'done' ? 'success' : result.status === 'partial' ? 'warning' : 'danger'
      patch(key, { notice: { tone, text: result.message, ...(result.status === 'done' && result.url ? { url: result.url } : {}) } })
    }
  } catch (error) {
    patch(key, { notice: { tone: 'danger', text: messageOf(error) } })
  } finally {
    patch(key, { busy: false })
  }
  await reload(target)
}

function dismiss(target: HandbackTarget, id: string): Promise<void> {
  return act(target, async () => {
    await plugin.request('actions.dismissHandback', { target, id })
    return null
  })
}

function writeFile(target: ProjectTarget, handback: Handback, edited: FilesEdit, index: number, after: (() => void) | undefined): Promise<void> {
  const { name, source, text } = edited.files[index]
  return act(target, async () => {
    const result = await plugin.request('setup.writeFile', { target, id: handback.id, hash: edited.hash, index, name, source, text })
    if (result.status === 'done') after?.()
    return result
  })
}

function openUrl(key: string, url: string): void {
  shell.openExternal(url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') patch(key, { notice: { tone: 'warning', text: OPEN_LINK_UNAVAILABLE } })
    },
    error => patch(key, { notice: { tone: 'danger', text: messageOf(error) } })
  )
}

function FilesCard({ target, handback, draft, edited, off, onPublished }: {
  target: ProjectTarget
  handback: Handback
  draft: ActionFilesDraft
  edited: FilesEdit
  off: boolean
  onPublished?: () => void
}): OrcaNode {
  const key = slotKeyOf(target)
  const posted = handback.state.status === 'ready' ? handback.state.posted : []
  const change = (index: number, next: Partial<FilesEdit['files'][number]>) =>
    edit<FilesEdit>(key, handback.id, current => ({ ...current, files: current.files.map((file, at) => (at === index ? { ...file, ...next } : file)) }))
  return (
    <Callout tone="accent" title={filesDraftTitle(handback.actionTitle, draft.files.length)}>
      <Stack gap="sm">
        <Text size="sm" muted>
          {fromWorkspace(handback.workspace.name)}
        </Text>
        {draft.notes !== null ? <Text size="sm">{draft.notes}</Text> : null}
        {draft.files.map((proposed, index) => {
          const done = posted.includes(index)
          const file = edited.files[index]
          return (
            <Stack key={`${index}`} gap="xs">
              {proposed.reason !== null ? (
                <Text size="sm" muted>
                  {proposed.reason}
                </Text>
              ) : null}
              <Row gap="sm" align="end" wrap>
                <Input label={HANDBACK_LABELS.fileName} value={file.name} maxLength={120} disabled={off || done} onChange={value => change(index, { name: value })} />
                <Select
                  label={HANDBACK_LABELS.folder}
                  value={file.source}
                  disabled={off || done}
                  options={[
                    { value: 'project', label: HANDBACK_LABELS.projectFolder },
                    { value: 'user', label: HANDBACK_LABELS.userFolder }
                  ]}
                  onChange={value => change(index, { source: value === 'user' ? 'user' : 'project' })}
                />
              </Row>
              <Textarea label={HANDBACK_LABELS.fileText} labelHidden rows={12} value={file.text} disabled={off || done} onChange={value => change(index, { text: value })} />
              <Row gap="sm" align="center">
                {done ? (
                  <Text size="sm" muted>
                    {HANDBACK_LABELS.written}
                  </Text>
                ) : (
                  <Button size="sm" disabled={off || file.name.trim() === '' || file.text.trim() === ''} onPress={() => writeFile(target, handback, edited, index, onPublished)}>
                    {HANDBACK_LABELS.writeFile}
                  </Button>
                )}
              </Row>
            </Stack>
          )
        })}
        <Row gap="sm">
          <Button size="sm" variant="ghost" disabled={off} onPress={() => dismiss(target, handback.id)}>
            {HANDBACK_LABELS.dismiss}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function HandbackNotice({ slotKey, notice }: { slotKey: string; notice: Notice | null }): OrcaNode {
  if (!notice) return null
  const { url } = notice
  return (
    <Callout tone={notice.tone}>
      <Stack gap="xs">
        <Text size="sm">{notice.text}</Text>
        {url ? (
          <Row gap="sm">
            <Button size="sm" variant="ghost" onPress={() => openUrl(slotKey, url)}>
              {HANDBACK_LABELS.openPr}
            </Button>
          </Row>
        ) : null}
      </Stack>
    </Callout>
  )
}

/**
 * The drafts agents handed back for one object, to check, edit and publish. Renders nothing
 * until the list arrives, and nothing when there are none and nothing was just published.
 */
export function HandbackSection({ target, disabled = false, onPublished }: {
  target: HandbackTarget
  disabled?: boolean
  onPublished?: () => void
}): OrcaNode {
  loadWhenNew(target)
  const key = slotKeyOf(target)
  const slot = slotOf(key)
  const { listing } = slot
  if (listing.status === 'loading') return null
  if (listing.status === 'failed') return <Callout tone="warning">{listing.message}</Callout>
  if (listing.list.length === 0 && slot.notice === null) return null
  const off = disabled || slot.busy
  return (
    <Stack gap="sm">
      {listing.list.map(handback => {
        const { state } = handback
        if (state.status === 'waiting') {
          return (
            <Row key={handback.id} gap="xs" align="center" wrap>
              <Text size="sm" muted>
                {waitingLine(handback.actionTitle, handback.workspace.name)}
              </Text>
              <Button size="xs" variant="ghost" disabled={off} onPress={() => reload(target)}>
                {HANDBACK_LABELS.reload}
              </Button>
              <Button size="xs" variant="ghost" disabled={off} onPress={() => dismiss(target, handback.id)}>
                {HANDBACK_LABELS.forget}
              </Button>
            </Row>
          )
        }
        if (state.status === 'invalid') {
          return (
            <Callout key={handback.id} tone="warning" title={unreadableTitle(handback.actionTitle)}>
              <Stack gap="xs">
                <Text size="sm">{state.message}</Text>
                <Text size="sm" muted>
                  {HANDBACK_LABELS.invalidHint}
                </Text>
                <Row gap="sm">
                  <Button size="xs" variant="ghost" disabled={off} onPress={() => reload(target)}>
                    {HANDBACK_LABELS.reload}
                  </Button>
                  <Button size="xs" variant="ghost" disabled={off} onPress={() => dismiss(target, handback.id)}>
                    {HANDBACK_LABELS.dismiss}
                  </Button>
                </Row>
              </Stack>
            </Callout>
          )
        }
        const edited = slot.edits[handback.id]
        if (state.draft.kind === 'actionFiles' && target.kind === 'project' && edited?.kind === 'files') {
          return <FilesCard key={handback.id} target={target} handback={handback} draft={state.draft} edited={edited} off={off} onPublished={onPublished} />
        }
        return null
      })}
      <HandbackNotice slotKey={key} notice={slot.notice} />
    </Stack>
  )
}
