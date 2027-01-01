import type { ActionList, ActionPreview, ActionPreviewInput, ActionResult, ActionRunInput, ActionTarget } from './shared/actions'
import type { CreatePrInput, Handback, HandbackResult, HandbackTarget, PublishReviewInput } from './shared/handback'
import type { LinkInput, LinkState } from './shared/links'
import type { LogChunk, RunActionResult, RunKey, RunsSnapshot, RunView } from './shared/pipelines'
import type { PrKey, PrSnapshot, RowResult } from './shared/prs'
import type { ReleasesSnapshot } from './shared/releases'
import type { RunChange, RunStatus, RunView as PrRunView, RunWriteResult } from './shared/run'
import type { PipelinesOverview, ReleasesOverview } from './shared/overview'
import type { ChangesView } from './shared/changes'
import type { ActionFileText, SetupOverview, SetupRunInput, WriteActionFileInput } from './shared/setup'
import type { WalkthroughChange, WalkthroughStartResult, WalkthroughState, WalkthroughUnderstoodInput } from './shared/walkthrough'
import type { CheckoutResult, CompleteInput, CompleteOptions, CompleteResult, DiffRequest, FileDiff, PrCommits, PrContext, PrEdit, PrReview, PrStats, ReviewKey, ReviewResult, VoteChoice } from './shared/reviews'
import type { Channel, ShareKind, SharePrefsView, ShareRequest, ShareResult } from './shared/share/types'
import type { Sprint, SprintItemChanges, SprintItemDetail, SprintItems, TypeStates, WorkChange } from './shared/sprints'
import type { ConnectFailure, ConnectionMethod, Identity, OrgStatus } from './shared/types'
import type { ArtifactSummary, ImageChunk, SavedFile, TestsView } from './shared/tests'
import type { DraftSummary, WikiHit, WikiLevel, WikiPage, WikiPageRef, WikiRef, WikiResult } from './shared/wiki'
import type { ArmIdentity, Assignee, BoardConfig, CloneTargets, DetailTask, ItemWorkspace, MoveTarget, RepoPick, StartAgentResult, StartRefused, StartRepos, StartWorkResult, WorkComment, WorkItemDetails, WorkItemSummary, WorkSnapshot } from './shared/work'
type ReleaseProject = { org: string; projectId: string }
type ReleaseRef = ReleaseProject & { releaseId: number }

