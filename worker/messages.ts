import type { VoteChoice } from '../src/shared/reviews'
import type { FoundRef } from '../src/shared/setup'
import { MAX_DRAFTS } from '../src/shared/wiki'
import { AdoError } from './ado/http'

export { CHANNEL_NAME_TOO_LONG, TOO_MANY_ITEMS, TOO_MANY_PEOPLE } from '../src/shared/share/limits'

export const NOT_CONNECTED = 'Connect this organization first.'
export const INVALID_ORG_NAME = 'Invalid organisation name'
export const CONFLICT = "Someone else changed this item. It's been refreshed; try again."
export const GONE = "That work item no longer exists, or you can't see it."
export const LOAD_FAILED = "Couldn't load work items."
export const REOPEN_BOARD = 'Reopen this board and try again.'
export const UNKNOWN_COLUMN = "That column isn't on this board."
export const UNKNOWN_LANE = "That lane isn't on this board."
export const UNMAPPED_TYPE = "This item type isn't on the board. Move it by state instead."
export const MOVE_BY_COLUMN = 'Move this item by column.'
export const INCOMPLETE_CONFIG = "This board's configuration is incomplete. Try refreshing."
export const LAST_BOARD = 'Showing the last loaded board.'
export const SHOWING_SAVED = 'Showing what was saved last time. Refreshing…'
export const CHIPS_NEED_CODE_READ = 'Linked PR status needs Code (Read) access.'
export const TASKS_NOT_LOADED = "Couldn't load the tasks under your items. They show after the next refresh."
export const NOT_A_PR = "That isn't an Azure DevOps pull request link."
export const EMPTY_COMMENT = 'Write a comment first.'
export const BAD_ASSIGNEE = 'Choose someone from the list.'
export const EMPTY_TASK_TITLE = 'Write a title for the task first.'
export const TASK_TITLE_TOO_LONG = 'A task title can be at most 255 characters.'
export const UNKNOWN_AUTHOR = 'Unknown'
export const REST_IN_ADO = '… open in Azure DevOps for the rest'
export const NO_LOCAL_WORKSPACE = 'Open a local workspace first, or use + → Azure DevOps board.'
export const BAD_SPRINT = "That sprint board can't be opened."
export const NO_LOCAL_WORKSPACE_SPRINT = 'Open a local workspace first; the sprint board opens in a tab there.'
export const EMPTY_TITLE = 'A work item needs a title.'
export const BAD_FIELD = "That field can't be edited here."
export const BAD_HOURS = 'Hours must be a number from 0 to 10,000.'
export const BAD_BOARD = "That board can't be opened."
export const NO_ITEM_WORKSPACE = 'This item has no workspace in Orca yet. Start a workspace and agent first.'
export const AGENT_STARTING = 'An agent is already starting for this item.'
export const STILL_CREATING = "This item's workspace is still being created. If Orca's terminal shows an error, try again in two minutes."
export const REPO_GONE = "That repository isn't in Orca any more. Choose another."
export const NO_TERMINAL_HOME = 'Cloning needs a workspace in Orca to run in. Open any folder in Orca, then try again.'
export const CLONE_FOLDER_SETTING = '"Folder for new clones" must be a full path, such as ~/orca/repos.'
export const CLONE_NAME_UNSAFE = "This repository's name can't be used as a folder name. Clone it yourself and add it to Orca."
export const CLONE_URL_UNSAFE = "The plugin can't build a safe clone address for this repository. Clone it yourself and add it to Orca."
export const NO_GIT = "Git wasn't found, so the plugin can't clone. Install Git, then try again."
export const CLONE_GONE = 'Azure DevOps no longer lists that repository. Choose another.'
export const CLONE_RELOAD = 'The repository list needs reloading. Choose the repository to clone again.'
export const REPOS_UNLISTED = "Azure DevOps didn't list this organisation's repositories, so the plugin can't clone from it. Clone the repository yourself and add it to Orca."
export const BAD_AGENT = 'Default agent must be an agent name such as claude or codex.'
export const TERMINAL_REFUSED = "Orca didn't let the plugin open a terminal. Update the plugin and approve its access in Settings → Plugins."
export const CREATE_REFUSED = "Orca didn't let the plugin create a workspace or start an agent. Update the plugin and approve its access in Settings → Plugins."
export const NO_PROJECT = "Orca didn't say which project that repository is in. Update Orca, then try again."
export const COMMAND_TOO_LONG = 'The command for this item is too long for Orca. Shorten the branch name template.'
export const LINK_NOT_SAVED = "Couldn't save the link between a workspace and its work item."
export const PROMPT_NOT_SAVED = "Couldn't save the agent's prompt in ~/.orca-azure-devops/starts. Check that folder's permissions."
export const START_FILES_NOT_REMOVED = "Couldn't remove a start file in ~/.orca-azure-devops/starts."
export const READ_AT_LINK = 'Read the description and acceptance criteria at the link above.'
export const ACTION_GONE = 'That action is gone or no longer applies here. The list has been refreshed.'
export const ACTION_RUNNING = 'This action is already starting. Wait for it to finish.'
export const RUN_NO_REPO = "This run doesn't build an Azure Repos Git repository, so it has no workspace to run in."
export const RUN_NOT_A_BRANCH = "This run built a tag or another ref, not a branch, so there's no branch to work on."
export const RELEASE_NO_REPO = "This release's primary artifact isn't a build of an Azure Repos Git repository, so it has no workspace to run in."
export const RELEASE_NOT_A_BRANCH = "This release's primary artifact was built from a tag or another ref, not a branch, so there's no branch to work on."

export function prNoWorkspace(branch: string): string {
  return `No Orca workspace is on ${branch} yet. Check out the pull request first.`
}

