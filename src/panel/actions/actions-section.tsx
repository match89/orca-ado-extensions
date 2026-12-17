import { atom, Button, Callout, CodeView, Collapsible, IconButton, Input, plugin, read, Row, Select, set, Stack, Text, Textarea, type OrcaNode } from 'orca'
import {
  ACTION_LABELS,
  actionNotice,
  agentLine,
  blockedLines,
  buttonHint,
  contextLine,
  customOf,
  draftOf,
  editDraft,
  EFFORT_DEFAULT,
  effortHint,
  effortOptions,
  fileDraftOf,
  modelOptions,
  modelPicked,
  placeLine,
  problemLines,
  problemsTitle,
  WORKSPACE_LABELS,
  type ActionDraft,
  type DraftChange
} from '../../shared/action-flow'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionTarget, type ActionWorkspace } from '../../shared/actions'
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
  customizing: boolean
  /** The Customize form; typing edits it in place, so the panel doesn't repaint per key. */
  draft: ActionDraft | null
}

type OnCreated = (workspace: WorkspaceRef) => void

const EMPTY: Slot = { listing: { status: 'loading' }, preview: null, notice: null, busy: false, problemsOpen: false, customizing: false, draft: null }
const CLOSED = { preview: null, customizing: false, draft: null } as const
// Select refuses an empty option value, so "no value" needs a stand-in no input value takes.
const NO_VALUE = '\u0000none'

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
    if (read(slots)[key]?.preview) patch(key, CLOSED)
    return reload(target)
  })
}

async function reload(target: ActionTarget, fresh = false): Promise<void> {
  const key = slotKeyOf(target)
  const ticket = ++tickets
  asked.set(key, { target: targetKey(target), ticket })
  let listing: Listing
  try {
    listing = { status: 'ready', listed: await plugin.request('actions.list', { target, ...(fresh ? { fresh } : {}) }) }
  } catch (error) {
    listing = { status: 'failed', message: messageOf(error) }
  }
  if (asked.get(key)?.ticket === ticket) patch(key, { listing, ...(listing.status === 'ready' ? {} : CLOSED) })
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
  if (button.needsInput) return open(target, button, true)
  if (!button.confirm && button.warning === null) return run(target, button, false, onCreated)
  return open(target, button, false)
}

function open(target: ActionTarget, button: ActionButton, customizing: boolean): Promise<void> {
  const key = slotKeyOf(target)
  return act(key, async () => {
    const shown = await plugin.request('actions.preview', { target, key: button.key })
    if ('status' in shown) patch(key, { notice: { tone: shown.tone, text: shown.message } })
    else patch(key, { preview: shown, customizing, draft: draftOf(shown) })
  })
}

/** Previews again with the form's values, keeping the text the user typed. */
function again(target: ActionTarget, draft: ActionDraft): Promise<void> {
  const key = slotKeyOf(target)
  return act(key, async () => {
    const { preview } = slotOf(key)
    if (!preview) return
    const custom = customOf(draft, preview.customize)
    const shown = await plugin.request('actions.preview', { target, key: preview.key, custom })
    if ('status' in shown) patch(key, { notice: { tone: shown.tone, text: shown.message }, draft: { ...draft } })
    else patch(key, { preview: shown, draft: draftOf(shown, draft) })
  })
}

