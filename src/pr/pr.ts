import type { EditorDocument } from 'orca/frame'
import { sameArm } from '../shared/work'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import type { ChangedFile, CompleteOptions, CompleteResult, DiffFocus, FileDiff, PrCommits, PrContext, PrReview, PrStats, ReviewKey, ReviewResult, ReviewThread, VoteChoice } from '../shared/reviews'
import { actionHandlersOf, createItemActions, type ItemActions } from '../board/item-actions'
import { itemRequests } from '../board/item-requests'
import type { PrTarget, PublishReviewInput } from '../shared/handback'
import { LONG_WAIT as ACTION_WAIT } from '../shared/start-flow'
import { actionsBar, canCancelAutoComplete, canComplete, votesOff, writing, type ActionKind } from './actions-bar'
import { actionsCard } from './actions-view'
import { agentReviewCard, createPrHandback, type HandbackHandlers, type PrHandback, type ReviewChange } from './handback-view'
import { checksCard, checksChip, commitsSection, workItemsCard, type CheckActions, type ContextHandlers, type Loaded } from './context-view'
import { createFilesView, DEFAULT_CONTEXT, orderedFiles, WHOLE_FILE, type DiffMode, type DiffState, type Reveal } from './files-view'
import { parseDiff } from './diff-model'
import { normalPath, walkthroughSection, type WalkHandlers } from './walkthrough-view'
import type { WalkthroughHunk, WalkthroughState } from '../shared/walkthrough'
import { keyAction } from './keys'
import { parsePrRef } from './ref'
import { createPrMemory, memoKey, recallAlsoRun, rememberAlsoRun, type PrMemo, type Section } from './tab-memory'
import { canWrite, runCard, runWithSavedInstall, writerSent, type RunHandlers, type RunModel } from './run-view'
import { foldersOf } from './tree'
import { createShareSheet } from './share-sheet'
import { commentsSection, composer, GENERAL_SLOT, keepingFocus, lineSlot, threadSlot, type CommentTarget, type ThreadHandlers } from './threads-view'
import { bannerNode, card, el, header, overview, sectionBar, type InlineEdit, type Tone } from './view'
import { isViewed, toggleViewed } from './viewed'
import { canEdit, COMPLETE_DIALOG, COMPLETE_FIRST_FIELD, completeBlocked, completeDialog, descriptionEditor, draftOf, editPencil, INLINE_EDITOR, titleEditor, type CompleteDraft, type EditField, type EditHandlers, type Edits } from './writes-view'
import { IDLE } from '../shared/run'

interface State {
  ref: ReviewKey
  review: PrReview | null
  loading: boolean
  failure: string | null
  section: Section
  banner: { text: string; tone: Tone } | null
  /** The section the tab showed last time, until it is read. */
  recalled: boolean
  filter: string
  /** The file open in Files; the remembered one may not be in the pull request any more. */
  file: string | null
  collapsed: Set<string>
  viewed: Record<string, string>
  mode: DiffMode
  /** Files shown with more unchanged lines, until the tab is reopened. */
  expanded: Map<string, { context: number; focus: DiffFocus | null }>
  stats: PrStats | null
  /** The load the stats were asked for, so each load asks once. */
  statsFor: number | null
  drafts: Map<string, string>
  /** Comment writes by box: running, or how the last one went when it failed. */
  writes: Map<string, { busy: boolean; result: ReviewResult | null }>
  composer: { path: string; line: number | null } | null
  reveal: Reveal | null
  commentsVersion: number
  /** Work items and checks, and the load they were read for. */
  context: Loaded<PrContext> | null
  contextFor: number | null
  /** Checks whose re-queue is running, by evaluation id. */
  requeuing: Set<string>
  commits: Loaded<PrCommits> | null
  commitsFor: number | null
  busy: Set<ActionKind>
  /** The open Complete dialog, with the source commit and values it was opened with. */
  complete: CompleteState | null
  /** Set while Azure DevOps is still merging after Complete; the tab reads again until it's done. */
  completing: boolean
  confirmingReject: boolean
  confirmingCancelAutoComplete: boolean
  /** The title and description editors, while open. */
  edits: Edits
  armed: { message: string } | null
  resolvedOpen: boolean | null
  /** Work items whose details the user unfolded. */
  openItems: Set<number>
  /** The Run card, and the load its plan was read for. */
  run: RunModel
  runFor: number | null
  /** The Walkthrough section, and the load its state was read for. */
  walk: WalkState
  walkFor: number | null
  /** The diffs step hunks show, by path and revision. */
  walkDiffs: Map<string, Loaded<FileDiff>>
  /** The custom actions and the Agent review drafts; each keeps its own state across repaints. */
  actions?: ItemActions
  handback?: PrHandback
}

interface CompleteState {
  options: Loaded<CompleteOptions>
  draft: CompleteDraft
  /** The commit the tab showed when the dialog opened; Complete merges only that one. */
  sourceCommit: string | null
}

interface WalkState {
  read: Loaded<WalkthroughState> | null
  busy: boolean
  open: Set<number>
  saving: Map<number, boolean>
  current: number | null
  /** Bumped by every read and start, so an older read that answers late is dropped. */
  seq: number
  alsoRun: boolean
}

const READ_FAILED = "Couldn't read this pull request file."
const NOT_A_PR = "This file doesn't name an Azure DevOps pull request."
const EDITOR_ONLY = 'This view opens only as the Azure DevOps pull request editor.'
const LONG_WAIT = { timeoutMs: 60_000 }
const STALE_MS = 60_000
const BANNER_MS = 4_000
const COMPLETING_EVERY_MS = 3_000
const COMPLETING_READS = 10

const root = document.getElementById('app') as HTMLElement
const chrome = el('div', 'chrome')
const body = el('main', 'body')
body.setAttribute('role', 'tabpanel')
const memory = createPrMemory(orca.storage, { now: Date.now })
/** The saved "Also run it" choice, the same for every pull request. */
let alsoRunChoice = false
void recallAlsoRun(orca.storage).then(on => {
  alsoRunChoice = on
  if (!state) return
  state.walk.alsoRun = on
  paint()
})
/** Diffs by path and revision, so a refresh refetches only the files a push changed. */
const diffs = new Map<string, FileDiff>()
const diffFailures = new Map<string, string>()
const diffsLoading = new Set<string>()
const filesView = createFilesView({
  select: path => selectFile(path),
  filter: text => {
    if (!state) return
    state.filter = text
    paint()
  },
  toggleFolder: path => {
    if (!state) return
    if (!state.collapsed.delete(path)) state.collapsed.add(path)
    paint()
  },
  toggleViewed: path => toggleViewedOf(path),
  retry: path => {
    const file = state?.review?.files.find(item => item.path === path)
    if (!file) return
    diffFailures.delete(diffKey(file))
    paint()
  },
  setMode: mode => {
    if (!state || state.mode === mode) return
    state.mode = mode
    rememberMemo(state)
    paint()
  },
  threads: threadHandlers(),
  openComposer: (path, line) => {
    if (!state) return
    state.composer = { path, line }
    state.commentsVersion += 1
    paint()
    body.querySelector<HTMLElement>('.composer textarea')?.focus()
  },
  closeComposer: () => {
    if (!state?.composer) return
    state.composer = null
    state.commentsVersion += 1
    paint()
  },
  revealed: () => {
    if (state) state.reveal = null
  },
  expand: (path, context, focus) => {
    if (!state) return
    if (context <= DEFAULT_CONTEXT) state.expanded.delete(path)
    else state.expanded.set(path, { context, focus })
    paint()
  }
})

