import { atom, Button, Callout, Checkbox, Input, plugin, read, Row, Select, set, shell, Stack, Text, Textarea, type OrcaNode } from 'orca'
import {
  filesDraftTitle,
  fromWorkspace,
  HANDBACK_LABELS,
  linksLine,
  prDraftTitle,
  publishLabel,
  reviewTitle,
  spotOf,
  suggestedVote,
  unreadableTitle,
  waitingLine
} from '../../shared/action-flow'
import type { ActionSource } from '../../shared/actions'
import { SUMMARY_INDEX, type Handback, type HandbackResult, type HandbackTarget, type ItemTarget, type PrDraft, type PrTarget, type ReviewDraft } from '../../shared/handback'
import { OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import { MAX_REVIEW_COMMENT, VOTE_BUTTON, type VoteChoice } from '../../shared/reviews'
import type { ActionFilesDraft, ProjectTarget } from '../../shared/setup'
import { LONG_WAIT, messageOf } from '../state'
import { slotKeyOf } from './slot-key'

type Listing = { status: 'loading' } | { status: 'ready'; list: Handback[] } | { status: 'failed'; message: string }

interface ReviewEdit { kind: 'review'; hash: string; summaryOn: boolean; summary: string; on: boolean[]; texts: string[] }
interface PrEdit { kind: 'pr'; hash: string; title: string; description: string; target: string; draft: boolean }
interface FilesEdit { kind: 'files'; hash: string; files: { name: string; source: ActionSource; text: string }[] }
type Edit = ReviewEdit | PrEdit | FilesEdit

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

// What the user typed survives a reload while the draft itself is unchanged.
function editsOf(list: Handback[], kept: Record<string, Edit>): Record<string, Edit> {
  const edits: Record<string, Edit> = {}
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
    } else {
      edits[handback.id] = { kind: 'pr', hash, title: draft.title, description: draft.description, target: draft.targetBranch ?? handback.defaultTarget ?? '', draft: draft.draft }
    }
  }
  return edits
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

function publish(target: PrTarget, handback: Handback, edited: ReviewEdit, after: (() => void) | undefined): Promise<void> {
  const posted = handback.state.status === 'ready' ? handback.state.posted : []
  const summaryOn = edited.summaryOn || posted.includes(SUMMARY_INDEX)
  return act(target, async () => {
    const result = await plugin.request(
      'actions.publishReview',
      {
        target,
        id: handback.id,
        hash: edited.hash,
        summary: summaryOn ? edited.summary : null,
        comments: edited.texts.flatMap((text, index) => (edited.on[index] || posted.includes(index) ? [{ index, text }] : []))
      },
      LONG_WAIT
    )
    if (result.status !== 'refused') after?.()
    return result
  })
}