export function runNoWorkspace(branch: string): string {
  return `No Orca workspace is on ${branch} yet. Check out that branch first.`
}
export const ACTION_CHANGED = 'The action file changed since you saw it. Look at it again before running it.'
export const ACTION_UNTRUSTED = 'Review this action and trust it before it runs.'
export const actionInputMissing = (titles: string[]) => `Fill in ${titles.join(', ')} in Customize first.`
export const actionCustomBad = (what: string) => `Customize: ${what}`
export const ACTION_BRANCH_FIXED = "This action works on an existing branch, so its branch name can't be changed."
export const ACTION_MODEL_IGNORED = 'Only copilot and claude are given a model; this CLI uses its own.'
export const ACTION_NEEDS_REPO = 'Choose a repository for the new workspace first.'
export const actionRepoNotInOrca = (repo: string) => `${repo} has no worktree in Orca yet, and an action can't add one. Untick it, or start the work with Start.`
export const ACTION_PROMPT_TOO_LONG = "This action's prompt is too long for Orca to send. Move text into context files."
export const ACTION_NOT_LISTED = "Orca created the workspace but didn't list it, so no context was written and no agent started. Run the action again."
export const CONTEXT_OUTSIDE = "The workspace's .orca-ado folder leads outside it or is in the way, so the action's context wasn't written."
export function contextNotWritten(reason: string): string {
  return `The action's context files couldn't be written, so the agent wasn't started: ${reason}`
}
export function agentNotFound(name: string, cli: string): string {
  const places = cli === 'claude' ? '.claude/agents or ~/.claude/agents' : '.github/agents or ~/.copilot/agents'
  return `Agent "${name}" isn't in ${places}, as far as the plugin can see.`
}
export const NOT_ON_WINDOWS = "Cloning a repository from an item isn't supported on Windows yet."
export const ONLY_MAC_AND_LINUX = 'Cloning a repository from an item works on macOS and Linux only for now.'
export const ONLY_BASH_AND_ZSH = 'Cloning a repository from an item works with the bash and zsh shells only for now.'
export const SETTINGS_READ_FAILED = "Couldn't read settings; keeping the previous values."
export const LINK_PROJECT_GONE = "That Azure DevOps project doesn't exist, or you can't see it."
export const LINK_TEAM_GONE = "That team doesn't exist anymore. Pick another."
export const LINK_ORCA_PROJECT_GONE = "That Orca project isn't open in Orca anymore."
export const NOT_LINKED = "No Orca project is linked to this file's Azure DevOps project. Link one in the Azure DevOps panel first."
export function linkNotSignedIn(org: string): string {
  return `Sign in to ${org} first.`
}
export const FIND_PEOPLE_NEEDS_ACCESS = 'Finding people needs Graph (Read) and Identity (Read) access.'
export const PRS_TRIMMED = 'Showing the newest pull requests only.'
export const PRS_NEED_CODE_READ = 'Pull requests need Code (Read) access.'
export const PRS_LOAD_FAILED = "Couldn't load pull requests."
export const PRS_WORK_ITEMS_NEED_ACCESS = 'Linked work items need more access, so sets are grouped by branch only.'
export const PRS_CHECKS_NEED_ACCESS = 'Build and policy status need more access.'
export const PR_SKIPPED_COMPLETED = "Skipped: it's completed."
export const PR_SKIPPED_ABANDONED = "Skipped: it's abandoned."
export const PR_SKIPPED_DRAFT = "Skipped: it's a draft. Publish it first."
export const PR_ALREADY_APPROVED = 'Already approved.'
export const PR_APPROVED = 'Approved.'
export const PR_ALREADY_AUTO_COMPLETE = 'Already set to auto-complete.'
export const PR_AUTO_COMPLETE_SET = 'Auto-complete set.'
export const PR_BRANCH_KEPT_UNCHECKED = `${PR_AUTO_COMPLETE_SET} Source branch kept: couldn't check for other pull requests.`
export const COPY_NEEDS_TOOL = 'Copying needs wl-clipboard or xclip.'
export const COPY_FAILED = "Couldn't copy to the clipboard."
export const NOTHING_TO_COPY = 'Nothing to copy.'
export const COPIED_RICH = 'Copied as rich text.'
export const COPIED_HTML = 'Copied as rich text (HTML only).'
export const WEBHOOK_URL_EMPTY = 'Paste the webhook URL from Teams Workflows.'
export const WEBHOOK_URL_INVALID = "That isn't a valid https webhook URL."
export const CHANNEL_NAME_EMPTY = 'Name the channel.'
export const CHANNEL_NAME_TAKEN = 'You already have a channel with that name.'
export const CHANNEL_LIMIT = 'You can add up to 20 channels.'
export const CHANNEL_GONE = 'That channel no longer exists.'
export const CHANNEL_URL_MISSING = "This channel's webhook URL is missing. Replace it."
export const SECRETS_UNAVAILABLE = "Orca can't store secrets on this system, so Teams channels are unavailable."
export const TEAMS_THROTTLED = 'Teams is throttling posts. Try again in a minute.'
export const TEAMS_UNREACHABLE = "Couldn't reach Teams."
export const CARD_TOO_LARGE = 'Too much to post at once. Share fewer items.'
export const CHANNEL_TEST_INTRO = 'Azure DevOps for Orca can post to this channel.'
export const CHANNEL_TEST_SENT = "Sent (accepted). Teams doesn't confirm delivery; check the channel."
export const NO_REVIEWERS_CHOSEN = 'Choose people to add as reviewers.'
export const NOTHING_TO_SHARE = 'Choose at least one item to share.'
export const NO_PULL_REQUESTS_FOR_REVIEWERS = 'There are no pull requests to add reviewers to.'
export const SHARE_PREFS_NOT_SAVED = "Couldn't save the share choices."
export const CHANNEL_SECRET_LEFT = "Couldn't remove the saved URL of a Teams channel that failed to save."
export const UNKNOWN_SHARE_KIND = "That can't be shared."
export const NOTIFY_FAILED = "Couldn't show a desktop notification."
export const FILTER_NOT_SAVED = "Couldn't save this board's filter."
export const MORE_UPDATES_BODY = 'Open the Pipelines tab in the Azure DevOps panel to see them.'
export const MORE_PR_UPDATES_BODY = 'Open the PRs tab in the Azure DevOps panel to see them.'
export const PR_COMMENTS_UNREAD = "Couldn't read the comments on your pull requests for notifications."
export const YOU_CAN_APPROVE = 'You can approve it.'
export const RUNS_TRIMMED = 'Showing the newest runs only.'
export const RUNS_NEED_BUILD_READ = 'Pipelines need Build (Read) access.'
export const RUNS_LOAD_FAILED = "Couldn't load pipeline runs."
export const RELEASES_NEED_READ = 'Releases need Release (Read) access.'
export const RELEASES_MORE_BODY = 'Open the Releases tab in the Azure DevOps panel to see them.'
export const RELEASES_LOAD_FAILED = "Couldn't load releases."
export const BAD_BRANCHES = 'Name up to 5 branches, separated by commas.'
export const BAD_STARRED = 'You can star up to 50 items.'
export const CHANGES_LOAD_FAILED = "Couldn't load the changes in this run."
export const CHANGES_NOT_BUILD = "This release's primary artifact isn't a pipeline run, so its changes aren't known."
export const CHANGES_FIRST_RELEASE = 'Changes in the build this release deploys.'
export const changesSince = (release: string, version: string): string => `Changes since ${release}${version ? ` (${version})` : ''}.`
export const BAD_RELEASE = "That isn't an Azure DevOps release."
export const RELEASE_NO_STAGE = 'That stage is not in this release.'
export const RELEASE_STAGE_NO_LOGS = 'That stage has no logs yet.'
export const NO_LOCAL_WORKSPACE_RELEASE = 'Open a local workspace first; releases open in a tab there.'
export const APPROVALS_NEED_ACCESS = 'Pending approvals need more access, so Needs me may be incomplete.'
export const APPROVALS_UNREADABLE = "Some pending approvals couldn't be read, so Needs me may be incomplete."
export const APPROVAL_ENVIRONMENTS_UNREAD = "Some approval environments couldn't be read."
export const TOO_MANY_WATCHED = 'You can watch up to 20 runs.'
export const RUN_ALREADY_FINISHED = 'This run has already finished.'
export const RUN_GONE = "That run no longer exists, or you can't see it."
export const COMMENT_TOO_LONG = 'Keep the comment under 1,000 characters.'
export const APPROVAL_NOT_PENDING = 'This approval is no longer pending.'
export const APPROVED = 'Approved.'
export const REJECTED = 'Rejected.'
export const STAGE_GONE = "That stage isn't in this run any more."
export const STAGE_NOT_RETRYABLE = 'Only a failed or canceled stage of a finished run can be rerun.'
export const RUN_ALREADY_CANCELLING = 'The run is already cancelling.'
export const RUN_CANCELLING = 'Cancelling the run.'
export const BAD_RUN = "That run can't be opened."
export const NO_LOCAL_WORKSPACE_RUN = 'Open a local workspace first; runs open in a tab there.'
export const BAD_PR_TAB = "That pull request can't be opened."
export const NO_LOCAL_WORKSPACE_PR = 'Open a local workspace first; pull requests open in a tab there.'
export const NO_LOCAL_WORKSPACE_FILE = 'Open a local workspace first.'
export const RUN_TRIMMED = 'Some issue details were left out to keep this run view small.'
export const RUN_CUT = 'Some steps were left out to keep this run view small.'
export const NOT_A_FILE_PATH = "That isn't a file path Orca can open."
export const GIT_REMOTES_FAILED = "Couldn't read the git remotes of a local workspace."
export const MARKDOWN_CUT_NOTE = 'The rest is in Azure DevOps.'
export const DIFF_BINARY = "Binary file; it isn't shown here."
export const DIFF_TOO_LARGE = 'This file is too large to show here. Check out the branch in Orca to see it.'
export const DIFF_TOO_MANY = 'Too many changes to show here. Check out the branch in Orca to see this diff.'
export const DIFF_NO_TEXT_CHANGES = 'No text changes in this file.'
export const REVIEW_PR_GONE = "That pull request no longer exists, or you can't see it."
export const REVIEW_TRIMMED = 'Some comments were left out to keep this view small. Open the pull request in Azure DevOps to see them all.'
export const DIFF_NO_BASE =
  "Azure DevOps hasn't worked out this pull request's base yet, so the diff can't be shown. Refresh in a moment, or check the branch out in Orca."