let state: State | null = null
let shownText: string | null = null
let loads = 0
let bannerTimer: ReturnType<typeof setTimeout> | null = null
let armTimer: ReturnType<typeof setTimeout> | null = null

const shareSheet = createShareSheet({
  prefs: org => orca.plugin.request('share.prefs', { org, kind: 'pr' }),
  people: (org, query, groups) => orca.plugin.request('share.people', { org, query, groups }),
  send: request => orca.plugin.request('share.send', request, LONG_WAIT),
  openExternal: url => (orca.shell ? orca.shell.openExternal(url) : Promise.resolve({ opened: false })),
  openUrl: url => openUrl(url)
})

const actionHandlers = {
  share: () => {
    const current = state
    if (current?.review) shareSheet.open(current.ref.org, current.review)
  },
  vote: (choice: VoteChoice) => {
    const current = state
    if (!current) return
    current.confirmingReject = false
    void act(current, 'vote', async ref => {
      const result = await orca.plugin.request('reviews.vote', { ...ref, vote: choice }, LONG_WAIT)
      return result
    })
  },
  askReject: () => {
    if (!state) return
    state.confirmingReject = true
    paint()
    chrome.querySelector<HTMLElement>('[data-key="reject-cancel"]')?.focus()
  },
  cancelReject: () => {
    if (!state) return
    state.confirmingReject = false
    paint()
    chrome.querySelector<HTMLElement>('[data-key="vote:reject"]')?.focus()
  },
  autoComplete: () => {
    const current = state
    if (!current) return
    void act(current, 'autoComplete', async ({ org, projectId, repoId, prId }) => {
      const { results } = await orca.plugin.request('prs.autoComplete', { org, prs: [{ projectId, repoId, prId }] }, LONG_WAIT)
      return results.find(result => result.prId === prId) ?? { ok: false, message: "Azure DevOps didn't answer for this pull request." }
    })
  },
  askCancelAutoComplete: () => {
    const current = state
    if (!current || writing({ busy: current.busy, completing: current.completing })) return
    current.confirmingCancelAutoComplete = true
    paint()
    focusChrome('cancel-ac-keep')
  },
  keepAutoComplete: () => {
    if (!state) return
    state.confirmingCancelAutoComplete = false
    paint()
    focusChrome('cancel-auto-complete')
  },
  cancelAutoComplete: () => {
    const current = state
    if (!current || writing({ busy: current.busy, completing: current.completing })) return
    current.confirmingCancelAutoComplete = false
    void act(current, 'cancelAutoComplete', ref => orca.plugin.request('reviews.cancelAutoComplete', ref, LONG_WAIT))
    focusChrome('cancel-auto-complete')
  },
  publish: () => setDraft(false),
  markDraft: () => setDraft(true),
  checkout: () => {
    const current = state
    if (!current || current.busy.has('checkout')) return
    current.busy.add('checkout')
    paint()
    orca.plugin
      .request('reviews.checkout', current.ref, LONG_WAIT)
      .then(
        result => {
          if (state !== current) return
          if (result.status === 'armed') {
            current.armed = { message: result.message }
            if (armTimer !== null) clearTimeout(armTimer)
            armTimer = setTimeout(() => {
              armTimer = null
              if (state !== current) return
              current.armed = null
              paint()
            }, Math.max(0, result.armedUntil - Date.now()))
          } else tell(result.message, result.status === 'opened' ? 'success' : 'danger')
        },
        error => state === current && tell(messageOf(error), 'danger')
      )
      .finally(() => {
        current.busy.delete('checkout')
        if (state === current) paint()
      })
  },
  cancelCheckout: () => {
    const current = state
    if (!current || current.busy.has('checkout')) return
    current.busy.add('checkout')
    paint()
    orca.plugin
      .request('work.cancelWorkspace', { org: current.ref.org, prId: current.ref.prId }, LONG_WAIT)
      .then(
        () => {
          if (state !== current) return
          current.armed = null
          if (armTimer !== null) clearTimeout(armTimer)
          armTimer = null
        },
        error => state === current && tell(messageOf(error), 'danger')
      )
      .finally(() => {
        current.busy.delete('checkout')
        if (state === current) paint()
      })
  },
  complete: () => openComplete(),
  walkthrough: () => walkMeThrough(),
  alsoRun: (on: boolean) => setAlsoRun(on)
}

const completeHandlers = {
  edit: (change: Partial<CompleteDraft>) => {
    const dialog = state?.complete
    if (!dialog) return
    const blocked = completeBlocked(completeModel(state!, dialog))
    Object.assign(dialog.draft, change)
    // Typing keeps its field; repaint only when what the dialog shows changes.
    if ('message' in change || ('reason' in change && completeBlocked(completeModel(state!, dialog)) === blocked)) return
    paint()
  },
  submit: () => submitComplete(),
  cancel: () => closeComplete(),
  retry: () => {
    const current = state
    if (current?.complete) fetchCompleteOptions(current, current.complete)
  }
}

function completeModel(current: State, dialog: CompleteState) {
  const { options, sourceCommit } = dialog
  const moved = options.status === 'ready' && options.value.sourceCommit !== null && sourceCommit !== null && options.value.sourceCommit !== sourceCommit
  const busy = current.busy.has('write')
  return { options, draft: dialog.draft, busy, otherWrite: !busy && writing({ busy: current.busy, completing: current.completing }), moved }
}

function focusChrome(key: string): void {
  chrome.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus()
}

function openComplete(): void {
  const current = state
  const review = current?.review
  if (!current || !review || !canComplete(review) || writing({ busy: current.busy, completing: current.completing })) return
  if (current.complete) return focusChrome(current.complete.options.status === 'ready' ? COMPLETE_FIRST_FIELD : 'complete:cancel')
  const dialog: CompleteState = { options: { status: 'loading' }, draft: { mergeStrategy: 'noFastForward', deleteSourceBranch: false, transitionWorkItems: false, message: '', bypass: false, reason: '' }, sourceCommit: review.sourceCommit }
  current.complete = dialog
  fetchCompleteOptions(current, dialog)
}

function fetchCompleteOptions(current: State, dialog: CompleteState): void {
  dialog.options = { status: 'loading' }
  paint()
  focusChrome('complete:cancel')
  orca.plugin.request('reviews.completeOptions', current.ref, LONG_WAIT).then(
    options => {
      if (state !== current || current.complete !== dialog) return
      dialog.options = { status: 'ready', value: options }
      dialog.draft = draftOf(options)
      paint()
      focusChrome(COMPLETE_FIRST_FIELD)
    },
    error => {
      if (state !== current || current.complete !== dialog) return
      dialog.options = { status: 'failed', message: messageOf(error) }
      paint()
      focusChrome('complete:retry')
    }
  )
}

