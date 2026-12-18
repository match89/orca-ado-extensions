# Work, the board and agents

[Back to the README](../README.md)

## Opening the sprint and the board

The Azure DevOps panel's header has a calendar icon, **Open sprint**, while the organisation is connected. It opens the sprint of the team the Orca project is linked to (see [Linking an Orca project](connecting.md#linking-an-orca-project)) in a full tab. When the tab can't be opened, for example without a local workspace, the reason shows under the header. The board opens from **+ → Azure DevOps board** (see The board).

## The sprint

**Open sprint** writes `<workspace>/.orca-ado/<org>.<teamId>.adosprint` in your focused workspace (the folder is git-ignored) and opens it on the team's current sprint (or the next one, or the latest, when none is current). A sprint shows up to 500 items.

The sprint has its own Project, Team and Sprint pickers; changing the team is saved into the file, so the tab opens on it again. It shows tasks only. Columns are the task states of your process, left to right, the same for every lane. **By story** makes each story (PBI) a lane holding its tasks, even when it has none, with tasks that have no parent in the sprint in an **Unparented tasks** lane at the top; **Flat** shows every task in one lane. Drag a card to another column to change its state (within the same lane); the card dims while saving and snaps back with an error if Azure DevOps refuses, for example when the type can't take that state. Press a card (or a story's lane header) to open a details popup: edit the title, state, assignee, priority, points or remaining work, tags and description, then **Save** (only changed fields are sent; a stale revision is refused). The header holds the type and `#id`, the tags as pills top right (× removes one, **+** adds one; type several separated by `;`) and the title; state, assignee and the numbers sit in a column on the right. Text fields are saved as plain paragraphs, so editing one replaces its rich formatting. Its top-right corner has the **Open in Azure DevOps** and **Close** icons, in the same place as on the board's panel, and **Cancel** and **Save** sit at its bottom. Hovering an assignee badge shows the full name. Under the fields on the right, the popup offers **Start a workspace and agent** (or **Start an agent** and **Open workspace** once the item has one), the item's actions and any pull request draft an action handed back, as the board's panel does (see Workspaces and agents and [Actions](actions.md)). The states are read from Azure DevOps (in process order, never **Removed**; removed items are hidden). Each story lane header shows the item's state, assignee and task count, and its arrow folds the lane. **Expand all** and **Collapse all** fold every lane on the board, or every parent in the list. **+ → Azure DevOps sprint** creates a new `.adosprint` tab and asks which organization, project and team to show. Items carry an icon for their type (epic, feature, story/PBI, bug, task, issue, test), and **Board / List** switches to a hierarchical list where parents hold their children (use the arrows to collapse them; the filter applies there too), and tasks without a parent in the sprint sit under an **Unparented tasks** group at the top. The group exists only in the view; nothing is assigned in Azure DevOps. The popup is large; its header and any save error stay at its top and its buttons at its bottom while the rest scrolls. It shows description and acceptance criteria as rendered markdown, and each of those fields has a **View / Edit** switch beside its label (saved as HTML). The sprint's tab is titled `Sprint - <team> (<org>)` after its file name; it keeps that title if you switch team inside it. **Refresh** reads the sprint again. The sprint's items and each popup are kept on disk, so they show at once next time and are checked in the background; a popup you haven't edited updates by itself when the item changed (see [Saved on disk](reference.md#saved-on-disk)). The filter box matches title, assignee, type or `#id`, and **Only mine** / **Unassigned** narrow by assignee.

### Hours and buckets

Each task card and list row shows its **Remaining work** in hours (`– h` when unset). Click the hours to change them in place: **Enter** or clicking away saves, **Escape** cancels, a comma works as the decimal point and a blank clears the field. Each story lane, story row and the **Unparented tasks** group shows the remaining hours of its tasks, and the toolbar shows the sprint's total (`Tasks 34 h left · Buckets 120 h`). Totals ignore the filter and are left out when no task has hours set.