export const REVIEW_FILES_CAPPED = 'More than 1,000 files changed. Open the pull request in Azure DevOps, or check it out in Orca, to see them all.'
export const FILE_NOT_IN_PR = "That file isn't changed in this pull request any more."
export const PR_WORK_ITEMS_FAILED = "Couldn't read the work items linked to this pull request."
export const PR_CHECKS_FAILED = "Couldn't read the checks on this pull request."
export const REVIEW_PR_CLOSED = 'This pull request is no longer active.'
export const REVIEW_DRAFT_NO_VOTES = 'Votes are off while a pull request is a draft.'
export const COMPLETE_DRAFT = 'Publish this draft before completing it.'
export const COMPLETE_NO_COMMIT = "Couldn't tell which commit this tab shows. Refresh, then complete again."
export const COMPLETE_NEEDS_REASON = 'Give a reason for bypassing the branch policies.'
export const COMPLETE_BAD_STRATEGY = 'Pick a merge strategy.'
export const COMPLETED = 'Completed.'
export const COMPLETING = 'Completing… Azure DevOps is still merging.'
export const MERGE_CONFLICTS = "Azure DevOps couldn't merge: the branches have conflicts."
export const MERGE_FAILED = "Azure DevOps couldn't merge this pull request."
export const AUTO_COMPLETE_CANCELED = 'Auto-complete canceled.'
export const AUTO_COMPLETE_ALREADY_OFF = 'Auto-complete was already off.'
export const PR_PUBLISHED = 'Published — reviewers can vote now.'
export const PR_MARKED_DRAFT = 'Marked as draft.'
export const PR_ALREADY_DRAFT = 'Already a draft.'
export const PR_ALREADY_PUBLISHED = 'Already published.'
export const EDIT_ONE_FIELD = 'Change either the title or the description.'
export const TITLE_EMPTY = "The title can't be empty."
export const TITLE_TOO_LONG = 'Keep the title to 400 characters or fewer.'
export const DESCRIPTION_TOO_LONG = 'Keep the description to 4,000 characters or fewer.'
export const EDIT_NO_CHANGES = 'No changes to save.'
export const TITLE_SAVED = 'Title saved.'
export const DESCRIPTION_SAVED = 'Description saved.'
export const BUILD_QUEUED = 'Build queued.'
export const CHECK_CHANGED = 'This check changed. Refresh to see it.'
export const REVIEW_COMMENT_TOO_LONG = 'Keep the comment to 10,000 characters or fewer.'
export const THREAD_GONE = 'That comment thread no longer exists.'
export const REPLIED = 'Reply posted.'
export const ALREADY_RESOLVED = 'This thread is already resolved.'
export const ALREADY_ACTIVE = 'This thread is already active.'
export const RESOLVED = 'Resolved.'
export const REACTIVATED = 'Reactivated.'
export const COMMENTED = 'Comment posted.'
export const BINARY_NO_LINES = 'Binary files take comments on the whole file only.'
export const LINE_UNCHECKED = 'This file is too large to check the line. Comment on the whole file, or comment in Azure DevOps.'
export const NO_LINES = 'This file has no lines; comment on the whole file instead.'
export const CHECKOUT_FORK = "This pull request comes from a fork. Check it out from the fork's repository instead."
export const CHECKOUT_NEEDS_GIT_PROJECT =
  "This repository is open in Orca only as a folder, which can't create worktrees. Open it as a git project in Orca, then press Check out in Orca again."