declare module 'orca' {
  interface PluginRequests {
    'plugin.ping': { input: {}; output: { version: string } }
    'orgs.list': { input: {}; output: OrgStatus[] }
    'orgs.connect': { input: { orgInput: string; method: ConnectionMethod; pat?: string }; output: OrgStatus }
    'orgs.cancel': { input: { org: string }; output: OrgStatus }
    'orgs.signOut': { input: { org: string }; output: OrgStatus }
    'orgs.remove': { input: { org: string }; output: { ok: true } }
    'ado.projects': { input: { org: string }; output: { id: string; name: string }[] }
    'ado.teams': { input: { org: string; projectId: string }; output: { id: string; name: string }[] }
    'links.state': { input: {}; output: LinkState }
    'links.set': { input: LinkInput; output: LinkState }
    'links.remove': { input: { orcaProjectId: string }; output: LinkState }
    'sprint.list': { input: { org: string; projectId: string; teamId: string }; output: Sprint[] }
    'sprint.items': { input: { org: string; projectId: string; teamId: string; sprintId: string; refresh?: boolean }; output: SprintItems }
    'sprint.states': { input: { org: string; projectId: string; types: string[] }; output: TypeStates }
    'sprint.item': { input: { org: string; projectId: string; id: number }; output: SprintItemDetail }
    'sprint.save': { input: { org: string; projectId: string; id: number; rev: number; changes: SprintItemChanges }; output: SprintItemDetail }
    'sprint.move': { input: { org: string; projectId: string; id: number; rev: number; state: string }; output: { rev: number } }
    'sprint.work': { input: { org: string; projectId: string; id: number; change: WorkChange }; output: { rev: number; remaining: number | null } }
    'sprint.open': { input: { org: string; projectId: string; teamId: string }; output: { opened: boolean; message?: string } }
    'work.snapshot': { input: { org: string }; output: WorkSnapshot }
    'work.refresh': { input: { org: string }; output: WorkSnapshot }
    'work.details': { input: { org: string; id: number; board?: { teamId: string; boardId: string }; fresh?: boolean }; output: WorkItemDetails }
    'work.move': {
      input: { org: string; id: number; rev: number; to: MoveTarget; board?: { teamId: string; boardId: string } }
      output: WorkItemSummary
    }
    'work.comment': { input: { org: string; id: number; text: string }; output: WorkComment }
    'work.assign': {
      input: { org: string; id: number; rev: number; to: Assignee | null; board?: { teamId: string; boardId: string } }
      output: WorkItemSummary
    }
    'work.assignees': { input: { org: string; projectId: string; teamId: string }; output: { me: Assignee | null; members: Assignee[] } }
    'work.addTask': {
      input: { org: string; parentId: number; title: string; board?: { teamId: string; boardId: string } }
      output: { task: DetailTask; parent: WorkItemSummary }
    }
    'work.linkPr': {
      input: { org: string; id: number; rev: number; prUrl: string; board?: { teamId: string; boardId: string } }
      output: WorkItemSummary
    }
    'work.board': {
      input: { org: string; projectId: string; teamId: string; boardId?: string; everyone?: boolean; remember?: boolean }
      output: { board: BoardConfig; items: WorkItemSummary[]; message?: string; stale?: boolean; updatedAt: number; everyone: boolean }
    }
    'work.boards': { input: { org: string; projectId: string; teamId: string }; output: { id: string; name: string }[] }
    'work.openBoard': { input: { org: string }; output: { opened: boolean; message?: string } }
    'work.dismissNudge': { input: { org: string; itemId: number; prId: number }; output: { ok: true } }
    'work.nudgeRules': {
      input: { org: string; teamId: string; rules?: { branch: string; column: string }[] }
      output: { rules: { branch: string; column: string }[] }
    }
    'work.itemWorkspace': { input: { org: string; id: number }; output: ItemWorkspace }
    'work.startRepos': { input: { org: string; id: number; board?: { teamId: string; boardId: string } }; output: StartRepos }
    'work.cloneTargets': { input: { org: string }; output: CloneTargets }
    'work.startWork': { input: { org: string; id: number; board?: { teamId: string; boardId: string }; repo?: RepoPick; also?: string[] }; output: StartWorkResult }
    'work.startAgent': { input: { org: string; id: number }; output: StartAgentResult }
    'work.openWorkspace': { input: { workspaceId: string }; output: { opened: true } }
    'actions.list': { input: { target: ActionTarget; fresh?: boolean }; output: ActionList }
    'actions.preview': { input: ActionPreviewInput; output: ActionPreview | StartRefused }
    'actions.run': { input: ActionRunInput; output: ActionResult }
    'actions.handbacks': { input: { target: HandbackTarget }; output: Handback[] }
    'actions.publishReview': { input: PublishReviewInput; output: HandbackResult }
    'actions.createPr': { input: CreatePrInput; output: HandbackResult }
    'actions.dismissHandback': { input: { target: HandbackTarget; id: string }; output: { ok: true } }
    'setup.overview': { input: { org: string; projectId: string }; output: SetupOverview }
    'setup.run': { input: SetupRunInput; output: ActionResult }
    'setup.markSeen': { input: { org: string; projectId: string }; output: { ok: true } }
    'setup.fileText': { input: { org: string; projectId: string; source: 'project' | 'user'; file: string }; output: ActionFileText }
    'setup.trust': { input: { org: string; projectId: string; source: 'project' | 'user'; file: string; hash: string }; output: { ok: true } | StartRefused }
    'setup.writeFile': { input: WriteActionFileInput; output: HandbackResult }
    'work.cancelWorkspace': { input: ArmIdentity | { org?: undefined }; output: { ok: true } }
    'ui.visibility': {
      input: {
        surface: 'work' | 'board' | 'prs' | 'pipelines' | 'run' | 'releases' | 'pipelinesAll' | 'releasesAll'
        org: string
        visible: boolean
        board?: { teamId: string; boardId: string }
        run?: RunKey
      }
      output: { ok: true }
    }
    'prs.snapshot': { input: { org: string }; output: PrSnapshot }
    'prs.refresh': { input: { org: string }; output: PrSnapshot }
    'prs.approve': { input: { org: string; prs: PrKey[] }; output: { results: RowResult[] } }
    'prs.autoComplete': { input: { org: string; prs: PrKey[] }; output: { results: RowResult[] } }
    'prs.copy': { input: { text: string }; output: { copied: true } }
    'reviews.open': { input: ReviewKey; output: PrReview }
    'reviews.diff': { input: DiffRequest; output: FileDiff }
    'reviews.stats': { input: ReviewKey; output: PrStats }
    'reviews.context': { input: ReviewKey; output: PrContext }
    'reviews.commits': { input: ReviewKey; output: PrCommits }
    'reviews.vote': { input: ReviewKey & { vote: VoteChoice }; output: ReviewResult }
    'reviews.reply': { input: ReviewKey & { threadId: number; text: string }; output: ReviewResult }
    'reviews.setStatus': { input: ReviewKey & { threadId: number; status: 'fixed' | 'active' }; output: ReviewResult }
    'reviews.comment': { input: ReviewKey & { text: string; path?: string; line?: number }; output: ReviewResult }
    'reviews.completeOptions': { input: ReviewKey; output: CompleteOptions }
    'reviews.complete': { input: CompleteInput; output: CompleteResult }
    'reviews.cancelAutoComplete': { input: ReviewKey; output: ReviewResult }
    'reviews.setDraft': { input: ReviewKey & { draft: boolean }; output: ReviewResult }
    'reviews.edit': { input: ReviewKey & PrEdit; output: ReviewResult }
    'reviews.requeue': { input: ReviewKey & { evaluationId: string }; output: ReviewResult }
    'reviews.checkout': { input: ReviewKey; output: CheckoutResult }
    'reviews.openTab': { input: ReviewKey & { title: string }; output: { opened: boolean; message?: string } }
    'reviews.runPlan': { input: ReviewKey; output: PrRunView }
    'reviews.run': { input: ReviewKey & { install: boolean }; output: RunStatus }
    'reviews.stop': { input: ReviewKey; output: RunStatus }
    'reviews.showRun': { input: ReviewKey; output: { focused: boolean; message?: string } }
    'reviews.runInstall': { input: { install: boolean }; output: { ok: true } }
    'reviews.writeRunFile': { input: ReviewKey; output: RunWriteResult }
    'reviews.walkthrough': { input: ReviewKey; output: WalkthroughState }
    'reviews.walkthroughStart': { input: ReviewKey; output: WalkthroughStartResult }
    'reviews.walkthroughUnderstood': { input: WalkthroughUnderstoodInput; output: { ok: true; understood: number[] } | { ok: false; message: string } }
    'reviews.walkthroughCancel': { input: ReviewKey; output: { ok: true } }
    'reviews.walkthroughShow': { input: ReviewKey; output: { focused: boolean; message?: string } }
    'wiki.list': { input: { org: string }; output: WikiRef[] }
    'wiki.pages': { input: WikiPageRef; output: WikiLevel }
    'wiki.page': { input: WikiPageRef; output: WikiPage }
    'wiki.search': { input: Omit<WikiPageRef, 'path'> & { text: string }; output: { hits: WikiHit[]; total: number } }
    'wiki.openInTab': { input: WikiPageRef; output: { opened: boolean; message: string } }
    'wiki.edit': { input: WikiPageRef; output: { opened: boolean; message: string } }
    'wiki.drafts': { input: { org: string }; output: DraftSummary[] }
    'wiki.discard': { input: { key: string }; output: { ok: true; message: string } }
    'wiki.publish': { input: { key: string }; output: WikiResult }
    'wiki.resolve': { input: { key: string; choice: 'mine' | 'theirs' | 'merge' }; output: WikiResult }
    'runs.snapshot': { input: { org: string }; output: RunsSnapshot }
    'runs.refresh': { input: { org: string }; output: RunsSnapshot }
    'runs.watch': { input: { org: string; projectId: string; buildId: number; watched: boolean }; output: RunsSnapshot }
    'runs.decide': {
      input: { org: string; projectId: string; approvalId: string; decision: 'approved' | 'rejected'; comment: string }
      output: RunActionResult
    }
    'runs.retryStage': { input: { org: string; projectId: string; buildId: number; stageId: string }; output: RunActionResult }
    'runs.cancel': { input: { org: string; projectId: string; buildId: number }; output: RunActionResult }
    'runs.open': { input: { org: string; projectId: string; buildId: number }; output: { opened: boolean; message?: string } }
    'runs.view': { input: { org: string; projectId: string; buildId: number }; output: RunView }
    'runs.log': { input: { org: string; projectId: string; buildId: number; logId: number; first?: number }; output: LogChunk }
    'runs.tests': { input: { org: string; projectId: string; buildId: number; refresh?: boolean }; output: TestsView }
    'runs.screenshot': { input: { org: string; projectId: string; buildId: number; key: string; offset?: number }; output: ImageChunk }
    'runs.artifacts': { input: { org: string; projectId: string; buildId: number }; output: ArtifactSummary[] }
    'runs.download': { input: { org: string; projectId: string; buildId: number; artifact?: string; label?: string }; output: SavedFile }
    'runs.overview': { input: { org: string; projectId: string; refresh?: boolean }; output: PipelinesOverview }
    'runs.branches': { input: { org: string; projectId: string; pipelineId?: number; branches: string[] | null }; output: PipelinesOverview }
    'runs.starred': { input: { org: string; projectId: string; ids: number[] }; output: PipelinesOverview }
    'runs.changes': { input: { org: string; projectId: string; buildId: number }; output: ChangesView }
    'releases.overview': { input: ReleaseProject & { refresh?: boolean }; output: ReleasesOverview }
    'releases.starred': { input: ReleaseProject & { ids: number[] }; output: ReleasesOverview }
    'releases.changes': { input: ReleaseRef; output: ChangesView }
    'releases.snapshot': { input: ReleaseProject; output: ReleasesSnapshot }
    'releases.refresh': { input: ReleaseProject; output: ReleasesSnapshot }
    'releases.watch': { input: ReleaseRef & { watched: boolean }; output: { ok: true } }
    'releases.open': { input: ReleaseRef; output: { opened: boolean; message?: string } }
    'releases.view': { input: ReleaseRef; output: RunView }
    'releases.log': { input: ReleaseRef & { logId: number; first?: number }; output: LogChunk }
    'releases.tests': { input: ReleaseRef & { refresh?: boolean }; output: TestsView }
    'releases.screenshot': { input: ReleaseRef & { key: string; offset?: number }; output: ImageChunk }
    'releases.artifacts': { input: ReleaseRef; output: ArtifactSummary[] }
    'releases.download': { input: ReleaseRef & { artifact?: string; label?: string }; output: SavedFile }
    'files.reveal': { input: { path: string }; output: { revealed: boolean; message?: string } }
    'runs.openFile': {
      input: { org: string; projectId: string; buildId: number; path: string; line: number | null }
      output: { opened: boolean; path?: string; line?: number | null; message?: string }
    }
    'share.prefs': { input: { org: string; kind: ShareKind }; output: SharePrefsView }
    'share.send': { input: ShareRequest; output: { results: ShareResult[] } }
    'share.people': { input: { org: string; query: string; groups: boolean }; output: Identity[] }
    'share.channels': { input: {}; output: Channel[] }
    'share.addChannel': { input: { name: string; url: string }; output: Channel }
    'share.replaceChannel': { input: { id: string; url: string }; output: Channel }
    'share.removeChannel': { input: { id: string }; output: { ok: true } }
    'share.testChannel': { input: { id: string }; output: ShareResult }
  }
  interface PluginPanelEvents {
    'orgs.changed': { orgs: OrgStatus[] }
    'links.changed': LinkState
    'orgs.connectFailed': ConnectFailure
    'work.changed': WorkSnapshot
    'work.boardChanged': { org: string; teamId: string; boardId: string }
    'prs.changed': PrSnapshot
    'runs.changed': RunsSnapshot
    'runs.viewChanged': { org: string; buildId: number }
    'releases.changed': ReleasesSnapshot
    'releases.viewChanged': { org: string; releaseId: number }
    'work.detailsChanged': { org: string; id: number }
    'sprint.itemsChanged': { org: string; teamId: string; sprintId: string }
    'sprint.itemChanged': { org: string; id: number }
    'runs.overviewChanged': PipelinesOverview
    'releases.overviewChanged': ReleasesOverview
    'workspace.armChanged': ArmIdentity | null
    'work.workspaceReady': { org: string; itemId: number; workspaceId: string; branch: string }
    // A worktree in another repository joined an item's work.
    'work.siblingsChanged': { org: string; itemId: number }
    'work.agentWorking': { org: string; itemId: number }
    'actions.handbackChanged': HandbackTarget
    'reviews.runChanged': RunChange
    'reviews.walkthroughChanged': WalkthroughChange
  }
}
