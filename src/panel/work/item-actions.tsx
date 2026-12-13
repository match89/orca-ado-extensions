import { atom, Button, Callout, CodeView, Collapsible, plugin, read, Row, set, Stack, Text, type OrcaNode } from 'orca'
import {
  ACTION_LABELS,
  actionNotice,
  agentLine,
  blockedBy,
  contextLine,
  problemLines,
  problemsTitle,
  type ActionPlace
} from '../../shared/action-flow'
import type { ActionButton, ActionPreview, ItemActionInput, ItemActions } from '../../shared/actions'
import { START_LABELS, type StartNotice as Notice } from '../../shared/start-flow'
import type { WorkspaceRef } from '../../shared/work'
import { LONG_WAIT, messageOf } from '../state'
import { openItem } from './state'

type Listing = { status: 'loading' } | { status: 'ready'; listed: ItemActions } | { status: 'failed'; message: string }

const listing = atom<Listing>({ status: 'loading' })
const preview = atom<ActionPreview | null>(null)
const notice = atom<Notice | null>(null)
const busy = atom(false)
const problemsOpen = atom(false)
let place: ActionPlace | null = null
let asked = ''

const isOpen = (org: string, id: number): boolean => {
  const open = read(openItem)
  return open?.org === org && open.id === id
}

const inputOf = (org: string, id: number): ItemActionInput => (place?.repo !== undefined && !place.hasWorkspace ? { org, id, repo: place.repo } : { org, id })

export function resetActions(): void {
  place = null
  asked = ''
  set(listing, { status: 'loading' })
  set(preview, null)
  set(notice, null)
  set(busy, false)
}

/** The Start section calls this whenever the item's workspace or picked repo becomes known or changes. */
export function placeActions(org: string, id: number, next: ActionPlace): void {
  place = next
  const key = `${org}:${id}:${next.hasWorkspace}:${next.repo ?? ''}`
  if (key === asked) return
  asked = key
  set(preview, null)
  void loadActions(org, id, key)
}

async function loadActions(org: string, id: number, key: string): Promise<void> {
  let next: Listing
  try {
    next = { status: 'ready', listed: await plugin.request('work.actions', inputOf(org, id)) }
  } catch (error) {
    next = { status: 'failed', message: messageOf(error) }
  }
  if (isOpen(org, id) && asked === key) set(listing, next)
}

function reloadActions(org: string, id: number): void {
  asked = ''
  if (place) placeActions(org, id, place)
}

async function act(org: string, id: number, work: () => Promise<void>): Promise<void> {
  set(busy, true)
  set(notice, null)
  try {
    await work()
  } catch (error) {
    if (isOpen(org, id)) set(notice, { tone: 'danger', text: messageOf(error) })
  } finally {
    if (isOpen(org, id)) set(busy, false)
  }
}

function press(org: string, id: number, button: ActionButton, onCreated: (workspace: WorkspaceRef) => void): Promise<void> {
  if (button.confirm || button.warning !== null) {
    return act(org, id, async () => {
      const shown = await plugin.request('work.previewAction', { ...inputOf(org, id), key: button.key })
      if (!isOpen(org, id)) return
      if ('status' in shown) set(notice, { tone: shown.tone, text: shown.message })
      else set(preview, shown)
    })
  }
  return run(org, id, button, false, onCreated)
}

function run(
  org: string,
  id: number,
  target: { key: string; hash: string; title: string },
  trust: boolean,
  onCreated: (workspace: WorkspaceRef) => void
): Promise<void> {
  return act(org, id, async () => {
    const result = await plugin.request('work.runAction', { ...inputOf(org, id), key: target.key, hash: target.hash, ...(trust ? { trust } : {}) }, LONG_WAIT)
    if (!isOpen(org, id)) return
    set(preview, null)
    set(notice, actionNotice(target.title, result))
    if ('workspace' in result && result.status !== 'sent') onCreated(result.workspace)
    else if (trust || result.status === 'refused') reloadActions(org, id)
  })
}

async function show(org: string, id: number, workspace: WorkspaceRef): Promise<void> {
  try {
    await plugin.request('work.openWorkspace', { workspaceId: workspace.id })
  } catch (error) {
    if (isOpen(org, id)) set(notice, { tone: 'danger', text: messageOf(error) })
  }
}

function Preview({ org, id, shown, disabled, onCreated }: { org: string; id: number; shown: ActionPreview; disabled: boolean; onCreated: (workspace: WorkspaceRef) => void }): OrcaNode {
  return (
    <Callout tone={shown.trusted ? 'neutral' : 'warning'} title={shown.title}>
      <Stack gap="xs">
        <Text size="sm">{agentLine(shown.agent, shown.agentName)}</Text>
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
          <Button size="sm" disabled={disabled} onPress={() => run(org, id, shown, !shown.trusted, onCreated)}>
            {shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun}
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled} onPress={() => set(preview, null)}>
            {ACTION_LABELS.cancel}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function ActionNotice({ org, id }: { org: string; id: number }): OrcaNode {
  const shown = read(notice)
  if (!shown) return null
  const { show: target } = shown
  if (!target) return <Callout tone={shown.tone}>{shown.text}</Callout>
  return (
    <Callout tone={shown.tone}>
      <Stack gap="xs">
        <Text size="sm">{shown.text}</Text>
        <Row gap="sm">
          <Button size="sm" variant="ghost" onPress={() => show(org, id, target)}>
            {START_LABELS.show}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function Problems({ listed }: { listed: ItemActions }): OrcaNode {
  if (listed.problems.length === 0) return null
  return (
    <Collapsible title={problemsTitle(listed.problems.length)} open={read(problemsOpen)} onChange={open => set(problemsOpen, open)}>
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

export function ActionsSection({ org, id, disabled, onCreated }: { org: string; id: number; disabled: boolean; onCreated: (workspace: WorkspaceRef) => void }): OrcaNode {
  const state = read(listing)
  if (state.status === 'loading' || !place) return null
  if (state.status === 'failed') return <Callout tone="warning">{state.message}</Callout>
  const { listed } = state
  if (listed.actions.length === 0 && listed.problems.length === 0) return null
  const off = disabled || read(busy)
  const shown = read(preview)
  const current = place
  const blocked = new Set(listed.actions.map(button => blockedBy(button, current)).filter(reason => reason !== null))
  return (
    <Stack gap="xs">
      <Text size="sm" muted>
        {ACTION_LABELS.heading}
      </Text>
      {listed.actions.length > 0 ? (
        <Row gap="sm" wrap>
          {listed.actions.map(button => (
            <Button
              key={button.key}
              size="sm"
              variant="outline"
              tooltip={button.source === 'user' ? ACTION_LABELS.userAction : undefined}
              disabled={off || shown !== null || blockedBy(button, current) !== null}
              onPress={() => press(org, id, button, onCreated)}
            >
              {button.title}
            </Button>
          ))}
        </Row>
      ) : null}
      {blocked.has('repo') ? (
        <Text size="sm" muted>
          {ACTION_LABELS.needsRepo}
        </Text>
      ) : null}
      {blocked.has('workspace') ? (
        <Text size="sm" muted>
          {ACTION_LABELS.needsWorkspace}
        </Text>
      ) : null}
      {shown ? <Preview org={org} id={id} shown={shown} disabled={off} onCreated={onCreated} /> : null}
      <ActionNotice org={org} id={id} />
      <Problems listed={listed} />
    </Stack>
  )
}