export const ARM_ANY_PROJECT = 'Create it before any other new workspace: the next one, in any project, gets this branch.'
export const WIKIS_LOAD_FAILED = "Couldn't load wikis."
export const WIKI_NEEDS_READ = 'The wiki needs Wiki (Read) access.'
export const UNKNOWN_WIKI = "That wiki no longer exists, or you can't see it."
export const WIKI_PAGE_GONE = 'This page was moved or deleted in Azure DevOps.'
export const WIKI_READ_ONLY = 'This wiki is published from a repository. Edit its files there.'
export const WIKI_SEARCH_UNAVAILABLE = "Wiki search isn't available in this organization."
export const BAD_TAB_FILE = "That file name can't be used."
export const DRAFT_OUTSIDE = 'The wiki draft folder leads outside this workspace, so nothing was written.'
export const READER_OUTSIDE = "The .orca-ado folder leads outside this workspace or is in the way, so the page wasn't opened."
export const DRAFT_WORKSPACE_GONE = 'The workspace holding this draft is gone. Discard the draft to edit the page again.'
export const NO_LOCAL_WORKSPACE_WIKI = 'Open a local workspace first; wiki pages open in a tab there.'
export const WIKI_PAGE_TOO_LARGE = 'This page is too large to edit here. Edit it in Azure DevOps.'
export const READER_CUT_NOTE = 'This page is too long to show here in full. Open it in Azure DevOps to read the rest.'
export const TOO_MANY_DRAFTS = `You have ${MAX_DRAFTS} wiki drafts. Publish or discard some first.`
export const DRAFT_FILE_TAKEN = 'Another draft already uses that file name. Publish or discard it first.'
export const DRAFT_DISCARDED = 'Draft discarded.'
export const DRAFT_GONE = 'That draft no longer exists.'
export const DRAFT_FILE_NOT_REMOVED = "Couldn't remove a wiki draft file."
export const DRAFT_BUSY = 'This draft is already being published.'
export const DRAFT_FILE_GONE = 'The draft file is gone. Press Edit to start again.'
export const DRAFT_KEPT = 'Your draft is kept.'
export const DRAFT_BASE_GONE = `The draft's base copy is gone, so it can't be compared. ${DRAFT_KEPT}`
export const NOTHING_TO_PUBLISH = 'Nothing to publish yet. Save your changes in the editor first.'
export const MERGE_NOT_SAVED = "Your draft hasn't changed since their version opened. Copy what you need into it and save, or choose Publish mine."
export const WIKI_CONFLICT = 'Someone changed this page in Azure DevOps after you started editing.'
export const PUBLISHED = 'Published.'
export const PUBLISHED_OVER = `${PUBLISHED} Their changes were replaced.`
export const TOOK_THEIRS = 'Your draft now holds their version.'

export const VOTED: Record<VoteChoice, string> = {
  approve: PR_APPROVED,
  suggestions: 'Approved with suggestions.',
  waitForAuthor: 'Marked as waiting for the author.',
  reject: REJECTED
}

export const ALL_JOBS_STAGE = 'All jobs'

