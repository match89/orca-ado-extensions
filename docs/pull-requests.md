# Pull requests, sharing and reviews

[Back to the README](../README.md)

## The PRs tab

Open the Azure DevOps panel and choose **PRs**. It lists the pull requests you created in the linked Azure DevOps project, and the ones waiting for your review or that you have already voted on. Every pull request is its own card, in a section for its repository.

The toolbar has two rows. The first has the pickers (see Projects and repositories) and the **Mine** and **To review** switch. The second has `Updated …` in muted text on the left and four icon buttons on the right: **Collapse all**, **Expand all**, **Refresh** and **Teams channels**. **Refresh** reloads now.

Below the toolbar, **Search pull requests** narrows both views to the pull requests whose `!id`, title, repository, source or target branch, or author has every word you type, ignoring case. It is kept until Orca restarts. When nothing matches, the list says so.

- **Mine** shows your pull requests. It is the default.
- **To review** shows the pull requests waiting for you (see To review). Its label carries the count in the linked project: `To review · 12`.

The switch is remembered for each organisation.

### Projects and repositories

Only the linked project shows. Its pull requests are in one section for each repository, in name order. A section's header has a button that folds it, the repository's name and a count such as `web-app · 3 pull requests`. When some need you, `1 needs you` shows at its right in red: a pull request with conflicts, a failed build, a rejected policy, or a Rejected or Waiting for author vote.