function closeComplete(): void {
  const current = state
  if (!current?.complete || current.busy.has('write')) return
  current.complete = null
  paint()
  focusChrome('complete')
}

function submitComplete(): void {
  const current = state
  const dialog = current?.complete
  if (!current || !dialog || dialog.options.status !== 'ready' || completeBlocked(completeModel(current, dialog)) !== null) return
  const { draft } = dialog
  const bypass = dialog.options.value.canBypass && draft.bypass ? { bypass: { reason: draft.reason } } : {}
  current.busy.add('write')
  paint()
  orca.plugin
    .request(
      'reviews.complete',
      {
        ...current.ref,
        mergeStrategy: draft.mergeStrategy,
        deleteSourceBranch: draft.deleteSourceBranch,
        transitionWorkItems: draft.transitionWorkItems,
        message: draft.message,
        sourceCommit: dialog.sourceCommit ?? '',
        ...bypass
      },
      LONG_WAIT
    )
    .catch((error): CompleteResult => ({ ok: false, message: messageOf(error), outcome: 'refused' }))
    .then(result => {
      current.busy.delete('write')
      if (state !== current) return
      if (result.outcome !== 'refused' && current.complete === dialog) current.complete = null
      if (result.outcome === 'pending') watchCompletion(current)
      tell(result.message, !result.ok ? 'danger' : result.warn ? 'info' : 'success')
      if (result.outcome !== 'refused') void load()
    })
}

/** Reads the pull request again, a few times, until Azure DevOps finishes or fails the merge. */
function watchCompletion(current: State): void {
  current.completing = true
  let reads = 0
  const next = () =>
    setTimeout(async () => {
      if (state !== current) return
      await load()
      reads += 1
      const pr = current.review?.pr
      const settled = !pr || pr.status !== 'active' || pr.mergeStatus === 'conflicts' || pr.mergeStatus === 'failed'
      if (state === current && !settled && reads < COMPLETING_READS) return void next()
      current.completing = false
      if (state === current) paint()
    }, COMPLETING_EVERY_MS)
  next()
}

function setDraft(draft: boolean): void {
  const current = state
  if (!current || writing({ busy: current.busy, completing: current.completing })) return
  void act(current, 'draft', ref => orca.plugin.request('reviews.setDraft', { ...ref, draft }, LONG_WAIT)).then(() => {
    // Publish and Mark as draft swap places, so focus follows to whichever now shows.
    if (state !== current || (document.activeElement && document.activeElement !== document.body)) return
    focusChrome(current.review?.pr.isDraft ? 'publish' : 'mark-draft')
  })
}

/**
 * Runs one header action at a time per kind; its result shows as a note, and the pull request reads again.
 * `settle` sees the result first, while the tab still shows this pull request.
 */
async function act(current: State, kind: ActionKind, send: (ref: ReviewKey) => Promise<ReviewResult>, settle?: (result: ReviewResult) => void): Promise<void> {
  if (current.busy.has(kind)) return
  current.busy.add(kind)
  paint()
  const result = await send(current.ref).catch((error): ReviewResult => ({ ok: false, message: messageOf(error) }))
  current.busy.delete(kind)
  if (state !== current) return
  settle?.(result)
  tell(result.message, !result.ok ? 'danger' : result.warn ? 'info' : 'success')
  await load()
}

const editHandlers: EditHandlers = {
  start: field => {
    const current = state
    const review = current?.review
    if (!current || !review || !canEdit(review)) return
    if (!current.edits[field]) {
      if (field === 'title') current.edits.title = { text: review.pr.title, busy: false }
      else current.edits.description = { text: review.rawDescription, tab: 'write', busy: false }
      paint()
    }
    if (field === 'description' && current.edits.description?.tab === 'preview') return focusAny('edit:description:preview')
    focusAny(`edit:${field}:input`)
    const typing = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null
    if (typing?.dataset?.key === `edit:${field}:input`) typing.setSelectionRange?.(typing.value.length, typing.value.length)
  },
  change: (field, text) => {
    const edit = state?.edits[field]
    // Typing keeps its field; the editor reads the text from here on the next repaint.
    if (edit && !edit.busy) edit.text = text
  },
  tab: tab => {
    const edit = state?.edits.description
    if (!edit || edit.tab === tab) return
    edit.tab = tab
    paint()
  },
  save: field => saveEdit(field),
  cancel: field => {
    const current = state
    if (!current?.edits[field] || current.edits[field].busy) return
    delete current.edits[field]
    paint()
    focusAny(`edit:${field}`)
  }
}

function focusAny(key: string): void {
  const selector = `[data-key="${key}"]`
  ;(chrome.querySelector<HTMLElement>(selector) ?? body.querySelector<HTMLElement>(selector))?.focus()
}

function saveEdit(field: EditField): void {
  const current = state
  const edit = current?.edits[field]
  if (!current || !edit || edit.busy || writing({ busy: current.busy, completing: current.completing })) return
  edit.busy = true
  const text = edit.text
  void act(
    current,
    'edit',
    ref => orca.plugin.request('reviews.edit', field === 'title' ? { ...ref, title: text } : { ...ref, description: text }, LONG_WAIT),
    result => {
      edit.busy = false
      // A refusal keeps the editor and its text; the banner says why.
      if (!result.ok || current.edits[field] !== edit) return
      delete current.edits[field]
      // Show the saved text until the reload lands, so the pencil never reopens on the old one.
      const review = current.review
      if (review) {
        current.review = field === 'title' ? { ...review, pr: { ...review.pr, title: text.trim() } } : { ...review, rawDescription: text, description: text }
      }
      paint()
      focusAny(`edit:${field}`)
    }
  )
}

/** The pencil for `field`, or its editor while open; nothing once the pull request is closed. */
function inlineEdit(current: State, review: PrReview, field: EditField): InlineEdit {
  if (field === 'title' && current.edits.title) return { editor: titleEditor(current.edits.title, otherWrite(current, current.edits.title.busy), editHandlers) }
  if (field === 'description' && current.edits.description)
    return { editor: descriptionEditor(current.edits.description, otherWrite(current, current.edits.description.busy), url => openUrl(url), editHandlers) }
  return canEdit(review) ? { pencil: editPencil(field, editHandlers) } : {}
}

function otherWrite(current: State, busy: boolean): boolean {
  return !busy && writing({ busy: current.busy, completing: current.completing })
}