export const MALFORMED = {
  workItem: 'Azure DevOps returned an unexpected work item response.',
  pullRequest: 'Azure DevOps returned an unexpected pull request response.',
  comment: 'Azure DevOps returned an unexpected comment response.',
  boardConfig: 'Azure DevOps returned an unexpected board configuration.',
  identity: 'Azure DevOps returned an unexpected identity response.',
  build: 'Azure DevOps returned an unexpected pipeline run response.',
  timeline: 'Azure DevOps returned an unexpected run timeline.',
  log: 'Azure DevOps returned an unexpected log response.',
  approval: 'Azure DevOps returned an unexpected approval response.',
  review: 'Azure DevOps returned an unexpected pull request review response.',
  wiki: 'Azure DevOps returned an unexpected wiki response.',
  tests: 'Azure DevOps returned an unexpected test results response.',
  artifact: 'Azure DevOps returned an unexpected artifact response.',
  release: 'Azure DevOps returned an unexpected release response.'
} as const

export const ENTRA = {
  browserCancelled: 'Sign-in was cancelled in the browser.',
  consent: "Your organization hasn't approved this app yet. Ask an admin to grant consent (see the README's admin guide).",
  appNotFound: "Microsoft can't find this app for your organization. Check the app (client) ID, or ask an admin to allow the app in your tenant.",
  redirect: "The app registration doesn't allow this sign-in. Ask an admin to add http://localhost under Mobile and desktop applications.",
  publicClient: "The app registration lists http://localhost under Web or Single-page application, so Microsoft treats this sign-in as a web app. Ask an admin to move it to Mobile and desktop applications (see the README's admin guide).",
  apiPermission: "The app registration doesn't include the Azure DevOps permission. Ask an admin to add it (see the README's admin guide).",
  wrongDirectory: "That account isn't in this organization's directory. Sign in again and pick your work account.",
  unreachable: "Couldn't reach Microsoft sign-in.",
  malformed: 'Microsoft sign-in returned an unexpected response.',
  noClientId: 'Set the app (client) ID for Microsoft sign-in in Settings → Azure DevOps. The README explains how an admin creates it.',
  badClientId: "The app (client) ID in Settings → Azure DevOps isn't a valid ID. Copy it again from the app registration.",
  badTenant: "The Microsoft sign-in tenant in Settings → Azure DevOps isn't a tenant ID or domain.",
  listenFailed: "Couldn't start the sign-in on this computer. Try again.",
  notSaved: "Couldn't keep the sign-in in Orca's encrypted secrets.",
  rotateNotSaved: "Couldn't save a renewed Microsoft sign-in; the previous one is kept."
} as const

export const SIGN_IN_FINISH_FAILED = 'Finishing a sign-in failed; the organization keeps its last status.'

export function entraFailed(code: string | null): string {
  return code ? `Microsoft sign-in failed (${code}).` : 'Microsoft sign-in failed.'
}

export const REDIRECT_PAGE = {
  title: 'Azure DevOps for Orca',
  done: "You're signed in. You can close this tab and go back to Orca.",
  failed: "Sign-in didn't finish. Go back to Orca to see why.",
  stale: 'This sign-in page is out of date. Start again in Orca.',
  notHere: 'Nothing here.'
} as const

export const NETWORK = {
  proxyInvalid: "The HTTPS proxy setting isn't an http:// or https:// address, so it's ignored.",
  proxyPassword: "Proxy passwords aren't supported, so the HTTPS proxy setting is ignored.",
  caUnreadable: "Couldn't read the extra CA certificates file, so it's ignored.",
  caInvalid: "The extra CA certificates file isn't a PEM file of certificates, so it's ignored.",
  proxyInUse: 'Using the HTTPS proxy from Settings.',
  proxyUnsupported: "This version of Orca can't apply the HTTPS proxy setting, so it's ignored.",
  caUnsupported: "This version of Orca can't apply the certificate settings, so they're ignored.",
  applyFailed: "Couldn't apply the network settings."
} as const

export function diffWindow(lines: number): string {
  return `Showing ${lines.toLocaleString('en-US')} lines around the part you expanded; the whole diff is too large. Check out the branch in Orca for the rest.`
}

export function diffCut(lines: number): string {
  return `Showing the first ${lines.toLocaleString('en-US')} lines of this diff. Check out the branch in Orca for the rest.`
}

export function alreadyVoted(phrase: string): string {
  return `You already voted: ${phrase}.`
}

export function votedAs(phrase: string): string {
  return `Azure DevOps recorded your vote as ${phrase}.`
}

export function lineOutOfRange(lines: number): string {
  return `Pick a line from 1 to ${lines}.`
}

export const HANDBACK_BUSY = 'This draft is being published already.'
export const HANDBACK_GONE = "That draft is gone. Close and reopen this view to see what's left."
export const HANDBACK_CHANGED = 'The agent changed its draft since this view loaded. Check the new draft, then try again.'
export const NOTHING_CHOSEN = 'Choose at least one comment to publish.'
export const NO_PR_CHOSEN = 'Choose at least one pull request to create.'
export const HANDBACK_NO_BRANCH = "The workspace isn't on a branch, so there's nothing to open a pull request from."
export const HANDBACK_NO_REMOTE = "The workspace's repository isn't in Azure DevOps, so the pull request can't be created here."
export const NO_TARGET_BRANCH = 'Enter the branch to merge into.'
export const SAME_BRANCH = "A branch can't be merged into itself. Choose another target branch."
export const HANDBACK_WORKSPACE_GONE = 'The workspace this draft was written in is gone.'

export function outputTooLarge(kb: number): string {
  return `output.json is larger than ${kb} KB.`
}

