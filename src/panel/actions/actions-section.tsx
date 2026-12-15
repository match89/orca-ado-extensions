import { atom, Button, Callout, CodeView, Collapsible, IconButton, plugin, read, Row, set, Stack, Text, type OrcaNode } from 'orca'
import { ACTION_LABELS, actionNotice, agentLine, blockedLines, contextLine, placeLine, problemLines, problemsTitle } from '../../shared/action-flow'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionTarget } from '../../shared/actions'
import { START_LABELS, type StartNotice as Notice } from '../../shared/start-flow'
import type { WorkspaceRef } from '../../shared/work'
import { LONG_WAIT, messageOf } from '../state'
import { reloadHandbacks } from './handback-section'
import { slotKeyOf } from './slot-key'

type Listing = { status: 'loading' } | { status: 'ready'; listed: ActionList } | { status: 'failed'; message: string }

interface Slot {
  listing: Listing
  preview: ActionPreview | null
  notice: Notice | null
  busy: boolean
  problemsOpen: boolean
}

type OnCreated = (workspace: WorkspaceRef) => void

const EMPTY: Slot = { listing: { status: 'loading' }, preview: null, notice: null, busy: false, problemsOpen: false }

// One slot per object, so a reply for one object never lands on another. A work item keeps its
// slot when its target changes (a workspace appears), so the notice about that start stays.
const slots = atom<Record<string, Slot>>({})
const asked = new Map<string, { target: string; ticket: number }>()
// Tickets only grow, so a reply to an earlier target or an earlier panel run never matches a later ask.
let tickets = 0

function slotOf(key: string): Slot {
  return read(slots)[key] ?? EMPTY
}

function patch(key: string, change: Partial<Slot>): void {
  const all = read(slots)
  set(slots, { ...all, [key]: { ...(all[key] ?? EMPTY), ...change } })
}

/** Drops the remembered lists, so each object asks the worker again when it's shown next. */
export function forgetActions(kind?: ActionTarget['kind']): void {
  const kept = kind === undefined ? {} : Object.fromEntries(Object.entries(read(slots)).filter(([key]) => !key.startsWith(`${kind}:`)))
  for (const key of asked.keys()) if (!(key in kept)) asked.delete(key)
  set(slots, kept)
}

/** Forgets which objects were asked about; the next panel run starts with fresh state. */
export function forgetAsked(): void {
  asked.clear()
}

function loadWhenNew(target: ActionTarget): void {
  const full = targetKey(target)
  if (asked.get(slotKeyOf(target))?.target === full) return
  const key = slotKeyOf(target)
  asked.set(key, { target: full, ticket: 0 })
  void Promise.resolve().then(() => {
    if (read(slots)[key]?.preview) patch(key, { preview: null })
    return reload(target)
  })
}

async function reload(target: ActionTarget): Promise<void> {
  const key = slotKeyOf(target)
  const ticket = ++tickets
  asked.set(key, { target: targetKey(target), ticket })
  let listing: Listing
  try {
    listing = { status: 'ready', listed: await plugin.request('actions.list', { target }) }
  } catch (error) {
    listing = { status: 'failed', message: messageOf(error) }
  }
  if (asked.get(key)?.ticket === ticket) patch(key, { listing, ...(listing.status === 'ready' ? {} : { preview: null }) })
}

async function act(key: string, work: () => Promise<void>): Promise<void> {
  patch(key, { busy: true, notice: null })
  try {
    await work()
  } catch (error) {
    patch(key, { notice: { tone: 'danger', text: messageOf(error) } })
  } finally {
    patch(key, { busy: false })
  }
}

function press(target: ActionTarget, button: ActionButton, onCreated: OnCreated | undefined): Promise<void> {
  const key = slotKeyOf(target)
  if (button.confirm || button.warning !== null) {
    return act(key, async () => {
      const shown = await plugin.request('actions.preview', { target, key: button.key })
      if ('status' in shown) patch(key, { notice: { tone: shown.tone, text: shown.message } })
      else patch(key, { preview: shown })
    })
  }
  return run(target, button, false, onCreated)
}

function run(target: ActionTarget, action: { key: string; hash: string; title: string }, trust: boolean, onCreated: OnCreated | undefined): Promise<void> {
  const key = slotKeyOf(target)
  return act(key, async () => {
    const result = await plugin.request('actions.run', { target, key: action.key, hash: action.hash, ...(trust ? { trust } : {}) }, LONG_WAIT)
    patch(key, { preview: null, notice: actionNotice(action.title, result) })
    if ('workspace' in result && result.status !== 'sent') onCreated?.(result.workspace)
    if (trust || result.status !== 'sent') void reload(target)
    if (result.status !== 'refused') reloadHandbacks(target)
  })
}