**Star** (the star at the right of a section's header) keeps a repository at the top, on **Mine** and **To review** alike, and puts its pull requests first under **Reviewed by you**. Starred repositories come first in the order you starred them; **↑** and **↓** beside the star move one among them. Stars are remembered for each organisation and project.

When the project has more than one repository, a **Repository** picker (**All repos**) filters the list. The repository is remembered for each organisation. When the remembered repository is no longer in the data, the tab shows **All repos**. When the repository you chose has nothing in the list you are on, the tab says `Nothing here for <repository>` and suggests **All repos**.

**Collapse all** folds every section and **Expand all** opens them. You can still open or close any one. Which are open is remembered for each organisation, and survives a reload.

### Pull request cards

Your pull requests are the ones you created, active or completed in the last 14 days, and the active ones someone else created that have a commit you authored. A commit is yours when its author email matches your Azure DevOps sign-in or its author name matches your display name, ignoring case. Only the newest 250 commits of a pull request are checked, and only the 200 newest active pull requests of each project. A completed pull request shows only while one linked to it (by source branch or work item) is still active.

Within a section, pull requests that need you come first, then the newest. A card has:

- A tick box labelled `!N`, the title in bold, and at the right **Open**, which opens the pull request in its own tab (see The pull request tab), and **More actions** (`⋯`).
- A muted line `source → target · 3d ago`, and `by <name>` under it when someone else created it, with `· for <team>` when only your team was asked to review.
- One chip for each fact, so they read apart: `draft`, `conflicts`, the build (`✗ build`, `building`, `✓ build`), the policies (`✗ policies`, `policies pending`, `✓ policies`) and `auto-complete`. Then the votes: `✓ 2 approved`, `✗ 1 rejected` and `waiting for author`. Then one chip for the comment threads people started: `💬 2 open · 3 resolved` while any are open (active or pending), or just `3 resolved` once none are. A merged pull request shows only `merged`, and an abandoned one `abandoned`.
- `waiting for …` sits under the pull request's row and names the required reviewers who haven't voted or declined.
- A red border when it needs you, and a grey one for a draft.

Merged pull requests fold into `+ N merged · show` at the end of their section. Press it to see them, and **Hide merged** to fold them again. When an abandoned one is among them, they read `+ N closed · show` and **Hide closed**.

**More actions** opens a row of buttons on the card: **Approve** and **Auto-complete** when the pull request still needs them, **Share…**, **Copy link**, **Copy branch** (the source branch) and **Open in Azure DevOps**. Each reports its result on the card.

**Mine** shows up to 100 pull requests and says when it leaves some out.

Comment counts are read in the background after the list loads, for the 60 newest active pull requests across **Mine** and **To review**, so they can show a moment after the cards. Each pull request is read again after 2 minutes, and less often, up to every 10 minutes, while nothing changes. A pull request whose comments can't be read keeps its last counts.

### Acting on several pull requests

Tick the box on each pull request you want to act on together, in any repository. A bar above the sections says how many are selected, such as `3 pull requests selected`, and has **Share…**, **Approve**, **Auto-complete** and **Clear**. Approve and Auto-complete show only when one of the ticked pull requests needs them, and act only on those; when that is not all of them, the button says how many, as in `Approve 2`. The bar then counts what went through, such as `Done for 2 of 3.`, and lists up to 5 that didn't; each card shows its own result. When the whole request fails, the message shows only in the bar. **Clear** unticks them all.

Ticks stay while you fold a section, switch between **Mine** and **To review**, or pick another repository; only the ticked pull requests in the repository you picked count. They are not remembered after a reload, and a pull request that leaves the list loses its tick.


### Approve

**Approve** votes Approved, as you, on the pull request. It shows only when the pull request is active, isn't a draft and isn't already approved by you. Any other vote of yours (waiting for the author, rejected, approved with suggestions) is replaced. When Azure DevOps refuses, the card shows the error.

### Auto-complete

**Auto-complete** sets auto-complete, as you, on the pull request. It shows only when the pull request is active, isn't a draft and hasn't auto-complete set already. It uses the three auto-complete settings (merge type, delete the source branch, complete linked work items) and never bypasses policies. The button's tooltip says which settings apply: `Auto-complete uses Merge (no fast-forward), keeps the source branch, leaves work items alone. Change this in Settings → Azure DevOps.`

Related pull requests often share one source branch. With "delete the source branch" on, the first one to merge would delete the branch the others still need. So when another active pull request in the same repository uses the same source branch, auto-complete is set with the branch kept, and the card says which pull request also uses it.

- The plugin asks Azure DevOps for the active pull requests on the branch at that moment. If the check fails, it keeps the branch and says so.
- If another pull request is already set to delete the shared branch when it completes, the card warns you. Turn that off in Azure DevOps; the plugin doesn't change it.

### To review

**To review** lists the active pull requests waiting for you, in the same repository sections and cards as Mine. You didn't create it, it isn't a draft, and either you are named as a reviewer yourself and haven't voted or declined, or one of your teams is named and you aren't. A team's pull request stays listed after a teammate votes, until you vote yourself. Your teams are the project teams you belong to, read every 30 minutes; a team is only looked up in its own project, so a team from another project, or an Azure DevOps group that isn't a team, doesn't bring a pull request in. The count shows on the status bar (see [The status bar](reference.md#the-status-bar)). The tab shows up to 50 and says when it leaves some out.

**Reviewed by you** is a group under them. It lists the active pull requests you have voted on: active, not a draft, not created by you, you voted and haven't declined. Each card has your vote above it. It holds up to 50, and it isn't part of the count. The lists refresh after you vote.

Cards in both lists show the build and policies chips, like your own. A full refresh, while the PRs tab is open, reads them for the 100 newest pull requests across both lists; the rest, and the background refresh of the count, show what was last read for the pull request's current commit, or nothing. When the checks of one pull request can't be read, its card shows what was last read and the rest of the list still loads.

## Sharing

**Share…** on a pull request opens the composer. Tick the pull requests to share (the active ones start ticked; up to 50), add an optional intro (up to 2,000 characters), check the preview, tick where it goes and press **Share**. Your choices are remembered for each organisation, people included. Each destination reports its own result.

### The message

The message has one line per pull request, built from the `shareTemplate` setting. The default is `[Pull Request {id}]({url}): {title}`, which gives "Pull Request 1234: Add retry to the sync job", where only "Pull Request 1234" is a link.

- Placeholders: `{id}`, `{title}`, `{url}`, `{repo}`, `{project}`, `{source}`, `{target}` and `{author}`.
- `[text]({url})` makes the link. A template can have one link, its text can't be empty, and its address must be http or https.
- A line break inside a value becomes a space.
- A title is always plain text. It can't add a link or markup, whatever it contains.
- An empty or invalid template falls back to the default, and the composer says why.
- The in-panel preview is drawn by Orca's Markdown view, which may make a bare URL in a title clickable. The copied text, the channel post and the chat message are not affected.

### Destinations

**Copy as rich text** puts the message on the clipboard as HTML, so pasting into Teams, Outlook or Slack gives a link. If copying fails, the result shows the plain text to copy by hand.

| OS | How it copies | Status |
| --- | --- | --- |
| macOS | `osascript` puts HTML and plain text on the clipboard | The write was checked offline against a private clipboard. Pasting into Teams, Outlook and Slack is still to be checked. |
| Windows | PowerShell puts HTML and plain text on the clipboard | Unverified. |
| Linux | `wl-copy` on Wayland or `xclip` on X11, HTML only, with no plain text alongside | Unverified. |

On Linux you need `wl-clipboard` (Wayland) or `xclip` (X11). A Wayland session needs `wl-clipboard`: an `xclip`-only Wayland session can't copy rich text. Orca starts the plugin's worker without a display, so the plugin looks for one by convention: the lowest-numbered `wayland-N` socket in `/run/user/<your uid>`, else X11 display `:0`. A session on another display may not be found.

**Post to a Teams channel** posts an Adaptive Card through the channel's Workflows webhook. It has one line per pull request, with "Pull Request N" as the link, the intro above it and a small "Shared by <you> from Orca" footer. Blank lines in the intro are dropped from the card. See below to set a channel up.

- The result says "Sent to <channel> (accepted)". That means the webhook answered with a success status. Teams doesn't confirm delivery, so check the channel.
- If Teams refuses the post, the result gives the HTTP status and says to replace the URL if the workflow changed. A 429 says Teams is throttling. No message includes the URL.
- A card over about 26 KB is refused with "Share fewer items".

**Message in Teams** opens a Teams chat link with the people and the message filled in. Whether it lands in the Teams app or a browser page is still to be checked.

- You pick people (not groups) with **Find people**. The link uses their sign-in addresses and adds your account's tenant when known.
- The message is plain text, with the link at the end of each line.
- A link over 2,000 characters isn't opened. The composer says so and suggests Copy.
- The link opens first, before anything is sent anywhere else. Orca asks before opening it; tick "Always allow" to skip that. If it wasn't opened, **Open Teams chat** tries again without posting anything twice.

**Add as reviewers** adds people or groups, each required or optional, to every ticked pull request. It adds them with no vote. Someone who is already a reviewer is skipped and the result says so, so their vote is never reset. Finding people needs Graph and Identity (Read) access.

### Setting up a Teams channel

1. In Teams, open the channel's ⋯ menu → **Workflows** → "Send webhook alerts to a channel". Finish the setup and copy the URL it gives you. Posts come from the Workflows bot.
2. In Orca, open the PRs tab and choose **Teams channels** (the settings icon in the toolbar), or choose **Manage channels** in the composer.
3. Enter a channel name and paste the URL, then press **Add channel**. The URL must be https. Names are unique and up to 100 characters, and you can add up to 20 channels.
4. **Test** posts a test message. **Replace URL** swaps in a new webhook when the workflow changes. **Remove** asks you to confirm.

Channels are shared by all your organisations. Which ones you post to is remembered per organisation.

## The pull request tab

**Open** on a card opens the pull request in its own editor tab, a custom editor for `.adopr` files. It writes `<workspace>/.orca-ado/!<id> <title> · <org>.adopr` in your focused workspace and opens it, so the tab reads like `!4101 Fix login · fabrikam`. The title is cut at 50 characters, and characters a file name can't hold become spaces. The file holds only the organisation, the project, the repository and the pull request id. Opening the same pull request again reuses its file, even after the title changes, so it doesn't open a second tab. Opening one also deletes `.adopr` files there that haven't been opened for 7 days. This needs a local workspace; without one, the card says so and offers **Open in Azure DevOps**.

The header shows `!id` and the title, the repository with the source and target branches, who opened it and when, and when it was loaded. Chips show `Draft`, `Merge conflicts`, `Auto-complete set`, your own vote, and `Completed` or `Abandoned` once it is closed. At the right are **Refresh** (or press `r`), **Copy link**, **Copy branch** (the source branch) and **Open in Azure DevOps**. A copy says it worked in a short note under the header; a failure stays until you dismiss it. The tab reads the pull request again when you come back to it after a minute away.

Under the header are your actions. **Approve**, **Approve with suggestions**, **Wait for author** and **Reject** vote as you, and your current vote is ticked; **Reject** asks you to confirm first. Votes are off while the pull request is a draft or once it is closed. On a draft, **Publish** comes first (see [Draft or published](#draft-or-published)). **Complete** merges the pull request now (see [Complete](#complete)). **Auto-complete** shows while auto-complete isn't set, and sets it with your saved merge options; once it is set (the header shows `Auto-complete set`), **Cancel auto-complete** shows instead (see [Cancel auto-complete](#cancel-auto-complete)). **Mark as draft** turns an active pull request back into a draft. **Walk me through** opens the **Walkthrough** section and starts one when there is none yet (see [Walkthrough](#walkthrough)); tick **Also run it** next to it to start the pull request's **Run** too. **Check out in Orca** opens the source branch in an Orca workspace, and creates one on it when you have none; when it needs you to create the workspace yourself, it says so and shows **Cancel** until then. Each action says how it went in a note under the header, and the tab reads the pull request again.

**Share…** opens a sheet over the tab, like the panel's share composer for this one pull request: an optional intro, a preview of the message, and **Copy as rich text**, your saved Teams channels, **Message in Teams** and **Add as reviewers** (suggesting the other reviewers, each one optional or required). It starts from the destinations you used last. A Teams chat opens from your click, before the rest is sent. Manage channels from the panel. Press `Escape` or **×** to close it.

Under the header are five sections: **Overview**, **Walkthrough**, **Files**, **Comments** and **Commits**, with the number of files and comment threads. **Overview** shows the description (see [Edit the title and description](#edit-the-title-and-description)) and the reviewers: required reviewers first, then those who voted, each with their vote. Under the description are the **Work items** linked to the pull request: each with its type, id, title (a link to it in Azure DevOps) and state, and the item it belongs to one level up, such as the Product Backlog Item a task is part of. **Details** unfolds their descriptions and acceptance criteria. Then **Add a comment** posts a general comment on the pull request. Under the reviewers, **Checks** lists the branch policies: builds and other policies, required ones first, each passed, failed, running, queued or not applicable, with **View run** for a build. On an active pull request, a build that failed or expired shows **Re-queue**, and a manual build that hasn't run yet shows **Queue**: either asks Azure DevOps for a new build, says `Build queued.`, and reads the pull request and its checks again. When the check changed since the tab read it, say it started running or was removed, nothing is queued and the banner says `This check changed. Refresh to see it.` The header sums the required checks in a chip: `Checks passed`, `Checks running · 2/3` or `1 check failed`. Work items and checks are read on their own, so when one can't be read the other still shows, with **Try again**.

Between the description and the work items, **Overview** shows your custom actions for pull requests (see [actions.md](actions.md)). Press an action to run it; an action you haven't trusted, or one that asks first, shows a preview of the agent, the workspace, the context and the prompt, with **Trust and run** or **Run**. **⚙** customizes a run: the agent, model, effort, workspace, branch, the action's inputs (Run waits until the required ones are filled in) and extra instructions. A run says how it went, with **Show it** to open the workspace, and **Problems** lists action files that couldn't be read. When a review action hands back its draft, an **Agent review** card shows it above the actions: tick and edit the comments and the summary, then **Publish N comments** posts only the ticked ones, and the tab reads the pull request again. Posted parts stay ticked. **Apply vote** casts the suggested vote (a Reject asks you to confirm), and **Dismiss** forgets the draft. The card updates when an agent hands a draft back.

**Commits** lists the pull request's newest 100 commits, newest first, each with its short SHA, first line, author and age, and **Copy SHA**. The tab remembers, for each pull request and for 60 days, which section and file were open and which files you marked viewed.

**Files** lists the changed files as a tree on the left, folders first, with a folder that holds only one folder joined to it, as in `src/app`. Each file has a letter for how it changed: `A` added, `M` edited, `D` deleted, `R` renamed. Click a folder to fold it. The box above the tree filters by path, and the count under it says how many files you have viewed, as in `3 of 12 viewed`. The file you pick shows on the right with its path (and the old path of a rename), **Mark viewed**, and its changes as a unified diff with old and new line numbers, added lines green and removed lines red. Files the diff can't show say why instead. A viewed file keeps its tick after a push that leaves it alone; when a push changes, deletes or renames it, the tick goes.

Above the diff, **Unified** and **Split** switch between one column and the old and new sides next to each other; the tab remembers your choice for each pull request. Code is coloured for TypeScript and JavaScript, HTML (with Angular attributes), Java, Kotlin and C#, JSON, YAML, XML, SQL, CSS and Markdown, and a changed line paired with the line it replaced marks the words that differ (lines over 500 characters are not compared). Each hunk header has **Show more context**, which adds 25 unchanged lines around every change, and **Whole file**; **Less context** goes back to 3. When the expanded diff is too large to send whole, the tab shows the lines around the hunk you expanded and says so. A diff that already shows the whole file has no such links.

Opening **Files** also counts the added and removed lines of the first 200 files, as `+12 −3` beside each file and summed on folders. A folder shows `≥` when some file in it can't be counted (binary or too large) or is past the first 200, and such a file shows `?`. Counts are kept for each version of a file, so a refresh counts again only the files a push changed.

Comment threads show under the line they are on, in both layouts; threads on the whole file, or on lines the diff doesn't show, sit above the diff. Each thread has a box to reply and **Resolve** or **Reactivate**. A file with threads has `💬` and their number in the tree, highlighted while any is unresolved. Click a line number to comment on that line (the new side, or the old side of a deleted file), or **Comment** above the diff to comment on the whole file. After a comment, reply or status change, the tab reads the pull request again; a refusal shows under the box, and what you typed stays there.

**Comments** lists every thread, unresolved first and then the resolved ones folded away, with a box for a general comment at the top. Each thread's file and line is a link that opens it in **Files** and scrolls to it.

Keys, when you aren't typing in a field: `j` and `k` move to the next and previous file, in the tree's order and only through files the filter matches; `n` and `p` jump to the next and previous change in the diff; `v` marks the file viewed or not; `r` refreshes.

### Walkthrough

**Walkthrough** has your Default agent explain the pull request step by step, so you understand it before you review it. With none yet, the section explains this and has **Walk me through this pull request**. The agent works on a local checkout of the pull request's source branch, found or made as [Check out in Orca](#check-out-in-orca) does: a workspace already on the branch, a clone or worktree on it in a linked folder project, else a new workspace or worktree the plugin makes on it, and the tab says when it created a workspace. When the checkout is a folder inside a folder project, the agent starts in that folder project's workspace and its prompt says where the code is. When the plugin can't create it, the walkthrough doesn't start and says why: check the branch out in Orca, then press **Walk me through** again. It never arms the branch for your next workspace. It refuses a pull request that is no longer active or comes from a fork, and a repository with no local copy, with Check out's messages. The agent reads the changes from context files written to a new `.orca-ado/context/_walkthrough-pr-<id>-<time>` folder for each run, in the workspace it starts in. The context includes the work items: each linked Task, its parent Product Backlog Item (PBI) with its description and acceptance criteria, and the PBI's other tasks with their state, so the agent can say what this pull request does for the PBI and what is left. While the agent writes, the section says `<agent> is writing the walkthrough in <workspace>…`, with **Show workspace** and **Stop waiting**; the walkthrough shows by itself when the agent hands it back. When what it wrote can't be read, the section says why, with **Try again**.

**Also run it**, next to **Walk me through this pull request** and **Walk me through again**, also starts the pull request's **Run** (see [Running a pull request](#running-a-pull-request)) once the walkthrough has started, with your **Install dependencies** choice. The plugin remembers the box across pull requests. When the run can't start, the tab says why.

A walkthrough has:

- a **Summary** of what the pull request achieves for the work item;
- **Acceptance criteria**, each `Met`, `Partial` or `Not addressed`, with a note;
- numbered steps, each with **What**, **Why**, **How it ties to the work item** and the lines it covers, shown with a little context in the same diff style as **Files**. **View in Files** opens the file in **Files** at that line;
- **Flags**: each a `Risk`, `Question` or `Out of scope`, and one on a file links to it in **Files**.

Tick **Understood** on a step once you follow it; a line such as `3 of 7 steps understood` keeps count. Understood steps fold and turn grey; click a folded step's title to open it again. `j`/`k` (or `n`/`p`) move between steps. The walkthrough and the ticks are saved for each pull request, with the commit it was made for. After new commits it says `Made for an earlier version — N new commits` with **Walk me through again**. **Walk me through again**, also at the bottom, asks the agent for a new walkthrough, which replaces the old one and clears the ticks.

### Complete

**Complete** shows while the pull request is active and isn't a draft. It opens a form under your actions, titled with the target branch, with:

- **Merge type**, **Delete source branch** and **Complete linked work items**, starting from your auto-complete settings. What you change here is for this pull request only and isn't saved;
- **Merge commit message**, starting as `Merged PR <id>: <title>`;
- **Bypass branch policies** and a required reason, only when Azure DevOps lets you bypass the policies on the target branch.

The form completes the commit the tab shows. When new commits arrived after the tab loaded, it says so: refresh to review them first, since Azure DevOps refuses to complete the older commit. `Ctrl+Enter` (`Cmd+Enter` on a Mac) completes and `Escape` cancels. While it runs, the button says `Completing…`. When Azure DevOps refuses, such as for merge conflicts or a failing policy, the form stays open with your choices and says why. Azure DevOps sometimes keeps merging for a while; the header then shows `Completing…` and the tab reads the pull request again every few seconds until it is completed or the merge fails. The PRs lists refresh after a completion.

### Cancel auto-complete

While auto-complete is set on an active pull request, your actions show **Cancel auto-complete**. It asks you to confirm first: **Cancel auto-complete** turns auto-complete off, whoever set it, and **Keep it** (or `Escape`) leaves it on. Like Complete, it waits while another write to the pull request runs. When auto-complete was already turned off meanwhile, it says `Auto-complete was already off.` The tab reads the pull request again and the PRs lists refresh.

### Draft or published

On an active draft, your actions show **Publish**: it publishes the draft so reviewers are notified and can vote, and says `Published — reviewers can vote now.` On an active pull request that isn't a draft, **Mark as draft** turns it back into a draft and says `Marked as draft.` Neither asks first. Like Complete, each waits while another write to the pull request runs, and Complete and Auto-complete wait for it. When someone already did it meanwhile, it says `Already published.` or `Already a draft.` The tab reads the pull request again, so the `Draft` chip, the votes, **Complete** and **Auto-complete** follow, and an open Complete form closes once the pull request is a draft. The PRs lists refresh.

### Edit the title and description

On an active pull request, drafts included, a pencil beside the title and another in the **Description** card's title row switch each to an inline editor with **Save** and **Cancel**. Anyone who may change the pull request in Azure DevOps can use them.

- The title becomes a text box: `Enter` or `Ctrl+Enter` (`Cmd+Enter` on a Mac) saves, `Escape` cancels. It is trimmed, can't be empty and holds up to 400 characters.
- The description becomes a Markdown text box with **Write** and **Preview** tabs. It starts from the description exactly as Azure DevOps keeps it, with mentions and links as written, and **Preview** shows how it reads. `Ctrl+Enter` (`Cmd+Enter` on a Mac) saves, `Escape` cancels. It holds up to 4,000 characters; a counter shows near the limit.

Save sends only the field you edited, and says `Title saved.` or `Description saved.`; when the text matches what Azure DevOps has, it says `No changes to save.` Like Complete, Save waits while another write to the pull request runs, and while it saves it says `Saving…`. When Azure DevOps refuses, the editor stays open with your text and the note says why. After a save the editor closes, the tab reads the pull request again and the PRs lists refresh. Opening another pull request drops an unsaved edit.

### Votes and other writes

A new vote replaces your earlier one. Pressing the vote you already have changes nothing and says so. When Azure DevOps records a different vote from the one you pressed, the result says what it recorded. The PRs lists refresh after a vote.

Votes, replies, status changes and file comments read the pull request or thread again first; a general comment is sent as is. Each write sends one request, never retries, and reports what Azure DevOps answered. Its button is off while it runs. A vote is refused when the pull request is no longer active or is a draft. A thread deleted meanwhile and a file a later push dropped are refused with a message.

### The diff

Azure DevOps has no unified diff, so the plugin works it out. It compares the file at the pull request's latest push with the common ancestor of the source and target branches. That shows what the pull request changes, not what the target gained since. A diff has three lines of context around each change unless you ask for more.

A line comment lands on the new file's line for an added, edited or renamed file, and on the old file's line for a deleted file. A line removed from an edited file can't take a line comment here.

#### What isn't shown

The tab says why when it leaves something out:

- **Binary files** show no diff and take comments on the whole file only.
- **Files over 2 MiB** show no diff. The plugin doesn't read them, so it can't check a line number. When the side a comment lands on is that large, comment on the whole file.
- **Files of more than 50,000 lines** show no diff either. The tab says the file is too large to show.
- **Too many changes:** an edit of more than 2,000 changed lines (roughly) shows no diff. An added or deleted file, or a change that only adds or only removes one block of lines, has no such limit and shows the block up to its first 60 KiB.
- A diff stops at 60 KiB and says how many lines it shows. Lines over 1,000 characters are cut.
- When Azure DevOps hasn't worked out the pull request's common ancestor yet, there is no diff. Refresh in a moment.

For the files too large or with too many changes, the tab suggests **Check out in Orca**, where Source Control shows the whole change.

### Comments

A thread shows where it is (`General`, a file, or a file and line, with `(old)` for the old side), its status (Active, Pending, Resolved, Won't fix, Closed or By design) and its comments with author and time. A renamed file also shows the threads on its old path. Vote changes and other system messages, and deleted comments, aren't listed.

- **Reply** posts under the thread's first comment.
- **Resolve** sets the thread to Resolved. **Reactivate**, shown on a resolved thread, sets it to Active.
- A comment can be up to 10,000 characters.

Comments are shown as rich text, and `@` mentions show names. The plugin keeps at most 100 threads and 20 comments in each (the first and the newest 19), and cuts a comment at 8,000 bytes. The tab counts every thread, says how many it shows, and says how many replies it left out. Some comments may be dropped to keep a very large review within one answer, and it says so.

### Check out in Orca

**Check out in Orca** gets the pull request's source branch into a workspace. When you have none on it, the plugin creates one in the repository's Orca project. When it can't, it tells Orca to use the branch for the next workspace you create. When the repository is only cloned inside an Orca folder project, such as `~/work` holding several clones, it uses that clone instead (see [In a folder project](#in-a-folder-project)).

1. Press **Check out in Orca**. The plugin reads the pull request again and looks in your local workspaces for one whose git remote is the pull request's repository. It prefers one already on the source branch, then a git worktree, then the one in focus. It refuses when the pull request is no longer active or comes from a fork (check it out from the fork's repository).
2. If that workspace is already on the source branch, Orca opens it. You are done. Otherwise, when a clone or worktree in a linked folder project is already on it, the plugin opens that folder project's workspace and says `Opened <workspace>. <folder> is already on <source>.` You are done too.
3. Otherwise, when that workspace is a git worktree of an Orca project, the plugin creates a new workspace in that project, named after the source branch and made from the remote's copy of it, and opens it. The tab says `Created a workspace on <source> and opened it.` You are done; go to step 6. When a local branch of that name exists already, Orca may name the new branch `<source>-2`, as in step 5; the plugin remembers that workspace, and Check out, Run and Walk me through reuse it while it stays on that branch. Two of them started at once share one create.
4. When the plugin can't create it, it shows the repository's workspace (unless it is in focus) and arms Orca's next new workspace for 10 minutes. The tab says what to do, adds `Couldn't create it automatically: <reason>.`, and has a **Cancel** button.
5. In Orca, create a new workspace in that repository's project and leave its branch options alone. It gets the source branch, made from the remote's copy. When a local branch of that name is checked out in another workspace, or sits at another commit than the remote's, it gets `<source>-2` from the same remote branch. Pushing from `<source>-2` creates a new branch on the remote; it does not update the pull request.
6. In Source Control, set the compare base to the target branch. Orca starts the new worktree's compare at the source branch itself, so the compare shows nothing until you change it.

The arm, when the plugin falls back to it, works like this:

- It serves one workspace and lasts 10 minutes.
- The next new workspace you create in Orca gets it, in any project. The plugin can't tie the arm to a project. A workspace made with the `orca` command or by an automation gets it too, so create the one you want first. A new folder workspace doesn't use it.
- Arming replaces an earlier arm. **Start a workspace and agent** on a work item cancels it, so its new workspace keeps the item's branch. A workspace the plugin creates on a pull request's branch cancels that pull request's arm, and never takes another one.
- The workspace takes the branch name as its name.
- **Cancel** disarms it, and never a later arm that replaced it. The box goes away by itself when a new workspace takes the arm, another arm replaces it or the 10 minutes are up. Closing or reloading the tab removes only the box: the arm still serves the next new workspace until it expires.
- When a local branch of the source's name exists and Orca has never fetched the remote's copy, Orca bases the workspace on that local branch as it is, without fetching. It may be behind, or hold commits you haven't pushed.

#### In a folder project

An Orca folder project that holds clones, linked to the pull request's Azure DevOps project (see [Repositories in the project folder](work.md#repositories-in-the-project-folder)), works too, as the actions do:

- A clone of the repository in it, or a worktree of one (wherever the worktree is), that is already on the source branch is used as it is.
- Otherwise the plugin makes a plain git worktree of the clone on the source branch, next to it in `<repo>-worktrees/<branch>`, from the remote's copy, and opens the folder project's workspace. It fetches the branch first when no local branch of that name exists; an existing local branch is used as it is, without fetching. The tab says `Checked out <source> in <folder>. Opened <workspace>.`
- When there is no Orca project of the repository and no clone of it in a folder project linked to the pull request's Azure DevOps project, Check out refuses: `No local copy of <repo> found. Clone it into a folder project in Orca that's linked to the Azure DevOps project <project>, or open it in Orca as a project, then try again.` A folder project that isn't linked isn't searched. When the repository is open in Orca only as a folder project of its own, with no linked clone, it refuses too: open it as a git project and press again.

### Running a pull request

The **Run** card, first on **Overview**, starts the pull request's app in its workspace. It shows the steps it will run, where they came from and the workspace on the source branch, or the checkout's folder when it is a clone or worktree inside a folder project. The steps run in that checkout, and their terminals open in the folder project's workspace.

The steps come from `.orca/run.md` at the root of the repository, on the pull request's branch:

```markdown
# Install
- web: `npm ci`
- api: `./mvnw -q install -DskipTests`

# Run
- API in api: `./mvnw spring-boot:run`
- Web in web: `npm start`
- Docs: `npx serve docs`
```

- Under **Install**, each line is `- folder: \`command\``. The steps run one after another, each in its folder.
- Under **Run**, each line is `- Name in folder: \`command\``, or `- Name: \`command\`` to run at the repository root. Each step gets its own terminal, titled `Name · PR <id>`.
- Folders are relative to the repository root and must exist in it. Headings can be any level. Lines without a command in backticks, and code blocks, are notes.
- A line the card can't read shows as a problem with its line number, and **Run** stays off until you fix it.

Without `.orca/run.md`, the card detects what to run at the repository root and in its direct subfolders: an npm project with a `start` script installs with `npm ci` (or `npm install` without a `package-lock.json`) and runs `npm start`; a Maven project installs with `mvn -q install -DskipTests` and runs `mvn spring-boot:run`, using its `mvnw` wrapper, or the root's, when there is one. The card says the steps were detected. When nothing is found, it asks you to add `.orca/run.md`.

When the steps were detected, nothing was found or `.orca/run.md` has problems, and a workspace is on the source branch, the card offers **Write .orca/run.md with an agent**. It starts the agent **Set up actions** uses (the `setupAgent` setting, else your Default agent) in that workspace, with a prompt that explains the format above, and, for a checkout inside a folder project, says to write the file there. The agent looks at the repository (Angular apps, Maven profiles, custom CLIs that deploy to Kubernetes, READMEs and scripts) and writes `.orca/run.md`, Install and Run steps with notes. It's told not to start servers itself or commit the file. The card then says the agent is writing it; press **Read again** once it's done to read the new steps. Without a workspace on the branch, the button isn't there: press **Run** to check the pull request out first.

**Install dependencies** runs the Install steps first in a terminal titled `Install · PR <id>`. The card says `Installing…` and opens the run terminals once every step succeeded. When a step fails, it says `Install failed — see the Install terminal.` and opens nothing; an install that takes over 30 minutes stops being watched the same way. The plugin remembers the box across pull requests. Untick it to start the run terminals straight away.

**Run** first checks the pull request out (see [Check out in Orca](#check-out-in-orca)). When a workspace is already on the source branch, or the plugin creates one, it runs there. When the plugin can't create it, it arms Orca's next new workspace, and the card says `Waiting for the workspace… Create it in Orca's dialog.` Once you create that workspace, the run starts in it by itself, with the **Install dependencies** choice you made. **Cancel** stops waiting and disarms the checkout. When the arm runs out after 10 minutes, another arm replaces it or the workspace isn't created, the card says `The workspace wasn't created, so the run didn't start. Press Run again to retry.` The wait lives only as long as the plugin is loaded, like the arm: after Orca or the plugin restarts, press **Run** again. While it runs, the card says `Running 2 terminals`. **Show terminals** brings the run's terminals forward. **Stop** closes the terminals the run opened, Install included, and only those. Closing them yourself stops the run too. The plugin keeps each run, so **Stop** still works after Orca restarts.

One run per checkout: while one pull request runs in a workspace or checkout, **Run** on another pull request in the same one says so and starts nothing. Checkouts side by side in one folder project each run their own. Stop the first one. Running needs bash or zsh on macOS or Linux.