export function pushFirst(branch: string): string {
  return `Push the branch first: ${branch} isn't in Azure DevOps yet.`
}

export function targetMissing(branch: string): string {
  return `The target branch ${branch} isn't in Azure DevOps.`
}

export function prCreated(id: number): string {
  return `Pull request !${id} created.`
}

export function prsCreated(ids: readonly number[]): string {
  return ids.length === 1 ? prCreated(ids[0]) : `Pull requests ${ids.map(id => `!${id}`).join(', ')} created.`
}

export function prRepoNotFound(repo: string): string {
  return `None of this item's worktrees is in ${repo}, so its pull request can't be created. Untick it, or add the worktree and check again.`
}

export function prsPartly(ids: readonly number[], total: number, problem: string): string {
  return `Created ${ids.map(id => `!${id}`).join(', ')} (${ids.length} of ${total}), then: ${problem} Create again to make the rest.`
}

export function prOfRepo(repo: string, problem: string): string {
  return `${repo}: ${problem}`
}

export function reviewPublished(count: number, general: number): string {
  const comments = `${count} comment${count === 1 ? '' : 's'}`
  return general === 0 ? `Published ${comments}.` : `Published ${comments}; ${general} went on the whole pull request because their file or line isn't in it.`
}

export function reviewPartly(done: number, total: number, problem: string): string {
  return `Published ${done} of ${total} comments, then: ${problem} Publish again to post the rest.`
}

export function handbackReadyTitle(actionTitle: string): string {
  return `${actionTitle}: draft ready`
}

export function handbackReadyBody(output: 'reviewComments' | 'pullRequestDraft' | 'actionFiles' | 'walkthrough', place: string): string {
  if (output === 'walkthrough') return `The walkthrough of ${place} is ready. Open the pull request in Azure DevOps to read it.`
  if (output === 'actionFiles') return `The setup agent's proposed action files are ready. Open ${place} in Azure DevOps to check them and write the ones you want.`
  return output === 'reviewComments'
    ? `The agent's review of ${place} is ready. Open the pull request in Azure DevOps to check it and publish.`
    : `The agent's pull request draft for ${place} is ready. Open the work item in Azure DevOps to check it and create the pull request.`
}

export function postedGeneral(problem: string): string {
  return `Posted on the whole pull request instead: ${problem}`
}

export function commentedOn(path: string, line: number | null): string {
  return `Comment posted on ${path}${line === null ? '' : `, line ${line}`}.`
}

export function renamedFrom(path: string): string {
  return `Renamed from ${path}.`
}

export function openedCheckout(name: string, source: string): string {
  return `Opened ${name}. It's already on ${source}.`
}

export const WORKSPACE_NOT_LISTED = "Orca didn't list the new workspace"

export function createdCheckout(source: string): string {
  return `Created a workspace on ${source} and opened it.`
}

export function autoCreateFailed(reason: string): string {
  return `Couldn't create it automatically: ${reason.trim().replace(/[.\s]+$/, '')}.`
}

export function armedCheckout({ repo, branch, base, prId, target }: { repo: string; branch: string; base: string; prId: number; target: string }): string {
  return (
    `Now create a new workspace in Orca from the ${repo} project. It will check out ${branch} from ${base} (or ${branch}-2 if that name is taken), ` +
    `the source of Pull Request ${prId}. To review it, set Source Control's compare base to ${target}.`
  )
}

export function openedDraft(title: string): string {
  return `Opened ${title} in Orca. Save your changes there, then press Publish here.`
}

export function openedReader(title: string): string {
  return `Opened ${title} in a tab.`
}

export function readerBanner(title: string, editable: boolean): string {
  return editable
    ? `*A read-only copy of ${title}. To change it, use Edit in Orca in the Azure DevOps sidebar.*`
    : `*A read-only copy of ${title}. To change it, edit the page in its repository.*`
}

export function draftPathTaken(path: string): string {
  return `Can't create a draft for this page because ${path} in .orca-ado/wiki is already in use. Publish or discard the drafts there first.`
}

export function draftNotUpdated(reason: string): string {
  return `Your draft couldn't be updated to match: ${reason}`
}

export function openedTheirs(name: string): string {
  return `Opened their version as ${name}. Copy what you need into your draft, save it, then press Publish.`
}

export function noBoardNamed(name: string): string {
  return `The team has no board named "${name}".`
}

export function showingNewest(count: number): string {
  return `Showing the ${count.toLocaleString('en-US')} most recently changed items.`
}

export function keptBranch(prId: number): string {
  return `${PR_AUTO_COMPLETE_SET} Source branch kept: Pull Request ${prId} also uses it.`
}

export function alreadySetWillDelete(prId: number): string {
  return `${PR_ALREADY_AUTO_COMPLETE} It will delete the source branch Pull Request ${prId} also uses; turn that off in Azure DevOps.`
}

export function siblingWillDelete(prId: number): string {
  return `${PR_AUTO_COMPLETE_SET} Pull Request ${prId} will delete the shared source branch when it completes.`
}

export function sentTo(name: string): string {
  return `Sent to ${name} (accepted).`
}

export function httpRefused(status: number): string {
  return `Teams didn't accept the post (HTTP ${status}). If the workflow changed, replace its URL.`
}

export function sharedBy(name: string): string {
  return `Shared by ${name} from Orca`
}

export function addedReviewers(names: string[], count: number): string {
  return `Added ${names.join(', ')} to ${count} ${count === 1 ? 'pull request' : 'pull requests'}.`
}

export function alreadyReviewer(name: string, prId: number): string {
  return `${name} is already on Pull Request ${prId}.`
}

export function reviewerNotAdded(name: string, prId: number, reason: string): string {
  return `Couldn't add ${name} to Pull Request ${prId}: ${reason}`
}