function createPr(target: ItemTarget, handback: Handback, edited: PrEdit): Promise<void> {
  return act(target, () =>
    plugin.request(
      'actions.createPr',
      { target, id: handback.id, hash: edited.hash, title: edited.title, description: edited.description, targetBranch: edited.target, draft: edited.draft },
      LONG_WAIT
    )
  )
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

function ReviewCard({ target, handback, draft, edited, off, onVote, onPublished }: {
  target: PrTarget
  handback: Handback
  draft: ReviewDraft
  edited: ReviewEdit
  off: boolean
  onVote?: (vote: VoteChoice) => void
  onPublished?: () => void
}): OrcaNode {
  const key = slotKeyOf(target)
  const posted = handback.state.status === 'ready' ? handback.state.posted : []
  const change = (next: (current: ReviewEdit) => ReviewEdit) => edit<ReviewEdit>(key, handback.id, next)
  const summaryPosted = posted.includes(SUMMARY_INDEX)
  const count = (edited.summaryOn && !summaryPosted ? 1 : 0) + edited.on.filter((on, index) => on && !posted.includes(index)).length
  const tooLong = (edited.summaryOn && edited.summary.length > MAX_REVIEW_COMMENT) || edited.texts.some((text, index) => edited.on[index] && text.length > MAX_REVIEW_COMMENT)
  return (
    <Callout tone="accent" title={reviewTitle(handback.actionTitle)}>
      <Stack gap="sm">
        <Text size="sm" muted>
          {fromWorkspace(handback.workspace.name)}
        </Text>
        {draft.summary !== null ? (
          <Stack gap="xs">
            <Checkbox
              label={HANDBACK_LABELS.summary}
              description={summaryPosted ? HANDBACK_LABELS.posted : undefined}
              checked={edited.summaryOn || summaryPosted}
              disabled={off || summaryPosted}
              onChange={on => change(current => ({ ...current, summaryOn: on }))}
            />
            <Textarea
              label={HANDBACK_LABELS.summary}
              labelHidden
              rows={4}
              value={edited.summary}
              disabled={off || summaryPosted}
              onChange={value => change(current => ({ ...current, summary: value }))}
            />
          </Stack>
        ) : null}
        {draft.vote !== null ? (
          <Row gap="sm" align="center" wrap>
            <Text size="sm">{suggestedVote(VOTE_BUTTON[draft.vote])}</Text>
            {onVote ? (
              <Button size="xs" variant="outline" disabled={off} onPress={() => onVote(draft.vote as VoteChoice)}>
                {HANDBACK_LABELS.applyVote}
              </Button>
            ) : null}
          </Row>
        ) : null}
        {draft.comments.map((comment, index) => {
          const done = posted.includes(index)
          return (
            <Stack key={`${index}`} gap="xs">
              <Checkbox
                label={spotOf(comment)}
                description={done ? HANDBACK_LABELS.posted : undefined}
                checked={done || edited.on[index]}
                disabled={off || done}
                onChange={on => change(current => ({ ...current, on: current.on.map((was, at) => (at === index ? on : was)) }))}
              />
              <Textarea
                label={spotOf(comment)}
                labelHidden
                rows={3}
                value={edited.texts[index]}
                disabled={off || done}
                onChange={value => change(current => ({ ...current, texts: current.texts.map((was, at) => (at === index ? value : was)) }))}
              />
            </Stack>
          )
        })}
        <Row gap="sm">
          <Button size="sm" disabled={off || count === 0 || tooLong} onPress={() => publish(target, handback, edited, onPublished)}>
            {publishLabel(count)}
          </Button>
          <Button size="sm" variant="ghost" disabled={off} onPress={() => dismiss(target, handback.id)}>
            {HANDBACK_LABELS.dismiss}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function PrCard({ target, handback, draft, edited, off }: { target: ItemTarget; handback: Handback; draft: PrDraft; edited: PrEdit; off: boolean }): OrcaNode {
  const key = slotKeyOf(target)
  const change = (next: (current: PrEdit) => PrEdit) => edit<PrEdit>(key, handback.id, next)
  const ready = edited.title.trim() !== '' && edited.target.trim() !== ''
  return (
    <Callout tone="accent" title={prDraftTitle(handback.actionTitle)}>
      <Stack gap="sm">
        <Text size="sm" muted>
          {fromWorkspace(handback.workspace.name)}
        </Text>
        <Input label={HANDBACK_LABELS.title} value={edited.title} maxLength={400} disabled={off} onChange={value => change(current => ({ ...current, title: value }))} />
        <Textarea
          label={HANDBACK_LABELS.description}
          rows={8}
          maxLength={4000}
          value={edited.description}
          disabled={off}
          onChange={value => change(current => ({ ...current, description: value }))}
        />
        <Input label={HANDBACK_LABELS.target} placeholder="main" value={edited.target} disabled={off} onChange={value => change(current => ({ ...current, target: value }))} />
        <Checkbox label={HANDBACK_LABELS.draft} checked={edited.draft} disabled={off} onChange={on => change(current => ({ ...current, draft: on }))} />
        <Text size="sm" muted>
          {linksLine([...new Set([target.id, ...draft.workItems])])}
        </Text>
        <Row gap="sm">
          <Button size="sm" disabled={off || !ready} onPress={() => createPr(target, handback, edited)}>
            {HANDBACK_LABELS.create}
          </Button>
          <Button size="sm" variant="ghost" disabled={off} onPress={() => dismiss(target, handback.id)}>
            {HANDBACK_LABELS.dismiss}
          </Button>
        </Row>
      </Stack>
    </Callout>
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
export function HandbackSection({ target, disabled = false, onVote, onPublished }: {
  target: HandbackTarget
  disabled?: boolean
  onVote?: (vote: VoteChoice) => void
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
        if (state.draft.kind === 'reviewComments' && target.kind === 'pullRequest' && edited?.kind === 'review') {
          return <ReviewCard key={handback.id} target={target} handback={handback} draft={state.draft} edited={edited} off={off} onVote={onVote} onPublished={onPublished} />
        }
        if (state.draft.kind === 'pullRequestDraft' && target.kind === 'workItem' && edited?.kind === 'pr') {
          return <PrCard key={handback.id} target={target} handback={handback} draft={state.draft} edited={edited} off={off} />
        }
        if (state.draft.kind === 'actionFiles' && target.kind === 'project' && edited?.kind === 'files') {
          return <FilesCard key={handback.id} target={target} handback={handback} draft={state.draft} edited={edited} off={off} onPublished={onPublished} />
        }
        return null
      })}
      <HandbackNotice slotKey={key} notice={slot.notice} />
    </Stack>
  )
}