function paint(): void {
  const current = state
  if (!current) return
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.key ?? null
  // Someone closed or drafted the pull request meanwhile: there is nothing left to complete.
  if (current.complete && current.review && !canComplete(current.review) && !current.busy.has('write')) current.complete = null
  if (current.review && !canCancelAutoComplete(current.review)) current.confirmingCancelAutoComplete = false
  if (current.review && votesOff(current.review)) current.confirmingReject = false
  // Closed meanwhile: there is nothing left to edit.
  if (current.review && !canEdit(current.review)) {
    if (!current.edits.title?.busy) delete current.edits.title
    if (!current.edits.description?.busy) delete current.edits.description
  }
  const chips = [checksChip(current.context), current.completing ? { text: 'Completing…', tone: 'info' } : null].filter(chip => chip !== null)
  const head = header(
    { prId: current.ref.prId, review: current.review, loading: current.loading, openable: orca.shell !== undefined, now: Date.now(), locale: navigator.language, chips, title: current.review ? inlineEdit(current, current.review, 'title') : undefined },
    { refresh: () => (current.loading ? undefined : void load()), copyLink, copyBranch, openInAdo: () => openUrl(current.review?.pr.url) }
  )
  const parts: HTMLElement[] = [head]
  if (current.review) parts.push(actionsBar({ review: current.review, busy: current.busy, confirmingReject: current.confirmingReject, confirmingCancelAutoComplete: current.confirmingCancelAutoComplete, armed: current.armed, alsoRun: current.walk.alsoRun, completeOpen: current.complete !== null, completing: current.completing }, actionHandlers))
  if (current.review && current.complete) parts.push(completeDialog(completeModel(current, current.complete), completeHandlers))
  if (current.banner) parts.push(bannerNode(current.banner.text, current.banner.tone, dismissBanner))
  if (current.review?.message) parts.push(el('p', 'note muted', current.review.message))
  parts.push(sectionBar(current.section, current.review, choose))
  keepingFocus(chrome, () => chrome.replaceChildren(...parts))
  if (root.firstChild !== chrome || root.lastChild !== body) root.replaceChildren(chrome, body)
  body.classList.toggle('files-body', current.review !== null && current.section === 'files')
  const section = current.section
  if (current.review && section === 'files') {
    if (body.firstChild !== filesView.node || body.childNodes.length !== 1) body.replaceChildren(filesView.node)
    filesView.update(filesModel(current, current.review))
  } else if (current.review && section !== 'files') {
    const review = current.review
    keepingFocus(body, () => body.replaceChildren(sectionBody(review, section)))
  }
  else if (current.failure) body.replaceChildren(failureNode(current.failure))
  else body.replaceChildren(el('p', 'muted pad', 'Loading the pull request…'))
  if (focused && (document.activeElement === null || document.activeElement === document.body)) chrome.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus()
}

function sectionBody(review: PrReview, section: Exclude<Section, 'files'>): HTMLElement {
  const handlers = threadHandlers()
  const current = state
  if (section === 'walkthrough') {
    if (!current) return el('div')
    fetchWalk(current, review)
    return walkthroughSection(current.walk, walkHandlers)
  }
  if (section === 'comments')
    return commentsSection(
      {
        threads: review.threads,
        threadCount: review.threadCount,
        resolvedOpen: current?.resolvedOpen ?? null,
        setResolvedOpen: open => {
          if (current) current.resolvedOpen = open
        }
      },
      handlers,
      revealThread
    )
  if (section === 'commits') {
    if (current) fetchCommits(current, review)
    return commitsSection(current?.commits ?? { status: 'loading' }, contextHandlers(() => current && retryCommits(current, review)))
  }
  const context = current?.context ?? { status: 'loading' }
  const parts = { ...contextHandlers(() => current && retryContext(current, review)), checks: review.pr.status === 'active' ? checkActions : undefined }
  const agent = current?.handback ? agentReviewCard(current.handback.state(), handbackHandlers, votesOff(review)) : null
  const actions = current?.actions ? actionsCard(current.actions.state(), customActionHandlers) : null
  if (current) fetchRun(current, review)
  const run = current ? runCard(current.run, runHandlers) : null
  const extra = [run, agent, actions, workItemsCard(context, parts), card('Add a comment', composer(GENERAL_SLOT, 'Comment on the pull request…', {}, handlers))]
  return overview(review, url => openUrl(url), extra.filter(node => node !== null), [checksCard(context, parts)], current ? inlineEdit(current, review, 'description') : {})
}

const customActionHandlers = actionHandlersOf(() => state?.actions ?? null)

const handbackHandlers: HandbackHandlers = {
  reload: () => void state?.handback?.reload(),
  edit: (id: string, change: ReviewChange) => state?.handback?.edit(id, change),
  publish: (id: string) => void state?.handback?.publish(id),
  dismiss: (id: string) => void state?.handback?.dismiss(id),
  vote: (choice: VoteChoice) => (choice === 'reject' ? actionHandlers.askReject() : actionHandlers.vote(choice)),
  open: (url: string) => openUrl(url)
}

/** Custom actions and Agent review drafts for the tab's pull request; a run may hand a draft back. */
function attachActions(next: State): void {
  const { org, projectId, repoId, prId } = next.ref
  const target: PrTarget = { kind: 'pullRequest', org, projectId, repoId, prId }
  const requests = { ...itemRequests(), publishReview: (input: PublishReviewInput) => orca.plugin.request('actions.publishReview', input, ACTION_WAIT) }
  const changed = () => {
    if (state === next) paint()
  }
  const published = () => {
    if (state === next) void load()
  }
  next.handback = createPrHandback({ target, requests, changed, published })
  next.actions = createItemActions({ requests, changed, ran: () => void next.handback?.reload() })
  next.actions.follow(target)
  void next.handback.reload()
}

function contextHandlers(retry: () => void): ContextHandlers {
  return {
    open: url => openUrl(url),
    copy: (text, what) => void copy(text, what),
    retry,
    now: () => Date.now(),
    locale: navigator.language,
    isOpen: id => state?.openItems.has(id) ?? false,
    setOpen: (id, open) => {
      if (open) state?.openItems.add(id)
      else state?.openItems.delete(id)
    }
  }
}

const checkActions: CheckActions = {
  requeue: evaluationId => void requeue(evaluationId),
  busy: evaluationId => state?.requeuing.has(evaluationId) ?? false
}

/** Runs a build check again, then reads the pull request and its checks again; each check on its own. */
async function requeue(evaluationId: string): Promise<void> {
  const current = state
  if (!current || current.requeuing.has(evaluationId) || current.review?.pr.status !== 'active') return
  current.requeuing.add(evaluationId)
  paint()
  const result = await orca.plugin
    .request('reviews.requeue', { ...current.ref, evaluationId }, LONG_WAIT)
    .catch((error): ReviewResult => ({ ok: false, message: messageOf(error) }))
  current.requeuing.delete(evaluationId)
  if (state !== current) return
  tell(result.message, result.ok ? 'success' : 'danger')
  // The reload reads the checks again, so the row shows the queued build.
  await load()
}

/** Work items and checks are read once per load, for the header's checks chip and for Overview. */
function fetchContext(current: State, review: PrReview): void {
  if (current.contextFor === review.loadedAt) return
  current.contextFor = review.loadedAt
  // A refresh keeps showing the last answer until the new one comes.
  if (current.context?.status !== 'ready') current.context = { status: 'loading' }
  orca.plugin.request('reviews.context', current.ref, LONG_WAIT).then(
    value => {
      if (state !== current || current.contextFor !== review.loadedAt) return
      current.context = { status: 'ready', value }
      paint()
    },
    error => {
      if (state !== current || current.contextFor !== review.loadedAt) return
      current.context = { status: 'failed', message: messageOf(error) }
      paint()
    }
  )
}