function run(target: ActionTarget, action: { key: string; hash: string; title: string }, trust: boolean, onCreated: OnCreated | undefined): Promise<void> {
  const key = slotKeyOf(target)
  return act(key, async () => {
    const { preview, draft, customizing } = slotOf(key)
    const custom = customizing && draft && preview?.key === action.key ? customOf(draft, preview.customize) : undefined
    const result = await plugin.request('actions.run', { target, key: action.key, hash: action.hash, ...(trust ? { trust } : {}), ...(custom ? { custom } : {}) }, LONG_WAIT)
    const notice = actionNotice(action.title, result)
    patch(key, result.status === 'refused' && slotOf(key).preview ? { notice } : { ...CLOSED, notice })
    if ('workspace' in result && result.status !== 'sent') onCreated?.(result.workspace)
    if (trust || custom || result.status !== 'sent') void reload(target)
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

function Customize({ target, shown, draft, disabled }: { target: ActionTarget; shown: ActionPreview; draft: ActionDraft; disabled: boolean }): OrcaNode {
  const { customize } = shown
  const edit = (change: DraftChange) => editDraft(draft, change)
  const hint = (text: string, known: readonly string[]) => (known.length > 0 ? `${text} ${ACTION_LABELS.known(known)}` : text)
  const options = (values: readonly string[], label: (value: string) => string) => [...new Set(values)].map(value => ({ value, label: label(value) }))
  const agents = customize.agents[draft.cli] ?? []
  const efforts = draft.modelTyped ? null : effortOptions(customize, draft)
  const levelHint = effortHint(customize, draft)
  return (
    <Stack gap="xs">
      <Select
        label={ACTION_LABELS.cli}
        value={draft.cli}
        options={options([draft.cli, ...customize.clis], each => each)}
        disabled={disabled}
        onChange={value => {
          edit({ field: 'cli', value })
          void again(target, draft)
        }}
      />
      <Select
        label={ACTION_LABELS.model}
        value={modelPicked(draft)}
        options={modelOptions(customize, draft)}
        disabled={disabled}
        onChange={value => {
          edit({ field: 'pickModel', value, models: customize.models })
          patch(slotKeyOf(target), { draft: { ...draft } })
        }}
      />
      {draft.modelTyped ? (
        <>
          <Input label={ACTION_LABELS.modelTyped} value={draft.model} disabled={disabled} onChange={value => edit({ field: 'model', value })} />
          <Text size="sm" muted>
            {ACTION_LABELS.modelTypedHint}
          </Text>
        </>
      ) : null}
      {efforts ? (
        <Select
          label={ACTION_LABELS.effort}
          value={draft.effort || EFFORT_DEFAULT}
          options={efforts}
          disabled={disabled}
          onChange={value => {
            edit({ field: 'effort', value })
            patch(slotKeyOf(target), { draft: { ...draft } })
          }}
        />
      ) : null}
      {efforts && levelHint ? (
        <Text size="sm" muted>
          {levelHint}
        </Text>
      ) : null}
      <Input label={ACTION_LABELS.agentName} value={draft.agentName} disabled={disabled} onChange={value => edit({ field: 'agentName', value })} />
      <Text size="sm" muted>
        {hint(ACTION_LABELS.agentHint, agents)}
      </Text>
      {customize.workspaces.length > 1 ? (
        <Select
          label={ACTION_LABELS.workspace}
          value={draft.workspace}
          options={options([draft.workspace, ...customize.workspaces], each => WORKSPACE_LABELS[each as ActionWorkspace] ?? each)}
          disabled={disabled}
          onChange={value => {
            edit({ field: 'workspace', value })
            void again(target, draft)
          }}
        />
      ) : null}
      {customize.branch !== null ? <Input label={ACTION_LABELS.branch} value={draft.branch} disabled={disabled} onChange={value => edit({ field: 'branch', value })} /> : null}
      {customize.inputDefs.map(input => {
        const label = input.required ? `${input.title} *` : input.title
        const value = draft.inputs[input.name] ?? ''
        const change = (next: string) => edit({ field: 'input', name: input.name, value: next === NO_VALUE ? '' : next })
        if (!input.options) return <Textarea key={input.name} label={label} value={value} rows={2} disabled={disabled} onChange={change} />
        const choices = options(input.required ? input.options.filter(Boolean) : [NO_VALUE, ...input.options.filter(Boolean)], each => (each === NO_VALUE ? ACTION_LABELS.noValue : each))
        return <Select key={input.name} label={label} value={value || (input.required ? undefined : NO_VALUE)} placeholder={ACTION_LABELS.noValue} options={choices} disabled={disabled} onChange={change} />
      })}
      <Textarea label={ACTION_LABELS.extra} value={draft.extra} rows={3} disabled={disabled} onChange={value => edit({ field: 'extra', value })} />
      <Text size="sm" muted>
        {ACTION_LABELS.extraHint}
      </Text>
      <Textarea label={ACTION_LABELS.prompt} value={draft.prompt} rows={10} disabled={disabled} onChange={value => edit({ field: 'prompt', value })} />
      {draft.promptEdited ? (
        <Text size="sm" muted>
          {ACTION_LABELS.editedPrompt}
        </Text>
      ) : null}
      <Row gap="sm" wrap>
        <Button size="sm" variant="outline" disabled={disabled} onPress={() => again(target, draft)}>
          {ACTION_LABELS.update}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onPress={() => again(target, fileDraftOf(shown))}>
          {ACTION_LABELS.resetFile}
        </Button>
      </Row>
    </Stack>
  )
}

function Preview({ target, slot, shown, disabled, onCreated }: { target: ActionTarget; slot: Slot; shown: ActionPreview; disabled: boolean; onCreated: OnCreated | undefined }): OrcaNode {
  const key = slotKeyOf(target)
  const { customizing, draft } = slot
  const missing = shown.customize.missing.length > 0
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
        {customizing && draft ? (
          <Customize target={target} shown={shown} draft={draft} disabled={disabled} />
        ) : (
          <CodeView code={shown.prompt} language="markdown" label={ACTION_LABELS.prompt} wrap maxHeight="md" />
        )}
        {missing ? (
          <Text size="sm" tone="warning">
            {ACTION_LABELS.needsInput}
          </Text>
        ) : null}
        {shown.trusted ? null : (
          <Text size="sm" muted>
            {ACTION_LABELS.trustNote}
          </Text>
        )}
        <Row gap="sm" wrap>
          <Button size="sm" disabled={disabled || missing} onPress={() => run(target, shown, !shown.trusted, onCreated)}>
            {shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun}
          </Button>
          <Button size="sm" variant="outline" icon="settings" disabled={disabled} onPress={() => patch(key, { customizing: !customizing, draft: draft ?? draftOf(shown) })}>
            {customizing ? ACTION_LABELS.hideCustomize : ACTION_LABELS.customize}
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled} onPress={() => patch(key, CLOSED)}>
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
        <IconButton icon="refresh" label={ACTION_LABELS.reload} size="xs" variant="ghost" onPress={() => reload(target, true)} />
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
        <IconButton icon="refresh" label={ACTION_LABELS.reload} size="xs" variant="ghost" disabled={off} onPress={() => reload(target, true)} />
      </Row>
      {listed.actions.length > 0 ? (
        <Row gap="sm" wrap>
          {listed.actions.map(button => {
            const locked = off || shown !== null || button.blocked !== null
            return (
              <Row key={button.key} gap="none" align="center">
                <Button size="sm" variant="outline" tooltip={buttonHint(button, button.blocked) ?? undefined} disabled={locked} onPress={() => press(target, button, onCreated)}>
                  {button.choices ? `${button.title} •` : button.title}
                </Button>
                <IconButton icon="settings" label={ACTION_LABELS.customizeAction(button.title)} size="sm" variant="ghost" disabled={locked} onPress={() => open(target, button, true)} />
              </Row>
            )
          })}
        </Row>
      ) : null}
      {blockedLines(listed.actions).map(line => (
        <Text key={line} size="sm" muted>
          {line}
        </Text>
      ))}
      {shown ? <Preview target={target} slot={slot} shown={shown} disabled={off} onCreated={onCreated} /> : null}
      <ActionNotice slotKey={key} shown={slot.notice} />
      <Problems slotKey={key} listed={listed} open={slot.problemsOpen} />
    </Stack>
  )
}