async function show(key: string, workspace: WorkspaceRef): Promise<void> {
  try {
    await plugin.request('work.openWorkspace', { workspaceId: workspace.id })
  } catch (error) {
    patch(key, { notice: { tone: 'danger', text: messageOf(error) } })
  }
}

function Preview({ target, shown, disabled, onCreated }: { target: ActionTarget; shown: ActionPreview; disabled: boolean; onCreated: OnCreated | undefined }): OrcaNode {
  return (
    <Callout tone={shown.trusted ? 'neutral' : 'warning'} title={shown.title}>
      <Stack gap="xs">
        <Text size="sm">{agentLine(shown.agent, shown.agentName)}</Text>
        <Text size="sm" muted>
          {placeLine(shown.place, shown.also)}
        </Text>
        <Text size="sm" muted>
          {contextLine(shown.context)}
        </Text>
        {shown.warning ? <Text size="sm" tone="warning">{shown.warning}</Text> : null}
        <CodeView code={shown.prompt} language="markdown" label={ACTION_LABELS.prompt} wrap maxHeight="md" />
        {shown.trusted ? null : (
          <Text size="sm" muted>
            {ACTION_LABELS.trustNote}
          </Text>
        )}
        <Row gap="sm">
          <Button size="sm" disabled={disabled} onPress={() => run(target, shown, !shown.trusted, onCreated)}>
            {shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun}
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled} onPress={() => patch(slotKeyOf(target), { preview: null })}>
            {ACTION_LABELS.cancel}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function ActionNotice({ slotKey, shown }: { slotKey: string; shown: Notice | null }): OrcaNode {
  if (!shown) return null
  const { show: workspace } = shown
  if (!workspace) return <Callout tone={shown.tone}>{shown.text}</Callout>
  return (
    <Callout tone={shown.tone}>
      <Stack gap="xs">
        <Text size="sm">{shown.text}</Text>
        <Row gap="sm">
          <Button size="sm" variant="ghost" onPress={() => show(slotKey, workspace)}>
            {START_LABELS.show}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function Problems({ slotKey, listed, open }: { slotKey: string; listed: ActionList; open: boolean }): OrcaNode {
  if (listed.problems.length === 0) return null
  return (
    <Collapsible title={problemsTitle(listed.problems.length)} open={open} onChange={next => patch(slotKey, { problemsOpen: next })}>
      <Stack gap="xs">
        {problemLines(listed.problems).map(line => (
          <Text key={line} size="sm" muted>
            {line}
          </Text>
        ))}
      </Stack>
    </Collapsible>
  )
}

/**
 * The action buttons for one Azure DevOps object. Unless the user asked for them (`asked`),
 * renders nothing until the list arrives, and nothing when no action applies and no file has a problem.
 */
export function ActionsSection({ target, disabled = false, asked = false, onCreated }: { target: ActionTarget; disabled?: boolean; asked?: boolean; onCreated?: OnCreated }): OrcaNode {
  loadWhenNew(target)
  const key = slotKeyOf(target)
  const slot = slotOf(key)
  const state = slot.listing
  if (state.status === 'loading') return asked ? <Text size="sm" muted>{ACTION_LABELS.loading}</Text> : null
  if (state.status === 'failed') return <Callout tone="warning">{state.message}</Callout>
  const { listed } = state
  if (listed.actions.length === 0 && listed.problems.length === 0) {
    if (!asked) return null
    return (
      <Row gap="xs" align="center">
        <Text size="sm" muted>
          {ACTION_LABELS.none}
        </Text>
        <IconButton icon="refresh" label={ACTION_LABELS.reload} size="xs" variant="ghost" onPress={() => reload(target)} />
      </Row>
    )
  }
  const off = disabled || slot.busy
  const shown = slot.preview
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center">
        <Text size="sm" muted>
          {ACTION_LABELS.heading}
        </Text>
        <IconButton icon="refresh" label={ACTION_LABELS.reload} size="xs" variant="ghost" disabled={off} onPress={() => reload(target)} />
      </Row>
      {listed.actions.length > 0 ? (
        <Row gap="sm" wrap>
          {listed.actions.map(button => (
            <Button
              key={button.key}
              size="sm"
              variant="outline"
              tooltip={button.blocked ?? (button.source === 'user' ? ACTION_LABELS.userAction : undefined)}
              disabled={off || shown !== null || button.blocked !== null}
              onPress={() => press(target, button, onCreated)}
            >
              {button.title}
            </Button>
          ))}
        </Row>
      ) : null}
      {blockedLines(listed.actions).map(line => (
        <Text key={line} size="sm" muted>
          {line}
        </Text>
      ))}
      {shown ? <Preview target={target} shown={shown} disabled={off} onCreated={onCreated} /> : null}
      <ActionNotice slotKey={key} shown={slot.notice} />
      <Problems slotKey={key} listed={listed} open={slot.problemsOpen} />
    </Stack>
  )
}