/** How the pull request runs is read once per load, and again after Run or Stop. */
function fetchRun(current: State, review: PrReview): void {
  if (current.runFor === review.loadedAt) return
  current.runFor = review.loadedAt
  orca.plugin.request('reviews.runPlan', current.ref, LONG_WAIT).then(
    view => {
      if (state !== current || current.runFor !== review.loadedAt) return
      // A sound run file answers the agent, so its note goes.
      const writer = canWrite(view) ? current.run.writer : { ...current.run.writer, sent: null }
      current.run = { ...current.run, view, failure: null, install: view.install, status: keptStatus(current.run, view.status), writer }
      paint()
    },
    error => {
      if (state !== current || current.runFor !== review.loadedAt) return
      current.run = { ...current.run, failure: messageOf(error) }
      paint()
    }
  )
}

/** A refusal stays shown over the idle status of the plan read after it. */
function keptStatus(run: RunModel, read: RunModel['status']): RunModel['status'] {
  return run.busy || (read.phase === 'idle' && run.status.phase === 'idle' && run.status.message) ? run.status : read
}

function refetchRun(current: State): void {
  current.runFor = null
  if (current.review) fetchRun(current, current.review)
}

/** Sends one Run or Stop at a time; the answer is the run's status, and the plan reads again. `loud` shows a refusal as a banner too. */
function runRequest(send: (current: State) => Promise<RunModel['status']>, loud = false): void {
  const current = state
  if (!current || current.run.busy) return
  current.run = { ...current.run, busy: true, status: { ...current.run.status, message: undefined } }
  paint()
  send(current).then(
    status => {
      if (state !== current) return
      current.run = { ...current.run, busy: false, status }
      refetchRun(current)
      paint()
      if (loud && status.phase === 'idle' && status.message) tell(status.message, 'danger')
    },
    error => {
      if (state !== current) return
      current.run = { ...current.run, busy: false }
      tell(messageOf(error), 'danger')
    }
  )
}

const runHandlers: RunHandlers = {
  run: () => runRequest(current => orca.plugin.request('reviews.run', { ...current.ref, install: current.run.install }, LONG_WAIT)),
  stop: () => runRequest(current => orca.plugin.request('reviews.stop', current.ref, LONG_WAIT)),
  show: () => {
    const current = state
    if (!current) return
    orca.plugin.request('reviews.showRun', current.ref, LONG_WAIT).then(
      result => state === current && result.message && tell(result.message, 'info'),
      error => state === current && tell(messageOf(error), 'danger')
    )
  },
  install: on => {
    const current = state
    if (!current) return
    current.run = { ...current.run, install: on }
    paint()
    orca.plugin.request('reviews.runInstall', { install: on }).catch(error => state === current && tell(messageOf(error), 'danger'))
  },
  write: () => {
    const current = state
    if (!current || current.run.writer.busy) return
    const done = (sent: string | null) => (current.run = { ...current.run, writer: { busy: false, sent } })
    current.run = { ...current.run, writer: { ...current.run.writer, busy: true } }
    paint()
    orca.plugin.request('reviews.writeRunFile', current.ref, LONG_WAIT).then(
      result => {
        if (state !== current) return
        if (result.status === 'sent') {
          done(writerSent(result))
          paint()
        } else {
          done(current.run.writer.sent)
          tell(result.message, 'danger')
        }
      },
      error => {
        if (state !== current) return
        done(current.run.writer.sent)
        tell(messageOf(error), 'danger')
      }
    )
  },
  reread: () => {
    const current = state
    if (!current) return
    refetchRun(current)
    paint()
  }
}

/** The walkthrough's state is read once per load while its section shows, and again when the worker says it changed. */
function fetchWalk(current: State, review: PrReview, force = false): Promise<WalkthroughState | null> {
  if (current.walkFor === review.loadedAt && !force) return Promise.resolve(null)
  current.walkFor = review.loadedAt
  if (current.walk.read?.status !== 'ready') current.walk.read = { status: 'loading' }
  const seq = ++current.walk.seq
  return orca.plugin.request('reviews.walkthrough', current.ref, LONG_WAIT).then(
    value => {
      if (state !== current || current.walk.seq !== seq) return null
      current.walk.read = { status: 'ready', value: withSaving(value, current.walk.saving) }
      paint()
      return value
    },
    error => {
      if (state !== current || current.walk.seq !== seq) return null
      if (current.walk.read?.status !== 'ready') current.walk.read = { status: 'failed', message: messageOf(error) }
      else tell(messageOf(error), 'danger')
      paint()
      return null
    }
  )
}

function refetchWalk(current: State): Promise<WalkthroughState | null> {
  return current.review ? fetchWalk(current, current.review, true) : Promise.resolve(null)
}

/** The saved ticks, with the ones still being saved shown as asked. */
function withSaving(value: WalkthroughState, saving: ReadonlyMap<number, boolean>): WalkthroughState {
  if (saving.size === 0) return value
  const understood = new Set(value.understood)
  for (const [step, on] of saving) on ? understood.add(step) : understood.delete(step)
  return { ...value, understood: [...understood].sort((a, b) => a - b) }
}

function walkValue(current: State): WalkthroughState | null {
  return current.walk.read?.status === 'ready' ? current.walk.read.value : null
}

/** Opens the Walkthrough section, and starts one when the pull request has none. */
function walkMeThrough(): void {
  const current = state
  if (!current) return
  if (current.section !== 'walkthrough') {
    current.section = 'walkthrough'
    current.recalled = false
    rememberMemo(current)
    paint()
  }
  const known = walkValue(current)
  if (known) {
    if (known.status === 'none') startWalk()
    return
  }
  void refetchWalk(current).then(value => value?.status === 'none' && state === current && startWalk())
}

function startWalk(): void {
  const current = state
  if (!current || current.walk.busy) return
  current.walk.busy = true
  paint()
  orca.plugin.request('reviews.walkthroughStart', current.ref, LONG_WAIT).then(
    result => {
      if (state !== current) return
      current.walk.busy = false
      if (result.status === 'refused') {
        tell(result.message, 'danger')
        return
      }
      current.walk.seq++
      const before = walkValue(current) ?? { status: 'none', madeAt: null, outdated: false, understood: [] }
      current.walk.read = { status: 'ready', value: { ...before, status: 'running', agent: result.agent, workspaceName: result.workspace } }
      current.walk.open.clear()
      current.walk.current = null
      paint()
      if (result.created) tell(`Created ${result.workspace} on the pull request's source branch.`, 'info')
      if (current.walk.alsoRun) runAfterWalk(current)
    },
    error => {
      if (state !== current) return
      current.walk.busy = false
      tell(messageOf(error), 'danger')
    }
  )
}

/** Starts the pull request's Run as its Run button does, with the saved Install choice. */
function runAfterWalk(current: State): void {
  // A Run already waiting or going needs no second start; a waiting one starts in the workspace checkout made.
  if (['waiting', 'installing', 'running'].includes(current.run.status.phase)) return
  runRequest(
    sending =>
      runWithSavedInstall({
        view: sending.run.view,
        install: sending.run.install,
        readView: () => orca.plugin.request('reviews.runPlan', sending.ref, LONG_WAIT),
        run: install => orca.plugin.request('reviews.run', { ...sending.ref, install }, LONG_WAIT)
      }),
    true
  )
}