export function runFailedTitle(pipeline: string): string {
  return `${pipeline} failed`
}

const FINISHED_PHRASE = { succeeded: 'succeeded', warning: 'finished with warnings', canceled: 'was canceled' } as const

export function runFinishedTitle(pipeline: string, state: keyof typeof FINISHED_PHRASE): string {
  return `${pipeline} ${FINISHED_PHRASE[state]}`
}

export function approvalTitle(pipeline: string): string {
  return `${pipeline} is waiting for approval`
}

export function runBody(org: string, runNumber: string, branch: string, detail?: string): string {
  return `${org} · ${runNumber} on ${branch}${detail ? ` · ${detail}` : ''}`
}

export function failedAt(stage: string): string {
  return `failed at ${stage}`
}

export function waitingAt(place: string): string {
  return `waiting at ${place}`
}

export function moreRunUpdates(count: number): string {
  return `${count} more pipeline ${count === 1 ? 'update' : 'updates'}`
}

export function reviewRequestedTitle(prId: number): string {
  return `Review requested: Pull Request ${prId}`
}

export function reviewRequestedBody(title: string, author: string, repo: string, team: string | null = null): string {
  return `${title}\n${author} · ${repo}${team ? ` · for ${team}` : ''}`
}

export function newCommentsTitle(prId: number, count: number): string {
  return count === 1 ? `New comment on Pull Request ${prId}` : `${count} new comments on Pull Request ${prId}`
}

export function newCommentBody(commenter: string, text: string): string {
  return text ? `${commenter}: ${text}` : commenter
}

export function morePrUpdates(count: number): string {
  return `${count} more pull request ${count === 1 ? 'update' : 'updates'}`
}

export function approvedNeedsMore(count: number): string {
  return `${APPROVED} It still needs ${count} more ${count === 1 ? 'approval' : 'approvals'}.`
}

export function rerunning(stage: string): string {
  return `Rerunning ${stage}.`
}

export function yourShellIs(name: string): string {
  return `${ONLY_BASH_AND_ZSH} Yours is ${name}.`
}

export function cloneFolderTaken(folder: string, repo: string): string {
  return `${folder} already exists and isn't a clone of ${repo}. Move it, or change "Folder for new clones", then try again.`
}

export const NO_GIT_WORKTREE = "Git wasn't found, so the plugin can't make a worktree for the agent. Install Git, then try again."

export function worktreeNotMade(branch: string, why: string): string {
  return `Couldn't make a worktree on ${branch}: ${why}.`
}

export function worktreeInCheckout(folder: string, checkout: string): string {
  return `${folder} is inside the git checkout ${checkout}, which would see the worktree as new files. Link a project folder that isn't a git checkout`
}

export function worktreeNotMoved(branch: string, from: string, why: string): string {
  return `Couldn't move the worktree on ${branch} from ${from} into the project folder, so the agent works there: ${why}`
}

export function noTabHome(repo: string): string {
  return `Open the project folder linked to this Azure DevOps project in Orca, or a workspace of ${repo}, so the agent has a place to open its tab.`
}

export const CHECKOUT_GONE = "That repository's folder isn't a git checkout any more. Choose another."

export function checkoutFolderNotYours(folder: string): string {
  return `${folder} belongs to another user, so the plugin won't add it to Orca.`
}

export function checkoutUnsafe(folder: string): string {
  return `${folder} has a control character in its path, so the plugin won't add it to Orca. Rename the folder, then try again.`
}

export function cloneFolderNotYours(folder: string): string {
  return `${folder} belongs to another user, so the plugin won't add it to Orca. Move it, or change "Folder for new clones", then try again.`
}

export function stillCloning(repo: string, itemId: number): string {
  return `${repo} is still being cloned (terminal "ADO #${itemId}"). Try again once it closes.`
}

export function cloneRootFailed(root: string): string {
  return `Couldn't create ${root}. Check "Folder for new clones".`
}

export function cloneRootUnsafe(root: string): string {
  return `${root} must be a folder only you can change. Check its owner and permissions, or change "Folder for new clones".`
}

export function noRepoWorkspace(repo: string): string {
  return `Open a local workspace of ${repo} first.`
}

export function noLocalCopy(repo: string, project: string): string {
  return `No local copy of ${repo} found. Clone it into a folder project in Orca that's linked to the Azure DevOps project ${project}, or open it in Orca as a project, then try again.`
}

export function openedClone(workspace: string, folder: string, source: string): string {
  return `Opened ${workspace}. ${folder} is already on ${source}.`
}

export function checkedOutIn(source: string, folder: string, workspace: string, movedFrom?: string): string {
  return `Checked out ${source} in ${folder}${movedFrom ? `, moved from ${movedFrom}` : ''}. Opened ${workspace}.`
}

export function walkthroughNoBranchWorkspace(branch: string, reason: string): string {
  return `Couldn't create a workspace on ${branch}: ${reason.trim().replace(/[.\s]+$/, '')}. Check the branch out in Orca, then press Walk me through again.`
}

export const WALKTHROUGH_AFTER_CHECKOUT = 'Then press Walk me through again.'

export const NOT_IN_ORCA_PROJECT = "the repository's workspace isn't in an Orca project"

export const WALKTHROUGH_TITLE = 'Walkthrough'
export const WALKTHROUGH_STARTING = 'The walkthrough is already starting.'
export const WALKTHROUGH_WORKSPACE_GONE = "The walkthrough's workspace is no longer in Orca. Walk me through again."
export const WALKTHROUGH_NOT_WRITTEN = "The agent stopped without writing the walkthrough. Ask it to finish, or walk me through again."
export const WALKTHROUGH_NO_STEP = 'That step is no longer in the walkthrough.'