A **bucket** is a task kept for timekeeping, recognised by "bucket" in its title (any case), such as "AI bucket" or "Unplanned bucket". Buckets aren't shown as cards or rows. A bucket under a story in the sprint shows as a chip on that story's lane or row; other buckets show as chips in a **Buckets** strip above the board. A chip shows the hours left and is dimmed once the bucket is done. Click it to **Deduct** hours (Remaining work goes down, never below 0, and nothing else changes) or **Set** what's left; **Open item** opens the full popup. A deduction reads the latest value first, so it doesn't undo someone else's change.

### Suggest moves

Off until you add rules. In the organisation's settings, open **Suggest moves** and add rules that pair a branch with a column of the linked team's board. When a pull request linked to one of your items merges into that branch, and the column is further along than the item's, the sprint shows a suggestion above the board: `#id — PR n merged into <branch>`, the item's title, `Move to <column>` and **Dismiss**. Up to 10 show, then `N more suggestions not shown.` Moving or dismissing one reads the sprint again. Suggestions show only on a sprint of the linked project, and are read when the sprint loads and when you come back to its tab (see [Polling](reference.md#polling)). Rules are saved per team.

## The board

The board opens in its own tab as a custom editor for `.adoboard` files.

- Drag a card to another column or lane to move it. The card shows in its new place while the move is sent, and returns with a message if Azure DevOps refuses it.
- Swimlanes collapse and expand. When a board has several lanes, all but the first start collapsed.
- **Me** and **Everyone** switch between your items and the whole team's. Each board remembers your choice. A board you haven't opened before shows **Everyone**. The **Parent** list filters to the children of one parent.
- It refreshes every 30 seconds while the tab is visible, slowing to every minute while nothing changes, and asks Azure DevOps only for what changed. A hidden board keeps its cards and refreshes when you come back, if they are over 30 seconds old.
- After Orca restarts, a board shows the cards saved last time with `Updated ‹time› · refreshing…`, where ‹time› is when they were last loaded, such as `Updated 5 minutes ago · refreshing…`, until its first refresh replaces them. When a refresh fails, the board keeps the last loaded items and says how old they are and why, until a refresh succeeds.
- A board with more items than one answer holds (500 items, or 900 KiB) shows the most recently changed ones and says how many.

**+ → Azure DevOps board** opens the editor and asks which board. The board you pick is written into the file, so the tab opens it again when you come back; Orca marks the file unsaved until you save it. A read-only file still shows the board, with a note that it won't be remembered.

### A card's details

Click a card to open its details in a panel beside the board, or press Enter or Space on a focused card. The board stays usable while the panel is open: click another card to swap it in, drag any card, the open one included, and switch **Me** and **Everyone** or the **Parent** list. Esc in the panel or **Close** closes it, and focus goes back to the card. In a tab narrower than 760 px the panel covers the board below the toolbar, which stays usable.

- **Header.** The type and id, the title, and **Refresh**, **Open in Azure DevOps** and **Close**. Under the title, `Read just now` for the first minute, then `Read ‹time›`, such as `Read 3 minutes ago`, says when the details were read, and `Refreshing…` shows while they are read again. **Refresh** reads them at once. Details are kept on disk, so after a restart they show at once with the time they were read, are read again in the background, and update when the item changed.
- **Column**, or **State** for an item that moves by state, moves the item as a drag does, to the column or state you could drag it to. Dragging the open card updates it too.
- **Assigned to** opens a list: **Assign to me**, **Unassigned**, and your team's people, filtered as you type. For anyone else, press Enter on `Search Azure DevOps for "…"`. Up, Down, Home, End, Enter and Esc work in the list.
- **Parent** names the item's parent.
- **Description** and **Acceptance criteria** show as formatted text: headings, bold and italic, code, lists, tables and links. Anything else shows as plain text, and list markers nested more than 16 deep show as text. A part that can't be drawn says `This text couldn't be shown.`
- **Tasks**, on the team's requirement-level board, such as Stories. The heading says `‹done› of ‹total› done` with a progress bar. Tick a task to move it to its type's first done state, and untick it to move it back to the first in-progress state, or the first proposed one when the type has none. The row says `Saving…` meanwhile, and the other rows stay usable. A child that isn't one of the team's task types, or has no done state, shows its state instead of a checkbox. Open tasks come first, then done ones, up to 50, then `‹n› more in Azure DevOps`. Removed tasks are left out. Type a title and press **Add** or Enter to add a task: it takes the item's area and iteration, and shows once Azure DevOps has created it.
- **Children** takes the place of Tasks on a Feature or Epic board. It lists each child read-only, with its type, title, state and a link to Azure DevOps, and has no checkboxes and no add form. A board whose team has no task type, or whose backlog settings couldn't be read, shows **Children** too, without saying why, and so does an item that isn't one of the board's own types.
- When the children can't be read, the section says `Couldn't read this item's tasks. Refresh to try again.`
- **Pull requests.** Each linked pull request shows `!‹id›`, its title and `into ‹branch›`, with one chip: `merged` or `abandoned`, or for an open one its checks in the PRs tab's words: `✗ build`, `✗ policies`, `building`, `· policies` or `✓ build`. Clicking a row opens the pull request in Azure DevOps. A pull request the plugin hasn't read, for example while chips are off, shows as `Pull request ‹id›` with no chip.
- **Comments** come newest first, with the author, the age and formatted text, up to the newest 50. The box above them takes a new comment: press **Comment**, or Ctrl+Enter (⌘+Enter on macOS).
- The footer has **Start a workspace and agent** (see Workspaces and agents) and **Open in Azure DevOps**.

How the panel behaves:

- **Typing is never interrupted.** A refresh or a teammate's change doesn't move focus or the caret out of the comment box, the task box or the people search. What you type in the comment and task boxes is kept for each item while the board's tab is open, through a swap or a close, until you post it.
- **When a change is refused,** its message shows under its section, what you typed stays, and the panel reads the details again. When someone else changed the item first, the message is `Someone else changed this item. It's been refreshed; try again.` A change still on its way when you open another card carries on. If it fails, its message shows the next time you open that card.
- **When the open item leaves the board,** for example assigned away on **Me** or closed by a teammate, the panel stays open and says `This item isn't on the board any more.` Closing it then focuses the board.
- **Links** open in your browser when you click them or press Enter on them. They aren't web links, so a middle-click or a drag does nothing. When the tab can't open links, the panel says `This view can't open links. Use Open in Azure DevOps in the sidebar.`
- **No polling.** The panel doesn't poll its item. When the board's own refresh shows the open item changed, the panel reads it again. Otherwise details are reused for 5 minutes, and comments for 2 minutes, and `Read ‹time›` says how old they are.
- **A comment you just posted** stays visible while Azure DevOps catches up. For 2 minutes after you post it, a read or **Refresh** that doesn't have it yet keeps it, so one you delete in Azure DevOps within those 2 minutes shows until they're up. Otherwise the comments show as Azure DevOps has them: a deleted comment goes the next time they're read, and at once on **Refresh**.

## Workspaces and agents

These use the workspace, terminal and agent permissions Orca asks you to approve. Starting in a repository already in Orca works on every system Orca runs on. **Clone from Azure DevOps…** needs macOS or Linux with bash or zsh as your shell (see Clone from Azure DevOps).

The board's panel offers the same start in its footer, with the same buttons, messages and rules, followed by the item's actions and any pull request draft an action's agent handed back (see [Actions](actions.md)). The sprint's item popup offers all three in its right-hand column, under the item's fields; its start reads the repository without a board team. In this section, the details means the board's panel or the sprint's popup. The board's panel turns these buttons off while another change to the item is on its way.

- **Start a workspace and agent** shows while the item has no workspace. It names the branch from your branch template and asks Orca to create the workspace, as Orca's own **New workspace** does: Orca creates a worktree on the branch, opens it and starts your default agent with the item's link, description and acceptance criteria. Nothing is typed into a terminal. When the branch already exists, Orca names it `<branch>-2`. Your repository's setup runs as you set it up, except in the first workspace of a repository the plugin has just cloned or added (see Clone from Azure DevOps).
- The workspace is made in the Orca project of the repository the details show (see Choosing the repository). When that repository is in more than one project, the focused workspace's project wins, otherwise the project of its first workspace by name.
- The details then say `<branch> is open, and <agent> is starting with the item's details.`, then `<agent> is working on it.` once the agent the plugin started works; another agent busy in the same workspace doesn't count. Without an answer after 60 seconds they say `Sent to Orca. If <agent> didn't start, <agent>'s terminal in <workspace> shows why.`, and **Show it** opens that workspace. When Orca refuses, the details show Orca's message.
- When the description and acceptance criteria come to more than 100,000 bytes (24,000 on Windows, where the prompt must fit on a command line), the agent gets the item's link and `Read the description and acceptance criteria at the link above.`, and the details say so.
- Starting a workspace cancels a pending **Check out in Orca**, so the new workspace keeps the item's branch.
- Once the item has a workspace, the details show **Start an agent** and **Open workspace**. **Start an agent** asks Orca to start your default agent with the item's details in a new terminal of the item's workspace, never the focused one, shows that terminal, and says `<agent> is starting in <workspace>.` **Open workspace** shows it in Orca.
- A worktree you create yourself is linked to the item when its branch is the one the template gives, or that name with `-2`, `-3` and so on. The link is made when you next open the item's details. Keep `{id}` in the template, so two items never share a branch name.
- **Default agent** must be an agent name such as `claude` or `codex`: letters, digits, dots, dashes and underscores, starting with a letter or digit. Anything else is refused before anything starts.
- While Orca creates the workspace, **Start a workspace and agent** is off, and while an agent starts, **Start an agent** is off. Each comes back when Orca answers, or after the 60-second message (10 minutes for a clone, until the workspace appears). A second request while the first is still on its way is refused too, with `An agent is already starting for this item.` for an agent. A start pressed again while the workspace is still being created, after reopening the item, says `This item's workspace is still being created. If Orca's terminal shows an error, try again in two minutes.`
- With **Add work item context to agent prompts** on, the first prompt Orca sends to an agent in a linked workspace (a launch prompt, a task or an orchestration dispatch) starts with a link to the item. Prompts you type are never changed, and later prompts in the same terminal are left alone.

Below them, the details show your [actions](actions.md): buttons from `.github/ado-actions` in the repository and from `~/.orca-azure-devops/actions` that start an agent with your own prompt and the item's details in files.

### Choosing the repository

While the item has no workspace, the details show the repository the workspace is made in, above **Start a workspace and agent**. Any repository already in Orca on this computer can be chosen, not only one of the item's own project, so an item planned in a project without code can start in a repository of another project. So can a repository cloned into the folder of a linked Orca folder project (see [Repositories in the project folder](#repositories-in-the-project-folder)). **Clone from Azure DevOps…** clones one first.

- When the plugin knows which repository to use, the details show it on one line, such as `web-app · Fabrikam Web (linked pull request)`, with **Change repo**, and Start uses it.
- Otherwise, and after **Change repo**, **Repository** lists every choice and starts on `Choose a repository`. Start stays off until you choose one.
- The list comes in this order, with each repository once, in its first place:
  1. the repositories of the item's linked pull requests, newest pull request first, marked `(linked pull request)`;
  2. the repository you last chose for the board's team, marked `(last used)`;
  3. the repositories of the item's own Azure DevOps project, by name;
  4. the other repositories of this organisation, by name;
  5. every other repository, from another organisation, another host such as GitHub, or with no remote, by name;
  6. **Clone from Azure DevOps…**
- When the list starts with a linked pull request's repository or the last-used one, that one is chosen for you. Otherwise nothing is.
- A row reads `<repo> · <project>`, or `<repo> · <org>/<project>` for another organisation, `<repo> · <host>` for another host and `<folder> · local` for a repository with no remote. Worktrees of one repository make one row, found by their git remotes. Hidden formatting characters, such as right-to-left marks and zero-width spaces, are left out of a row, so a name can't reorder or hide part of it. A lookalike name, such as `web-app` spelt with a Cyrillic `е`, is a different repository with its own row.
- The team is the board panel's own team. The sprint's popup has none, so the choice is kept for the item's project, and choices saved per project by earlier versions still count. Starting saves the choice, a cloned repository included, so next time it is `(last used)`. A remembered repository that is no longer in Orca is left out.
- The list makes no request to Azure DevOps of its own. It comes from the item's details, which Start reads anyway, from the pull requests and repositories the plugin already holds, and from git on this computer. A linked pull request whose repository the plugin can't name that way is left out.
- When the chosen repository has left Orca by the time you press Start, the list shows again with `That repository isn't in Orca any more. Choose another.`

### Repositories in the project folder

An Orca **folder** project, such as `~/work` holding several clones side by side, can be linked to the Azure DevOps project too. Its repositories aren't in Orca one by one, but the picker lists them anyway.

- The plugin looks one level inside the folder of every folder project on this computer linked to the item's Azure DevOps project. A subfolder with a `.git` folder is a clone; one with a `.git` file is a worktree, such as the worktrees of a bare repository. Hidden folders, bare repositories and other folders are skipped, and at most 500 subfolders per folder are read.
- They join the list as above, one row per repository found by their git remotes, merged with the same repository's worktrees in Orca. A repository with no worktree in Orca yet is marked `(in the project folder, added to Orca on start)`.
- Start on such a repository adds it to Orca and makes the item's worktree from it, in one terminal line as **Clone from Azure DevOps…** does for a folder that is already a clone (below): `orca repo add`, then `orca worktree create`. It uses the repository's clone over one of its worktrees, by its real path, as Orca saves it. The checkout itself is left as it is, and the new worktree goes where Orca puts worktrees.
- A checkout that belongs to another user is refused with `<folder> belongs to another user, so the plugin won't add it to Orca.` One that is no longer a git checkout shows the list again with `That repository's folder isn't a git checkout any more. Choose another.`
- The Orca project the start adds, or a clone adds, is linked to the item's Azure DevOps project and team for you, so the panel works in its worktrees straight away. A project already linked keeps its link, and the plugin stops waiting for the project after 10 minutes.

### Work in more than one repository

One item's work can span several repositories, such as a web app and the API it calls. Each repository gets its own worktree on the same branch. The agent runs in the first one, the primary, and is told where the others are.

- Once a repository is chosen, **Also work in** lists the other repositories in the list, each with a checkbox. Tick up to 8. They come ticked when the item links a pull request or branch in them, or when you last started work in this repository together with them.
- Start makes the primary worktree as before, then a worktree on the same branch in each ticked repository, without opening them. The notice names them, such as `api has a worktree on the same branch.`
- A ticked repository that is only in the project folder (see above) is added to Orca in a terminal of its own, with `orca repo add` and `orca worktree create`, and the notice says it is being added.
- The agent's prompt ends with a **Repositories** section listing each repository with its folder and branch, and asks for each repository's changes to be committed and pushed on their own. Copilot and Claude also get each folder with `--add-dir`, except on Windows.
- When the details show an item with worktrees in other repositories, they show **Also in:** with a button per repository that opens its worktree.
- The agent can add a repository by itself. A new worktree on exactly the branch of one item's primary worktree is linked to that item as another of its repositories. Git checks a branch out only once per repository, so the new worktree is in another repository.
- When the agent hands back a pull request draft, it can hand back one pull request per repository, created together and linked to each other (see [Pull request draft](actions.md#pull-request-draft)).

### Clone from Azure DevOps

**Clone from Azure DevOps…** clones a repository of the organisation that Orca doesn't have yet, adds it to Orca and starts the workspace and agent in it, in one terminal and in one go.

- Choose the **Project**, then the **Repository to clone**. Nothing is chosen for you, not even a linked pull request's repository or a project's only repository. The details then say where it goes, such as `Clones into ~/orca/repos/web-app`.
- Opening **Clone** reads the organisation's repository list and says `Reading the repository list…` meanwhile. The list is read at most once an hour (see [Polling](reference.md#polling)). Projects and repositories are listed by name, without disabled repositories or ones in maintenance, up to 5,000. Past that the details say how many more aren't listed: clone those yourself and add them to Orca. A project with nothing to clone says `This project has no repositories to clone.`
- With no repositories in Orca at all, the picker opens on **Clone** and says `No repositories are in Orca on this computer yet. Clone one from Azure DevOps.`
- A repository that is already in Orca, found by its remote or by its folder, starts there without cloning.

Start then runs one line in a terminal titled `ADO #<id>`, in the focused local workspace or else the first local workspace by name. The new worktree doesn't depend on that workspace.

```
ado_url=$(command cat ~/.orca-azure-devops/starts/<file>.url) && ado_folder=$(command cat ~/.orca-azure-devops/starts/<file>.folder) && ado_repo=$(command cat ~/.orca-azure-devops/starts/<file>.repo) && ado_prompt=$(command cat ~/.orca-azure-devops/starts/<file>.prompt) && GIT_ALLOW_PROTOCOL=https:ssh command git clone -- "$ado_url" "$ado_folder" && orca repo add --path "$ado_folder" && orca worktree create --repo "$ado_repo" --name <branch> --branch <branch> --agent <agent> --prompt "$ado_prompt" --setup skip --no-parent --activate && exit
```

- The clone address, the folder, the repository and the prompt wait in files only you can read, so no project or repository name is ever read as a shell command. Every file is read before anything runs, so their removal after two minutes never cuts a long clone short.
- The plugin builds the clone address from the organisation, project and repository names. It never copies the address Azure DevOps gives. `GIT_ALLOW_PROTOCOL=https:ssh` lets this git use only HTTPS and SSH, and `--` stops the address or the folder from being read as an option.
- Git uses SSH when every Azure DevOps repository of this organisation in Orca uses SSH, there is at least one, and Azure DevOps offers SSH for the repository. Otherwise it uses HTTPS.
- Git signs in with this computer's own git credentials, as when you clone by hand, never with the plugin's sign-in (see [Where credentials live](connecting.md#where-credentials-live)). When it asks for a password or a passphrase, the clone waits in the terminal: **Show it** opens it so you can answer.
- When the repository's folder is already a clone of it, the line leaves out the `ado_url` read and `git clone`, and only adds the folder to Orca and creates the worktree.

**The folder.** Clones go in **Folder for new clones** (`cloneFolder`), `~/orca/repos` by default, each in a folder named after the repository. Everything below is checked before a file is written or a terminal opens.

- Empty means the default, and `~` is your home folder. The setting must then be a full path, or **Clone** says `"Folder for new clones" must be a full path, such as ~/orca/repos.`
- The plugin creates the folder at the first clone. It must belong to you and not be writable by your group or others. Every folder above it must belong to you or to the system (root), and must not be writable by your group or others unless it is a shared folder like `/tmp`, where only a file's owner can move or delete it. Otherwise **Clone** says `<folder> must be a folder only you can change. Check its owner and permissions, or change "Folder for new clones".` When it can't be created, Start says `Couldn't create <folder>. Check "Folder for new clones".`
- The repository's own folder must be absent, an empty folder of yours, or a clone of that repository that you own and that has a commit. A folder another user owns says `<folder> belongs to another user, so the plugin won't add it to Orca. Move it, or change "Folder for new clones", then try again.` Anything else, a link, a file or a half-made clone included, says `<folder> already exists and isn't a clone of <repo>. Move it, or change "Folder for new clones", then try again.`
- Two projects with a repository of the same name, even one that differs only in case, share one folder, so the second is refused as taken. Move the first one, or change the setting, to clone the second.
- While a clone runs, its folder is held, and another start into it says `<repo> is still being cloned (terminal "ADO #<id>"). Try again once it closes.` The hold ends when the workspace is linked, after 10 minutes, or after 2 minutes once the folder is gone or empty because the clone failed.

**While it clones.** The details say `Cloning <repo> into <folder>, then creating <branch>. Orca opens it when it's ready.`, or `Adding <folder> to Orca, then creating <branch>. Orca opens it when it's ready.` for a folder that was already a clone. **Show it** is there from the start, so you can watch git's progress.

- Start stays off for up to 10 minutes, not 60 seconds, before the neutral `Sent to Orca. If <branch> didn't appear, the terminal "ADO #<id>" in <workspace> shows why.`, so a long clone never reads as a failure.
- The new workspace is linked to the item when it appears within 10 minutes of the start. One that appears later is linked by its branch the next time you open the item's details.
- For every start of a workspace, `<agent> is working on it.` waits up to 10 minutes from when the workspace appears, not from when the line was sent, so an agent that starts after a long clone still shows as working.
- When git or Orca fails (credentials, the network, the disk, or a step Orca refuses), the line stops at that step and the terminal stays open with the error.

**Setup.** The first workspace of a repository the plugin has just cloned or added runs no setup (`--setup skip`), because nobody has looked the repository over yet. Look it over, then run its setup steps yourself in the workspace's terminal. Later workspaces in that repository run setup as usual, and so do repositories that were already in Orca. The details say so under the notice: `This repository's setup didn't run, because the plugin just added it to Orca. Look the repository over, then run its setup steps yourself in the workspace's terminal. Later workspaces in this repository run setup as usual.`

**When Clone can't run.** These show under **Clone** at once as a warning, and Start stays off:

| Case | What the details say |
| --- | --- |
| Windows, another system, or a shell other than bash or zsh | `Cloning a repository from an item isn't supported on Windows yet.`, `… works on macOS and Linux only for now.` or `… works with the bash and zsh shells only for now. Yours is <shell>.` |
| Git isn't installed | `Git wasn't found, so the plugin can't clone. Install Git, then try again.` |
| No local workspace in Orca for the terminal to run in | `Cloning needs a workspace in Orca to run in. Open any folder in Orca, then try again.` |
| **Folder for new clones** isn't a full path, or isn't only yours | The folder messages above |
| Azure DevOps won't list the repositories (it answers 404 or 400) | `Azure DevOps didn't list this organisation's repositories, so the plugin can't clone from it. Clone the repository yourself and add it to Orca.` **Clone** doesn't ask again for 10 minutes. Any other error shows its message, and the next **Clone** asks again. |

Pressing Start can still refuse a clone, before anything runs:

| Case | What the details say |
| --- | --- |
| A name that can't be a folder name: longer than 64 characters, a reserved name such as `CON`, a character such as `/`, `:`, `$` or a backtick, a hidden formatting character, or a leading `-`, `_` or `.` | `This repository's name can't be used as a folder name. Clone it yourself and add it to Orca.` |
| No safe clone address can be built | `The plugin can't build a safe clone address for this repository. Clone it yourself and add it to Orca.` |
| The repository left the organisation's list | `Azure DevOps no longer lists that repository. Choose another.`, with the list again |
| The plugin no longer holds the repository list, for example after Orca restarted it | `The repository list needs reloading. Choose the repository to clone again.`, with the list again. The next **Clone** reads the repository list again |
| The folder can't be created, belongs to another user, is taken or is still being cloned | The folder messages above |

A clone still runs as one typed command, so it works only on macOS and Linux with bash or zsh as your shell. Elsewhere, **Clone from Azure DevOps…** says why it is off, and starting in a repository already in Orca works as usual.