function setAlsoRun(on: boolean): void {
  const current = state
  if (!current) return
  alsoRunChoice = on
  current.walk.alsoRun = on
  paint()
  rememberAlsoRun(orca.storage, on).catch(error => state === current && tell(messageOf(error), 'danger'))
}

function setUnderstood(current: State, step: number, on: boolean): void {
  const value = walkValue(current)
  if (!value) return
  const understood = new Set(value.understood)
  if (on) understood.add(step)
  else understood.delete(step)
  current.walk.read = { status: 'ready', value: { ...value, understood: [...understood].sort((a, b) => a - b) } }
}

const walkHandlers: WalkHandlers = {
  start: () => startWalk(),
  alsoRun: on => setAlsoRun(on),
  cancel: () => {
    const current = state
    if (!current || current.walk.busy) return
    current.walk.busy = true
    paint()
    orca.plugin.request('reviews.walkthroughCancel', current.ref, LONG_WAIT).then(
      () => {
        if (state !== current) return
        current.walk.busy = false
        void refetchWalk(current)
      },
      error => {
        if (state !== current) return
        current.walk.busy = false
        tell(messageOf(error), 'danger')
      }
    )
  },
  show: () => {
    const current = state
    if (!current) return
    orca.plugin.request('reviews.walkthroughShow', current.ref, LONG_WAIT).then(
      result => state === current && result.message && tell(result.message, result.focused ? 'info' : 'danger'),
      error => state === current && tell(messageOf(error), 'danger')
    )
  },
  reread: () => {
    const current = state
    if (!current) return
    current.walk.read = { status: 'loading' }
    void refetchWalk(current)
    paint()
  },
  understood: (step, on) => {
    const current = state
    if (!current || current.walk.saving.has(step)) return
    current.walk.saving.set(step, on)
    if (on) current.walk.open.delete(step)
    setUnderstood(current, step, on)
    paint()
    orca.plugin.request('reviews.walkthroughUnderstood', { ...current.ref, step, on }, LONG_WAIT).then(
      result => {
        if (state !== current) return
        current.walk.saving.delete(step)
        const value = walkValue(current)
        if (result.ok && value) current.walk.read = { status: 'ready', value: withSaving({ ...value, understood: result.understood }, current.walk.saving) }
        else if (!result.ok) {
          setUnderstood(current, step, !on)
          tell(result.message, 'danger')
        }
        paint()
      },
      error => {
        if (state !== current) return
        current.walk.saving.delete(step)
        setUnderstood(current, step, !on)
        tell(messageOf(error), 'danger')
      }
    )
  },
  setOpen: (step, open) => {
    const current = state
    if (!current) return
    if (open) current.walk.open.add(step)
    else current.walk.open.delete(step)
    paint()
  },
  view: (path, line) => revealLine(path, line),
  open: url => openUrl(url),
  fileOf: path => changedFileOf(path),
  diff: (file, hunk) => walkDiff(file, hunk)
}

function changedFileOf(path: string): ChangedFile | null {
  const wanted = normalPath(path)
  return state?.review?.files.find(file => file.path === wanted || file.path === path) ?? null
}

/** A step's hunk diff: the whole file around the hunk, read once per file version. */
function walkDiff(file: ChangedFile, hunk: WalkthroughHunk): Loaded<FileDiff> {
  const current = state
  if (!current) return { status: 'loading' }
  const key = `${file.path}\u0000${file.revision ?? ''}`
  const kept = current.walkDiffs.get(key)
  if (kept) return kept
  current.walkDiffs.set(key, { status: 'loading' })
  const request = { ...current.ref, path: file.path, context: WHOLE_FILE, focus: { side: 'new' as const, line: hunk.startLine } }
  orca.plugin.request('reviews.diff', request, LONG_WAIT).then(
    value => {
      if (state !== current) return
      current.walkDiffs.set(key, { status: 'ready', value })
      if (current.section === 'walkthrough') paint()
    },
    error => {
      if (state !== current) return
      current.walkDiffs.set(key, { status: 'failed', message: messageOf(error) })
      if (current.section === 'walkthrough') paint()
    }
  )
  return { status: 'loading' }
}

/** Opens a file in Files and scrolls to a new-side line, showing the whole file when the diff around the changes leaves it out. */
function revealLine(path: string, line: number | null): void {
  const current = state
  const file = changedFileOf(path)
  if (!current || !file) {
    tell("That file isn't in this pull request's changes.", 'info')
    return
  }
  current.section = 'files'
  current.recalled = false
  current.file = file.path
  for (const folder of foldersOf(file.path)) current.collapsed.delete(folder)
  if (line !== null) {
    const shown = diffs.get(diffKey(file))
    const rows = shown?.text ? parseDiff(shown.text) : []
    if (!rows.some(row => row.new === line && row.kind !== 'del')) current.expanded.set(file.path, { context: WHOLE_FILE, focus: { side: 'new', line } })
    current.reveal = { path: file.path, line }
  }
  rememberMemo(current)
  paint()
}

