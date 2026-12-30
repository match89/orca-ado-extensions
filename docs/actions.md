# Actions: your own agent buttons on work items, pull requests, runs, releases and failed tests

An action is a Markdown file that adds a button to a work item, a pull request, a pipeline run, a release or failed tests. Pressing it creates or uses a workspace, writes the object's details into files there, and starts Copilot or Claude with your prompt, optionally as one of your custom agents.

An action can also have its agent hand back a draft, review comments or a pull request, for you to check, edit and publish. See Drafts.

## Where the buttons show

- **Work items:** in the footer of the full-tab board's item panel, below the start buttons, and in the right-hand column of the sprint's item popup. They follow the start: while the item has no workspace, they read from the repository chosen under **Repository**, and a workspace an action creates becomes the item's workspace.
- **Pull requests:** in the **Overview** of the pull request tab (see [The pull request tab](pull-requests.md#the-pull-request-tab)), between the description and the work items. The cards in the PRs tab have no buttons.
- **Pipeline runs:** press **Actions** on a run in the Pipelines tab; **Hide actions** closes them. One run shows its actions at a time. A run opened in the editor shows its buttons below the toolbar, with the preview below them.
- **Releases:** press **Actions** on a release in the Releases tab, as on a run. The release tab shows its buttons below the toolbar.
- **Failed tests:** in the **Tests** view of a run or release tab. The strip at the top, **Actions on all failed tests**, runs an action on every failed test it matches. Tick tests to run it on just those: the strip then reads **Actions on 2 selected**, and an action matching none of them is off. Each test also shows the buttons that match it, which run on that test alone.

Each list has a reload button that reads the files again. Every button works the same way wherever it shows: a press runs the action, or shows its preview first (see Trust), and the ⚙ button beside it opens Customize.

## Customize

⚙ beside a button, or **Customize** in a preview, shows the prompt with a form to change this run:

- **CLI**, **Model** and **Custom agent.** The Model list shows the models Orca lists for the CLI (`orca agent models`), then the **Models offered for actions** setting (`modelSuggestions`) and the ones you used lately. **Other…** takes any model id. **The CLI's default** runs the CLI with its own model. The model is passed as `--model <name>` to Copilot and Claude. Orca's list is kept for 30 minutes. The refresh button beside the actions reads it again. The first Customize can take a few seconds while Orca lists the models.
- **Reasoning.** Shown only for a model whose reasoning levels Orca lists, such as some Copilot models. **The model's default** leaves the level to the CLI. A chat gets the level from Orca. A terminal gets it as `--reasoning-effort` for Copilot only. Picking another model drops a level it doesn't list. The context window can't be picked: an Orca chat has no setting for it.
- **Workspace**, when the action's kind has more than one (see Workspaces), and **New branch**, the name of the branch a run would create. A workspace that already exists, or the pull request's branch, can't be renamed.
- The action's **inputs**, see Inputs.
- **Extra instructions**, added after the prompt for this run only.
- **Prompt**: the whole prompt as it will be sent, output instructions included. Once you edit it, it is sent exactly as written, and extra instructions you type after that are not added.

Changing the CLI or the workspace previews again; **Update preview** does so after other changes, and **Use the file's values** puts back the action file's own. **Run** uses what the form shows.

The plugin remembers the CLI, model, reasoning level, custom agent, inputs and workspace you ran each action with, when they differ from the file, and uses them on later presses too. A button using them ends with `•`, and its tooltip lists them. Running from Customize with the file's values forgets them. Extra instructions, an edited prompt and a branch name are never remembered.

## Where action files live

- **The repository:** `.github/ado-actions/*.md`, read from the main checkout of the item's Orca project, so a file works before you commit it and a worktree never needs it. Share them with the team by committing them.
- **Just you:** `~/.orca-azure-devops/actions/*.md`, offered on every object in every repository.

The repository is:

- for a work item, the item's workspace's project, or the repository chosen under **Repository** while the item has no workspace;
- for a pull request, the Orca project of a local workspace of the pull request's repository;
- for a run, the Orca project of a local workspace of the repository the run built;
- for a release, the same for the repository of its primary build artifact;
- for failed tests, that of their run or release.

When that repository has no `.github/ado-actions` folder, or has no Orca workspace at all, the plugin uses the folder project linked to the same Azure DevOps project, if that folder has one. This suits a shared folder that holds the team's agents, skills and actions next to the clones.

Without either, only your own actions show. The plugin reads at most 50 files of at most 64 KB from each folder. The file name, without `.md`, is the action's id: letters, digits, dots, dashes and underscores.

## An example

```markdown
---
title: Implement with the team agent
on: workItem
workspace: newBranch
when:
  type: [User Story, Bug]
  state: [New, Active]
agent:
  cli: copilot
  name: implementer
context: [item, comments, tasks, parent]
---
Implement work item #{{item.id}}, "{{item.title}}", on branch {{branch}}.

The item's details are in {{contextDir}}: start with item.md, then comments.md.
Keep changes small and run the tests before you finish.
```

## Front matter

The file starts with front matter between `---` lines, in a small part of YAML: keys, indented keys, lists as `[a, b]` or `- a` lines, quoted text, `true` and `false`, and `#` comments. Anything the plugin doesn't know is a problem, never ignored.

| Key | Required | Values |
| --- | --- | --- |
| `title` | yes | The button's label, at most 60 characters. |
| `on` | yes | `workItem`, `pullRequest`, `run`, `release` or `test`. |
| `workspace` | yes | Where the agent works, see Workspaces. |
| `when` | no | Show the button only for matching objects, see Filters. All given filters must match. |
| `agent.cli` | no | `copilot` or `claude`. Without it, your **Default agent** setting. |
| `agent.name` | no | A custom agent to run, see Custom agents. |
| `agent.model` | no | The model to run, passed as `--model` to Copilot and Claude. Without it, the CLI's own. |
| `agent.effort` | no | The model's reasoning level, such as `low` or `high`. Needs `agent.model`. Dropped when Orca lists the model's levels and this isn't one of them. |
| `inputs` | no | Values asked for in Customize, see Inputs. |
| `context` | no | What to write into the context folder, see Context files. Default: `[item]`, `[pr]`, `[run]`, `[release]` or `[tests]`. |
| `confirm` | no | `true` shows the prompt every time before it runs. |
| `output` | no | `none`, the default; `reviewComments` on a pull request; `pullRequestDraft` on a work item. See Drafts. |
| `repos` | no | Work item actions only: patterns of the other repositories the work needs, such as `[api, shared-*]`. See More than one repository. |

## Inputs

`inputs` names values the person running the action fills in, used in the prompt as `{{input.<name>}}`:

```yaml
inputs:
  focus:
    title: What to look at
    default: tests and error handling
  depth:
    title: Depth
    options: [quick, thorough]
    required: true
```

- Names are letters, digits and underscores, starting with a letter; at most 10 inputs.
- `title` labels the field (default: the name), `default` fills it, `options` makes it a choice, and `required: true` keeps **Run** off until it has a value.
- A button whose required input is empty opens Customize instead of running.
- A value is at most 4,000 characters, and is pasted into the prompt as it is. `{{input.x}}` for an input the file doesn't declare is a problem.

## Workspaces

| `on` | `workspace` | Works in |
| --- | --- | --- |
| `workItem` | `newBranch` | The item's workspace, or a new one on the branch your branch template gives, in the chosen repository. |
| `workItem` | `current` | The item's workspace only; the button is off until it has one. |
| `pullRequest` | `prSource` | Any Orca workspace on the pull request's source branch, or else a git worktree on that branch, made from the remote branch (see below). |
| `pullRequest` | `current` | A workspace on the source branch only; otherwise the button says to check out the pull request first. |
| `run` | `runBranch` | A workspace on the branch the run built, or else a git worktree on it. A run of a pull request builds the pull request's source branch. |
| `run` | `current` | A workspace on the run's branch only. |
| `release` | `artifactBranch` | A workspace on the branch the release's primary build artifact was built from, or else a git worktree on it. |
| `release` | `current` | A workspace on that branch only. |
| `test` | `sourceBranch` | As `runBranch` for a run's tests, and as `artifactBranch` for a release's. |
| `test` | `current` | A workspace on that branch only. |

- Pull request, run, release and test actions never add a project or a workspace to Orca. When no Orca workspace is on the branch, the press makes a plain git worktree on it, or reuses the one already on that branch. The agent then opens in a new tab of the linked project folder that holds the checkout, or else of the repository's workspace in Orca, or else of any open linked project folder. The new worktree goes into that project folder as `<repository>-worktrees/<branch>` (numbered when taken), so its changes show in the folder's file tree; without a project folder it goes in `<repository>-worktrees` next to the checkout. A worktree already on the branch somewhere else is moved there with `git worktree move`, unless it is open in Orca or is a checkout the plugin works from; the notice says where it came from. When the folder is itself inside a git checkout, the plugin makes no worktree and says so, because that checkout would see it as new files. The prompt ends with a **Where to work** section naming the worktree. The context folder stays in the workspace the tab opens in. The preview says `New tab in …`.
- Every action, and the setup agent, opens as an Orca chat. The plugin opens it with the `orca` command (`orca-ide` on Linux, or the path in `ORCA_CLI_COMMAND`), with the action's model. A chat can't take a custom agent or extra folders, so with a Copilot custom agent the prompt asks Copilot to hand the task to that agent. When Orca can't open a chat, or the `orca` command isn't found, the agent opens in a terminal as before, with `--agent`, `--model` and `--add-dir` for each folder. **Start** still opens a terminal.
- The checkout the worktree comes from is the repository's workspace in Orca, or else a clone of it in the linked project folder. With neither, the button stays off.
- Only a pull request that is still active and doesn't come from a fork gets a worktree. A run of a fork's pull request has none either.
- A run on the repository's default branch works on a new branch made from it, named by the **Branch name for fixing a run** setting (`runBranchTemplate`, default `fix/{pipeline}-{runNumber}`). A second press finds that branch's worktree.
- A release whose primary build artifact was built from the default branch works the same way, on a branch named by **Branch name for fixing a release** (`releaseBranchTemplate`, default `fix/{definition}-{release}`).
- A run that built a tag, or a repository outside Azure Repos, has no workspace, and its buttons are off. So does a release with no build artifact from Azure Repos.
- One action runs at a time per pull request, run, release or set of tests; a second press while it starts says so.

### More than one repository

A work item action can work in several repositories, each in a worktree on the same branch (see [Work in more than one repository](work.md#work-in-more-than-one-repository)).

- While the item has no workspace, the action uses the repositories ticked under **Also work in**, and each repository in Orca whose name matches a `repos` pattern. The preview shows them, ending `, with api on the same branch`. A ticked repository with no worktree in Orca yet is refused: untick it, or start the work with **Start**, which can add it.
- Once the item has a workspace, the action uses the item's worktrees in other repositories.
- The new worktrees are made before the agent starts. The prompt then gets a **Repositories** section naming each folder; an agent in a terminal also gets each folder with `--add-dir`.

## Filters

| `on` | Filter | Matches |
| --- | --- | --- |
| `workItem` | `type`, `state` | A name or a list, compared without case. |
| `workItem` | `assignedToMe` | `true` or `false`. |
| `pullRequest` | `role` | `author` or `reviewer`: you created it, or you are one of its reviewers. |
| `pullRequest` | `draft` | `true` or `false`. |
| `pullRequest` | `repo`, `target` | The repository name or target branch, as a pattern or a list of them. |
| `run` | `result` | `succeeded`, `partiallySucceeded`, `failed` or `canceled`, or a list. A run still going matches none. |
| `run` | `pipeline`, `branch` | The pipeline name or the branch, as a pattern or a list of them. |
| `release` | `result` | As for a run, from the release's overall state. |
| `release` | `stage` | A stage name pattern or a list; matches when a stage of that name failed. |
| `release` | `definition`, `branch` | The release definition's name, or the primary artifact's branch, as a pattern or a list. |
| `test` | `test` | A pattern or a list, matched against the test's title or its automated name. Only the failed tests that match go to the agent. |
| `test` | `source` | `run` or `release`, or both. |
| `test` | `pipeline` | The pipeline name of a run, or the release definition's name, as a pattern or a list. |

Patterns compare without case; `*` stands for any text and `?` for one character, so `release/*` matches `release/2.1`.

## The prompt

Everything after the front matter is the prompt. `{{name}}` is replaced with these values; any other name is a problem.

| Variable | Value |
| --- | --- |
| `{{contextDir}}` | The context folder, relative to the workspace: `.orca-ado/context/<action>-<item id>`, `<action>-pr-<id>`, `<action>-run-<id>`, `<action>-release-<id>` or `<action>-tests-run-<id>` (`-tests-release-<id>`; a selection of tests adds a short hash) |
| `{{outputFile}}` | `{{contextDir}}/output.json`, where an action with `output` hands its draft back |
| `{{branch}}` | The workspace's branch |
| `{{org}}`, `{{project}}` | The object's organisation and project |
| `{{item.id}}`, `{{item.type}}`, `{{item.title}}`, `{{item.url}}` | The work item |
| `{{pr.id}}`, `{{pr.title}}`, `{{pr.url}}`, `{{pr.source}}`, `{{pr.target}}`, `{{pr.repo}}` | The pull request |
| `{{run.id}}`, `{{run.number}}`, `{{run.pipeline}}`, `{{run.url}}`, `{{run.branch}}` | The run |
| `{{release.id}}`, `{{release.name}}`, `{{release.definition}}`, `{{release.url}}` | The release |
| `{{release.branch}}`, `{{release.build}}` | Its primary artifact's branch and build number |
| `{{test.count}}`, `{{test.title}}` | How many failed tests the action got, and the title of the one test, or `3 failed tests` |
| `{{source.kind}}`, `{{source.name}}`, `{{source.url}}`, `{{source.branch}}` | `run` or `release`, and the run or release the tests come from |
| `{{input.<name>}}` | The value of a declared input, see Inputs |

Each kind knows only its own variables; `{{pr.id}}` in a work item action is a problem. Values from Azure DevOps are pasted as they are. Treat them as data in your prompt, for example by pointing the agent at the files rather than pasting the description.

The prompt must stay under 100,000 bytes (24,000 on Windows), as Orca passes it on the command line. Long material belongs in context files.

## Context files

Before the agent starts, the plugin writes Markdown files into the context folder in the workspace. `.orca-ado` holds a `.gitignore` of `*`, so they are never committed. A rerun rewrites them and removes those the action no longer asks for.

For a work item (default `[item]`):

| Source | File | Holds |
| --- | --- | --- |
| `item` | `item.md` | Type, state, column, assignee, parent, link, description and acceptance criteria |
| `comments` | `comments.md` | The discussion, oldest first |
| `links` | `links.md` | Related items and other links |
| `tasks` | `tasks.md` | The tasks under the item, done or not |
| `parent` | `parent.md` | The parent item, as `item.md` has it |
| `linkedPrs` | `linked-prs.md` | Linked pull requests with state, target and build |

For a pull request (default `[pr]`):

| Source | File | Holds |
| --- | --- | --- |
| `pr` | `pr.md` | Repository, branches, author, status, merge state, checks, reviewers and their votes, and the description |
| `changes` | `changes.md` | The changed files |
| `diff` | `diff.md` | The diff of each changed file, at most 200 KB in all; files past that are listed for the agent to read in the workspace |
| `threads` | `threads.md` | The comment threads with their file and line |
| `linkedItems` | `linked-items.md` | Linked work items, at most 20 |
| `relatedPrs` | `related-prs.md` | The other pull requests of the same work items, such as the same change in another repository, with each one's repository, state, target and build. At most 10 work items are read. |

For a run (default `[run]`):

| Source | File | Holds |
| --- | --- | --- |
| `run` | `run.md` | Pipeline, number, state, branch, pull request, repository, reason, who asked for it and when |
| `failures` | `failures.md` | The failed steps with their errors and warnings |
| `failedLogs` | `failed-logs.md` | The last 200 lines of up to 10 failed steps' logs, at most 150 KB; logs past that are listed |
| `timeline` | `timeline.md` | Stages, jobs and steps with their state and times |
| `relatedPrs` | `related-prs.md` | For a run of a pull request, the other pull requests of that pull request's work items, as above |

For a release (default `[release]`):

| Source | File | Holds |
| --- | --- | --- |
| `release` | `release.md` | Definition, release, state, stages, primary artifact with its build, branch and repository, who created it and when |
| `failures` | `failures.md` | The failed tasks with their errors and warnings |
| `failedLogs` | `failed-logs.md` | The tail of the failed tasks' logs, as for a run |
| `tests` | `tests.md` | The failed tests of every stage, with their errors and stack traces |
| `screenshots` | `screenshots/` | The failed tests' screenshots, see below |

For failed tests (default `[tests]`):

| Source | File | Holds |
| --- | --- | --- |
| `tests` | `tests.md` | The failed tests the action got: test run, duration, error, stack trace and screenshot file names |
| `screenshots` | `screenshots/` | Their screenshots, see below |
| `source` | `source.md` | The run or release they come from, as `run.md` or `release.md` |
| `failedLogs` | `failed-logs.md` | The tail of the run's or release's failed logs |

Screenshots are copied as image files named `01-<name>.png`, `02-…`, in the order of `tests.md`, which names each test's files. At most 25 images and 50 MB are copied; `tests.md` lists the ones left out.

## Drafts

With `output`, the agent doesn't write to Azure DevOps itself. It writes a draft to `output.json` in the context folder, and you publish it from Orca.

- The plugin adds the instructions and the JSON shape to the end of your prompt, so the prompt needs no changes. A run removes a stale `output.json` first.
- When the agent finishes, Orca notifies you if its draft is ready. The draft also shows whenever you open the object; **Check again** reads the file while the agent is still working.
- A file that isn't valid shows the first problem found. Ask the agent to fix it, or **Dismiss** it.
- **Dismiss** renames the file to `output.dismissed.json` and hides the draft. Publishing renames it to `output.published.json`.

### Review comments

For `output: reviewComments` on a pull request, the agent writes:

```json
{
  "summary": "Optional overall assessment, in Markdown",
  "vote": "Optional: approve, approveWithSuggestions, waitForAuthor or reject",
  "comments": [
    { "file": "/src/search.ts", "line": 42, "side": "new", "text": "The comment, in Markdown" }
  ]
}
```

- The draft shows as **Agent review** in the pull request tab's **Overview**, above the actions. Each comment has a checkbox and its text, which you can edit.
- The summary is offered as a comment on the whole pull request, unticked. The suggested vote has an **Apply vote** button and is never cast by itself.
- **Publish N comments** posts the ticked ones. A comment on a file or line that isn't in the pull request's diff is posted on the whole pull request, starting with `` `file:line` ``.
- If posting stops partway, the posted comments are marked **Posted**, and publishing again posts only the rest.
- At most 50 comments; the file may be at most 512 KB.

### Pull request draft

For `output: pullRequestDraft` on a work item, the agent writes:

```json
{
  "title": "Up to 400 characters",
  "description": "Markdown, up to 4,000 characters",
  "targetBranch": "Optional: the branch to merge into",
  "draft": false,
  "workItems": [1234]
}
```

- The draft shows below the item's actions, in the board's item panel and in the sprint's item popup. It appears as soon as the agent writes it. You can edit the title, description, target branch and draft setting. Closing the panel or the popup forgets your edits; the draft itself stays.
- **Create pull request** opens it from the workspace's branch into the target branch, which defaults to the repository's default branch. The work item the action started from is always linked, along with those the agent listed.
- The branch must already be pushed; otherwise the plugin says to push it first. A target branch that doesn't exist, or one that is the source branch, is refused.
- The repository is the workspace's Azure DevOps remote, `origin` first.

When the work spans more than one repository, the prompt also asks for one pull request per changed repository:

```json
{
  "pullRequests": [
    { "repo": "web-app", "title": "...", "description": "..." },
    { "repo": "api", "title": "...", "targetBranch": "develop", "workItems": [1234] }
  ]
}
```

- Each entry takes the fields above plus `repo`, the repository's name as the prompt lists it. A repository can appear once, and at most 9 pull requests can be handed back.
- The draft shows a section per pull request, with its repository and the worktree it is opened from, and a checkbox to create it. A repository with none of the item's worktrees says so, and can't be ticked.
- **Create pull request**, or **Create 2 pull requests** and so on, checks every ticked pull request first: title, target branch, pushed branch. If one fails, none is created. They are then created in order.
- When one fails while being created, the ones already created stay created and show `Created !<id>` with **Open pull request**. Create again makes the rest.
- Once more than one exists, each description ends with `Related pull requests:` and a link to each of the others. A description with no room for the links is left as it is.
- The draft goes away once every pull request in it is created. Dismiss it to leave the rest uncreated.

Example:

```markdown
---
title: Implement and draft a pull request
on: workItem
workspace: newBranch
output: pullRequestDraft
context: [item, comments]
---
Implement work item #{{item.id}} on {{branch}}, using the details in {{contextDir}}.
Commit and push your work.
```

### Walkthrough

The pull request tab's built-in walkthrough uses the same hand-back, with its own JSON shape: a summary, the acceptance criteria with a status, steps with the lines they cover, and flags. It isn't an `output` for action files. It writes `pr.md`, `changes.md`, `diff.md` and `work-items.md` to `.orca-ado/context/walkthrough-pr-<id>` and shows in the pull request tab, not with the drafts.

## Custom agents

- **Copilot:** the plugin adds `--agent <name>` to the command Orca starts Copilot with. Copilot looks for the agent in the repository's `.github/agents` and in `~/.copilot/agents`.
- **Claude:** the prompt starts with `Use the <name> subagent for this task.` Claude looks in `.claude/agents` and `~/.claude/agents`.

When the plugin finds no such file, the preview warns you before you run the action. Agents kept in another repository must be installed in your home folder, or copied into this one, for the CLI to find them.

## Trust

An action can start an agent with all the tools you allowed in Orca, so the plugin asks before a file runs for the first time.

- The first press shows a preview: the agent, the context files and the whole prompt as it will be sent. **Trust and run** remembers the file's exact content (a SHA-256 hash) and runs it.
- Trust is kept for each repository's files separately, and once for your own files. When a file changes, even by one character, it is untrusted again.
- A file that changes between the preview and **Run** is refused with `The action file changed since you saw it. Look at it again before running it.`
- Trusted actions run on the first press, unless they set `confirm: true` or the preview has a warning.

## Problems

Files the plugin can't use are listed under **N action files have problems** below the buttons, with the file and the first problem found, such as `Unknown key "extra"` or `Line 4: indent with spaces, not tabs.` Fixing the file and pressing reload, or reopening the object, clears it.

## Set up actions

The **Actions** tab helps you write action files and keeps them current. It shows the linked Orca project: its action files and their trust, the agents, skills and prompts found for the project, and the changes since the last setup.

**Set up actions** starts an agent in the project's main checkout. The plugin first writes what it knows to `.orca-ado/context/setup`:

| File | Holds |
| --- | --- |
| `format.md` | The action file format: keys, filters, context sources and outputs |
| `inventory.md` | The agents, skills and prompts found in the repository and your home folder, and the repository's pipeline YAML files (at most 50), each with hints such as `publishes test results` |
| `ado.md` | The project's work item types and their states, its pipelines and its release definitions (at most 300 each) |
| `actions.md` | The action files that exist now, with their text (at most 200 KB) |
| `changes.md` | Only when updating: the changes since the last setup |
| `setup-instructions.md` | A copy of `.github/ado-actions/setup-instructions.md`, if the repository has one |

The agent doesn't write action files itself. It hands back a draft in `output.json`:

```json
{
  "notes": "Optional: what the agent suggests and why, in Markdown",
  "files": [
    { "name": "implement.md", "where": "project", "reason": "Why this action helps", "text": "The whole action file" }
  ]
}
```

- `where` is `project` for `.github/ado-actions` or `user` for `~/.orca-azure-devops/actions`. You can change it, the name and the text before **Write file**.
- A file is checked as an action file before it's written, and an existing file is never written through a symbolic link. A written file is trusted at its exact content.
- At most 20 files; the draft may be at most 512 KB.

The setup agent is your default agent. To use a custom one, set **Agent for setting up actions** in the plugin's settings to `copilot:<name>` or `claude:<name>`, or just `copilot` or `claude`.

Put the project's own wishes, such as which agents to use for which work, in `.github/ado-actions/setup-instructions.md`. The agent is told to follow it, and it is never read as an action.

### Changes

The tab checks the project whenever you open it; nothing runs in the background. Its label shows the number of changes, for example **Actions · 3**. A change is:

- an agent or skill added, removed or edited since the last setup (prompts are listed but not followed);
- an action naming an agent that the plugin can't find;
- a filter naming a work item type, state, pipeline or release definition the Azure DevOps project no longer has;
- an action file that isn't trusted yet, or has changed since you trusted it;
- an action file with a problem.

**Update setup with these changes** starts the setup agent with only the changes as its task. **Mark as seen** remembers the current agents and skills without running anything. Running setup also does this. Before the first setup, agents and skills aren't reported as changes.

**Review and trust** shows an untrusted file's text, and **Trust** remembers it, as **Trust and run** does.

## More examples

Review a pull request you were asked to review:

```markdown
---
title: Review with the team agent
on: pullRequest
workspace: prSource
when:
  role: reviewer
  draft: false
  target: [main, release/*]
agent:
  cli: claude
  name: reviewer
context: [pr, changes, diff, threads, linkedItems]
output: reviewComments
---
Review pull request !{{pr.id}}, "{{pr.title}}", from {{pr.source}} into {{pr.target}}.
Its details are in {{contextDir}}. Don't push.
```

Investigate a failed run:

```markdown
---
title: Investigate the failure
on: run
workspace: runBranch
when:
  result: [failed, partiallySucceeded]
  pipeline: "*-ci"
context: [run, failures, failedLogs]
---
Run {{run.number}} of {{run.pipeline}} failed on {{run.branch}}. Read {{contextDir}}/failures.md and
failed-logs.md, find the cause, fix it on {{branch}} and run the failing step locally.
```

Fix a failed end-to-end test from its screenshot:

```markdown
---
title: Fix this test
on: test
workspace: sourceBranch
when:
  test: ["*"]
context: [tests, screenshots, source]
---
{{test.title}} failed in {{source.kind}} {{source.name}}. Read {{contextDir}}/tests.md and look at the
screenshots it names, find why it failed, and fix it on {{branch}}.
```