export function fileNotFound(path: string, repo: string): string {
  return `Couldn't find ${path} in your local workspaces of ${repo}.`
}

export const IMAGE_ALT = 'image'

export function imageLink(alt: string): string {
  return `Image: ${alt}`
}

export function joinMessages(...messages: (string | undefined)[]): string | undefined {
  return messages.filter(Boolean).join(' ') || undefined
}

export function badRequest(message: string): AdoError {
  return new AdoError('bad_request', 400, message)
}

export function failureMessage(error: unknown, fallback = LOAD_FAILED): string {
  return error instanceof AdoError ? error.message : fallback
}

function foundLabel({ kind, cli, name, where }: FoundRef): string {
  const owner = cli === 'copilot' ? 'Copilot' : 'Claude'
  return `${owner} ${kind} ${name}${where === 'home' ? ' (yours)' : ''}`
}

export function foundChanged(change: 'added' | 'removed' | 'changed', found: FoundRef): string {
  return `${foundLabel(found)} was ${change} since the last setup.`
}

export function missingAgentText(file: string, name: string, cli: 'copilot' | 'claude'): string {
  return `${file} runs the ${cli === 'copilot' ? 'Copilot' : 'Claude'} agent ${name}, which isn't there.`
}

export function staleFilterText(file: string, filter: string): string {
  return `${file} filters on ${filter}, which the Azure DevOps project doesn't have.`
}

export function untrustedText(file: string, trust: 'changed' | 'new'): string {
  return trust === 'changed' ? `${file} changed since you trusted it.` : `${file} isn't trusted yet.`
}

export const SETUP_NO_PROJECT = "That Orca project isn't open in Orca anymore."
export const SETUP_NOT_LOCAL = 'Setup runs only for projects on this machine.'
export const SETUP_NO_CHECKOUT = "The project's main checkout isn't open in Orca. Open the project, then set up actions."
export const SETUP_RUNNING = 'Setup is already starting for this project.'
export const SETUP_NO_CHANGES = 'Nothing changed since the last setup.'
export const ACTION_FILE_OUTSIDE = "The action folder leads outside its project or home folder, so the file wasn't written."
export const ACTION_FILE_NOT_FOUND = "That action file isn't there anymore."

export function adoNotRead(problem: string): string {
  return `Filters weren't checked against Azure DevOps: ${problem}`
}

export function actionFileProblem(problem: string): string {
  return `The file wasn't written: ${problem}`
}

export function actionFileWritten(file: string): string {
  return `Wrote ${file}. Its button shows on matching objects now.`
}

export const DOWNLOAD = {
  noName: "Couldn't pick a free file name in the download folder.",
  folder: (folder: string) => `Couldn't create the download folder ${folder}. Check Download folder in the plugin settings.`,
  empty: 'Azure DevOps sent an empty download.',
  notSaved: 'Only files this plugin saved can be revealed.',
  revealFailed: (folder: string) => `Couldn't open the folder. The file is in ${folder}.`,
  tooLarge: 'That file is too large to show here. Download it instead.',
  logsTooLarge: 'The release logs are too large to split by stage. Download all logs instead.',
  noArtifact: 'That artifact is no longer on the run.',
  noScreenshot: 'That screenshot is no longer available. Refresh the tests.'
} as const

export const TEST_NOTES = {
  tooLarge: (name: string, mb: number) => `Skipped ${name} when looking for screenshots: it's over ${mb} MB.`,
  unreadable: (name: string) => `Couldn't read ${name} when looking for screenshots.`,
  moreResults: (shown: number) => `Showing the first ${shown} failed tests.`
} as const

export function releaseFailedTitle(definition: string, release: string): string {
  return `${definition} ${release} failed`
}

export function releaseFinishedTitle(definition: string, release: string): string {
  return `${definition} ${release} finished deploying`
}

export function releaseBody(org: string, stages: string): string {
  return stages ? `${org} · ${stages}` : org
}

export const RUN_PLAN = {
  installLine: 'An Install line reads - folder: `command`.',
  runLine: 'A Run line reads - Name in folder: `command`, or - Name: `command` for the repository root.',
  noName: 'Give this Run line a name before the colon.',
  controlCharacter: "A folder can't hold a control character.",
  absolute: (folder: string) => `${folder} is an absolute path. Name a folder inside the repository.`,
  outside: (folder: string) => `${folder} leaves the repository. Name a folder inside it.`,
  missing: (folder: string) => `There's no folder ${folder} in the repository.`,
  noRunSection: 'Add a Run section with at least one command.',
  emptyRun: 'The Run section has no commands.',
  nothingFound: 'Nothing to run was found. Add .orca/run.md to choose the commands.'
} as const

export const RUN = {
  noWorkspace: 'No workspace is on this branch yet. Run checks it out first.',
  notCreated: "The workspace wasn't created, so the run didn't start. Press Run again to retry.",
  otherRepo: "The new workspace isn't in this pull request's repository, so the run didn't start. Press Run again to retry.",
  already: 'This pull request is already running. Stop it first.',
  busy: (prId: number) => `Pull Request ${prId} is running in this workspace. Stop it first.`,
  fixPlan: 'Fix the problems in .orca/run.md first.',
  installFailed: 'Install failed — see the Install terminal.',
  installTimedOut: (minutes: number) => `Install didn't finish within ${minutes} minutes — see the Install terminal.`,
  noTerminals: 'This run has no terminals open.',
  controlCharacter: "The workspace's folder can't hold a control character.",
  openFailed: (reason: string) => `Couldn't open the run's terminals: ${reason}`,
  writerNoWorkspace: 'No workspace is on this branch yet. Press Run to check it out, then ask the agent.'
} as const