/** Moves j/k or n/p between the walkthrough's steps. */
function stepWalk(current: State, direction: 1 | -1): void {
  const steps = walkValue(current)?.walkthrough?.steps.length ?? 0
  if (steps === 0) return
  const at = current.walk.current
  const next = at === null ? (direction === 1 ? 0 : steps - 1) : at + direction
  if (next < 0 || next >= steps) return
  current.walk.current = next
  paint()
  body.querySelector<HTMLElement>(`[data-step="${next}"]`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
}

function retryContext(current: State, review: PrReview): void {
  current.contextFor = null
  current.context = { status: 'loading' }
  fetchContext(current, review)
  paint()
}

function fetchCommits(current: State, review: PrReview): void {
  if (current.commitsFor === review.loadedAt) return
  current.commitsFor = review.loadedAt
  if (current.commits?.status !== 'ready') current.commits = { status: 'loading' }
  orca.plugin.request('reviews.commits', current.ref, LONG_WAIT).then(
    value => {
      if (state !== current || current.commitsFor !== review.loadedAt) return
      current.commits = { status: 'ready', value }
      paint()
    },
    error => {
      if (state !== current || current.commitsFor !== review.loadedAt) return
      current.commits = { status: 'failed', message: messageOf(error) }
      paint()
    }
  )
}

function retryCommits(current: State, review: PrReview): void {
  current.commitsFor = null
  current.commits = { status: 'loading' }
  paint()
}

function threadHandlers(): ThreadHandlers {
  return {
    draft: slot => state?.drafts.get(slot) ?? '',
    setDraft: (slot, text) => {
      if (!state) return
      if (text === '') state.drafts.delete(slot)
      else state.drafts.set(slot, text)
    },
    busy: slot => state?.writes.get(slot)?.busy ?? false,
    result: slot => state?.writes.get(slot)?.result ?? null,
    reply: threadId => {
      const slot = threadSlot(threadId)
      void write(slot, ref => orca.plugin.request('reviews.reply', { ...ref, threadId, text: state?.drafts.get(slot) ?? '' }, LONG_WAIT), true)
    },
    setStatus: (threadId, status) => void write(threadSlot(threadId), ref => orca.plugin.request('reviews.setStatus', { ...ref, threadId, status }, LONG_WAIT), false),
    comment: (slot, target: CommentTarget) =>
      void write(slot, ref => orca.plugin.request('reviews.comment', { ...ref, text: state?.drafts.get(slot) ?? '', ...target }, LONG_WAIT), true),
    open: url => openUrl(url),
    now: () => Date.now(),
    locale: navigator.language
  }
}

/** Runs one comment write per box; on success the box empties and the pull request reads again. */
async function write(slot: string, send: (ref: ReviewKey) => Promise<ReviewResult>, clearsDraft: boolean): Promise<void> {
  const current = state
  if (!current || current.writes.get(slot)?.busy) return
  const mark = (busy: boolean, result: ReviewResult | null) => {
    current.writes.set(slot, { busy, result })
    current.commentsVersion += 1
    if (state === current) paint()
  }
  mark(true, null)
  const result = await send(current.ref).catch((error): ReviewResult => ({ ok: false, message: messageOf(error) }))
  if (state !== current) return
  const shown = current.composer !== null && lineSlot(current.composer.path, current.composer.line) === slot
  const lineBox = slot !== GENERAL_SLOT && !slot.startsWith('thread:')
  if (!result.ok) {
    mark(false, result)
    // A line box closed while it sent can't show its failure, so the banner does.
    if (lineBox && !shown) tell(result.message, 'danger')
    return
  }
  current.writes.delete(slot)
  if (clearsDraft) current.drafts.delete(slot)
  if (shown) current.composer = null
  current.commentsVersion += 1
  tell(result.message, result.warn ? 'info' : 'success')
  void load()
}

function revealThread(thread: ReviewThread): void {
  const current = state
  const anchor = thread.anchor
  const file = current?.review?.files.find(item => item.path === anchor?.path || item.originalPath === anchor?.path)
  if (!current || !file) {
    tell("That comment's file isn't in this pull request's changes any more.", 'info')
    return
  }
  current.section = 'files'
  current.file = file.path
  for (const folder of foldersOf(file.path)) current.collapsed.delete(folder)
  current.reveal = { path: file.path, threadId: thread.id }
  rememberMemo(current)
  paint()
}

function expansionOf(path: string): { context: number; focus: DiffFocus | null } {
  return state?.expanded.get(path) ?? { context: DEFAULT_CONTEXT, focus: null }
}

const diffKey = (file: ChangedFile): string => {
  const { context, focus } = expansionOf(file.path)
  return [file.path, file.revision ?? '', context, focus ? `${focus.side}${focus.line}` : ''].join('\u0000')
}

function selectedFile(current: State, review: PrReview): ChangedFile | null {
  const files = orderedFiles(review.files, '')
  return files.find(file => file.path === current.file) ?? files[0] ?? null
}

/** Line counts cost a read of every file, so they are asked for only once Files is opened, once per load. */
function fetchStats(current: State, review: PrReview): void {
  if (current.statsFor === review.loadedAt || review.files.length === 0) return
  current.statsFor = review.loadedAt
  orca.plugin.request('reviews.stats', current.ref, LONG_WAIT).then(
    stats => {
      if (state !== current || current.statsFor !== review.loadedAt) return
      current.stats = stats
      paint()
    },
    () => undefined
  )
}

function filesModel(current: State, review: PrReview) {
  const selected = selectedFile(current, review)
  if (selected) fetchDiff(current, selected)
  fetchStats(current, review)
  return {
    files: review.files,
    moreFiles: review.moreFiles,
    filter: current.filter,
    selected,
    collapsed: current.collapsed,
    viewed: current.viewed,
    diff: selected ? diffStateOf(selected) : null,
    mode: current.mode,
    context: selected ? expansionOf(selected.path).context : DEFAULT_CONTEXT,
    stats: current.stats,
    threads: review.threads,
    composer: current.composer,
    reveal: current.reveal,
    commentsVersion: current.commentsVersion
  }
}

/** One state object per diff, so the view redraws a diff only when it changes. */
const diffStates = new Map<string, DiffState>()

function diffStateOf(file: ChangedFile): DiffState {
  const key = diffKey(file)
  const diff = diffs.get(key)
  const failure = diffFailures.get(key)
  const next: DiffState = diff ? { path: file.path, status: 'ready', diff } : failure !== undefined ? { path: file.path, status: 'failed', message: failure } : { path: file.path, status: 'loading' }
  const kept = diffStates.get(key)
  if (kept && kept.status === next.status && (kept.status !== 'ready' || (next.status === 'ready' && kept.diff === next.diff)) && (kept.status !== 'failed' || (next.status === 'failed' && kept.message === next.message))) return kept
  diffStates.set(key, next)
  return next
}

function fetchDiff(current: State, file: ChangedFile): void {
  const key = diffKey(file)
  if (diffs.has(key) || diffFailures.has(key) || diffsLoading.has(key)) return
  diffsLoading.add(key)
  const { context, focus } = expansionOf(file.path)
  const request = context === DEFAULT_CONTEXT ? { ...current.ref, path: file.path } : { ...current.ref, path: file.path, context, ...(focus ? { focus } : {}) }
  orca.plugin.request('reviews.diff', request, LONG_WAIT).then(
    diff => {
      if (state !== current) return
      diffsLoading.delete(key)
      diffs.set(key, diff)
      paint()
    },
    error => {
      if (state !== current) return
      diffsLoading.delete(key)
      diffFailures.set(key, messageOf(error))
      paint()
    }
  )
}

function rememberMemo(current: State): void {
  const memo: PrMemo = { section: current.section, file: current.file, viewed: current.viewed, mode: current.mode }
  memory.remember(memoKey(current.ref.org, current.ref.prId), memo)
}

function selectFile(path: string): void {
  const current = state
  if (!current || current.file === path) return
  current.file = path
  for (const folder of foldersOf(path)) current.collapsed.delete(folder)
  rememberMemo(current)
  paint()
}

function toggleViewedOf(path: string): void {
  const current = state
  const files = current?.review?.files
  const file = files?.find(item => item.path === path)
  if (!current || !files || !file || file.revision === undefined) return
  current.viewed = toggleViewed(current.viewed, file, files)
  rememberMemo(current)
  paint()
}

function stepFile(current: State, review: PrReview, direction: 1 | -1): void {
  const files = orderedFiles(review.files, current.filter)
  if (files.length === 0) return
  const at = files.findIndex(file => file.path === selectedFile(current, review)?.path)
  const next = at === -1 ? (direction === 1 ? 0 : files.length - 1) : at + direction
  if (next < 0 || next >= files.length) return
  selectFile(files[next].path)
  body.querySelector<HTMLElement>('.tree-row[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
}

function failureNode(message: string): HTMLElement {
  const node = el('div', 'pad failure')
  const retry = el('button', 'button small', 'Try again')
  retry.type = 'button'
  retry.addEventListener('click', () => void load())
  node.append(el('p', '', message), retry)
  return node
}

function choose(section: Section): void {
  const current = state
  if (!current || current.section === section) return
  current.section = section
  current.recalled = false
  rememberMemo(current)
  paint()
}

function tell(text: string, tone: Tone): void {
  const current = state
  if (!current) return
  current.banner = { text, tone }
  if (bannerTimer !== null) clearTimeout(bannerTimer)
  bannerTimer = tone === 'danger' ? null : setTimeout(dismissBanner, BANNER_MS)
  paint()
}

function dismissBanner(): void {
  if (bannerTimer !== null) clearTimeout(bannerTimer)
  bannerTimer = null
  if (!state?.banner) return
  state.banner = null
  paint()
}

async function copy(text: string | undefined, what: string): Promise<void> {
  if (!text) return
  try {
    await orca.plugin.request('prs.copy', { text })
    tell(`Copied ${what}.`, 'success')
  } catch (error) {
    tell(messageOf(error), 'danger')
  }
}

const copyLink = () => void copy(state?.review?.pr.url, 'the link')
const copyBranch = () => void copy(state?.review?.pr.source, 'the source branch')

function openUrl(url: string | undefined): void {
  const shell = orca.shell
  if (!shell || !url) return
  shell.openExternal(url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') tell(OPEN_LINK_UNAVAILABLE, 'danger')
    },
    error => tell(messageOf(error), 'danger')
  )
}

async function load(): Promise<void> {
  const current = state
  if (!current) return
  loads += 1
  const mine = loads
  current.loading = true
  paint()
  try {
    const review = await orca.plugin.request('reviews.open', current.ref, LONG_WAIT)
    if (mine !== loads || state !== current) return
    current.review = review
    current.failure = null
    current.commentsVersion += 1
    fetchContext(current, review)
  } catch (error) {
    if (mine !== loads || state !== current) return
    current.failure = messageOf(error)
    if (current.review) tell(current.failure, 'danger')
  }
  current.loading = false
  paint()
}

function openRef(ref: ReviewKey): void {
  state?.actions?.dispose()
  state?.handback?.dispose()
  const next: State = { ref, review: null, loading: false, failure: null, section: 'overview', banner: null, recalled: true, filter: '', file: null, collapsed: new Set(), viewed: {}, mode: 'unified', expanded: new Map(), stats: null, statsFor: null, drafts: new Map(), writes: new Map(), composer: null, reveal: null, commentsVersion: 0, context: null, contextFor: null, requeuing: new Set(), commits: null, commitsFor: null, busy: new Set(), complete: null, completing: false, confirmingReject: false, confirmingCancelAutoComplete: false, edits: {}, armed: null, resolvedOpen: null, openItems: new Set(), run: { view: null, failure: null, status: IDLE, install: true, busy: false, writer: { busy: false, sent: null } }, runFor: null, walk: { read: null, busy: false, open: new Set(), saving: new Map(), current: null, seq: 0, alsoRun: alsoRunChoice }, walkFor: null, walkDiffs: new Map() }
  state = next
  shareSheet.close()
  if (armTimer !== null) clearTimeout(armTimer)
  armTimer = null
  attachActions(next)
  diffs.clear()
  diffFailures.clear()
  diffsLoading.clear()
  diffStates.clear()
  void memory.recall(memoKey(ref.org, ref.prId)).then(memo => {
    if (state !== next || !memo) return
    if (next.recalled) next.section = memo.section
    next.recalled = false
    next.file ??= memo.file
    for (const folder of next.file ? foldersOf(next.file) : []) next.collapsed.delete(folder)
    next.viewed = { ...memo.viewed, ...next.viewed }
    next.mode = memo.mode
    paint()
  })
  void load()
}

function openText(text: string): void {
  if (text === shownText) return
  shownText = text
  const ref = parsePrRef(text)
  if (ref) return openRef(ref)
  state = null
  root.replaceChildren(el('p', 'muted pad', NOT_A_PR))
}

function textOf(doc: EditorDocument): string {
  return doc.content.kind === 'text' ? doc.content.text : ''
}

function applyTheme(colorScheme: 'light' | 'dark'): void {
  document.documentElement.style.colorScheme = colorScheme
  document.documentElement.classList.toggle('dark', colorScheme === 'dark')
}

function onKey(event: KeyboardEvent): void {
  if (shareSheet.isOpen()) {
    if (event.key === 'Escape') {
      event.preventDefault()
      shareSheet.close()
    }
    return
  }
  const target = event.target as HTMLElement | null
  // The Complete dialog and the inline editors handle their own keys; letters typed there never move between files.
  if (target?.closest?.(`.${COMPLETE_DIALOG}`) || target?.closest?.(`.${INLINE_EDITOR}`)) return
  const typing = target?.closest?.('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable="true"]') != null
  const action = keyAction({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, typing })
  const current = state
  if (!action || !current) return
  if (action === 'refresh') {
    event.preventDefault()
    if (!current.loading) void load()
    return
  }
  const review = current.review
  if (review && current.section === 'walkthrough' && action !== 'toggleViewed') {
    event.preventDefault()
    stepWalk(current, action === 'nextFile' || action === 'nextChange' ? 1 : -1)
    return
  }
  if (!review || current.section !== 'files') return
  event.preventDefault()
  if (action === 'nextFile') stepFile(current, review, 1)
  else if (action === 'previousFile') stepFile(current, review, -1)
  else if (action === 'nextChange') filesView.jump(1)
  else if (action === 'previousChange') filesView.jump(-1)
  else {
    const file = selectedFile(current, review)
    if (file) toggleViewedOf(file.path)
  }
}

async function start(): Promise<void> {
  applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  orca.on('theme', theme => applyTheme(theme.colorScheme))
  orca.plugin.on('actions.handbackChanged', target => state?.handback?.changed(target))
  orca.plugin.on('reviews.runChanged', change => {
    const current = state
    if (!current || current.ref.org !== change.org || current.ref.repoId !== change.repoId || current.ref.prId !== change.prId) return
    const wasWaiting = current.run.status.phase === 'waiting'
    current.run = { ...current.run, status: change.status }
    // The run left the workspace dialog behind: read the plan from the new workspace.
    if (wasWaiting && change.status.phase !== 'waiting') refetchRun(current)
    paint()
  })
  orca.plugin.on('reviews.walkthroughChanged', change => {
    const current = state
    if (!current || current.ref.org !== change.org || current.ref.repoId !== change.repoId || current.ref.prId !== change.prId) return
    // A new walkthrough starts with no ticks and every step unfolded.
    if (change.status === 'running') current.walk.open.clear()
    void refetchWalk(current)
  })
  orca.plugin.on('workspace.armChanged', arm => {
    const current = state
    if (!current?.armed || sameArm(arm, { org: current.ref.org, prId: current.ref.prId })) return
    current.armed = null
    if (armTimer !== null) clearTimeout(armTimer)
    armTimer = null
    paint()
  })
  window.addEventListener('pagehide', () => void memory.flush())
  document.addEventListener('keydown', onKey)
  document.body.append(shareSheet.node)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void memory.flush()
    const current = state
    if (document.visibilityState === 'visible' && current?.review && !current.loading && Date.now() - current.review.loadedAt > STALE_MS) void load()
  })
  void memory.sweep()
  const doc = orca.document
  if (!doc) {
    root.replaceChildren(el('p', 'muted pad', EDITOR_ONLY))
    return
  }
  const first = await doc.get().catch(() => null)
  if (first) openText(textOf(first))
  else root.replaceChildren(el('p', 'muted pad', READ_FAILED))
  doc.onDidChange(next => openText(textOf(next)))
}

void start()
