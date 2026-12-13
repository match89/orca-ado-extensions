# Actions: your own agent buttons on work items

An action is a Markdown file that adds a button to a work item's details in the Work tab. Pressing it creates or uses the item's workspace, writes the item's details into files there, and starts Copilot or Claude with your prompt, optionally as one of your custom agents.

Actions on pull requests and pipeline runs, and actions that hand a draft back for you to publish, are planned. Files that use them show in the problems list as supported in a later version.

## Where action files live

- **The repository:** `.github/ado-actions/*.md`, read from the main checkout of the item's Orca project, so a file works before you commit it and a worktree never needs it. Share them with the team by committing them.
- **Just you:** `~/.orca-azure-devops/actions/*.md`, offered on every item in every repository.

The repository is the item's workspace's project, or the repository chosen under **Repository** while the item has no workspace. With neither, only your own actions show. The plugin reads at most 50 files of at most 64 KB from each folder. The file name, without `.md`, is the action's id: letters, digits, dots, dashes and underscores.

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
| `on` | yes | `workItem`. |
| `workspace` | yes | `newBranch`: the item's workspace, or a new one on the branch your branch template gives, in the chosen repository. `current`: the item's workspace only; the button is off until it has one. |
| `when` | no | Show the button only for matching items. `type` and `state` take a name or a list, compared without case; `assignedToMe` is `true` or `false`. All given filters must match. |
| `agent.cli` | no | `copilot` or `claude`. Without it, your **Default agent** setting. |
| `agent.name` | no | A custom agent to run, see Custom agents. |
| `context` | no | What to write into the context folder, see Context files. Default: `[item]`. |
| `confirm` | no | `true` shows the prompt every time before it runs. |
| `output` | no | `none`, the default. |

## The prompt

Everything after the front matter is the prompt. `{{name}}` is replaced with these values; any other name is a problem.

| Variable | Value |
| --- | --- |
| `{{contextDir}}` | The context folder, relative to the workspace: `.orca-ado/context/<action>-<item id>` |
| `{{outputFile}}` | `{{contextDir}}/output.json`, for actions that hand something back later |
| `{{branch}}` | The workspace's branch |
| `{{org}}`, `{{project}}` | The item's organisation and project |
| `{{item.id}}`, `{{item.type}}`, `{{item.title}}`, `{{item.url}}` | The item |

Values from the item are pasted as they are. Treat them as data in your prompt, for example by pointing the agent at the files rather than pasting the description.

The prompt must stay under 100,000 bytes (24,000 on Windows), as Orca passes it on the command line. Long material belongs in context files.

## Context files

Before the agent starts, the plugin writes Markdown files into the context folder in the workspace. `.orca-ado` holds a `.gitignore` of `*`, so they are never committed. A rerun rewrites them and removes those the action no longer asks for.

| Source | File | Holds |
| --- | --- | --- |
| `item` | `item.md` | Type, state, column, assignee, parent, link, description and acceptance criteria |
| `comments` | `comments.md` | The discussion, oldest first |
| `links` | `links.md` | Related items and other links |
| `tasks` | `tasks.md` | The tasks under the item, done or not |
| `parent` | `parent.md` | The parent item, as `item.md` has it |
| `linkedPrs` | `linked-prs.md` | Linked pull requests with state, target and build |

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

Files the plugin can't use are listed under **N action files have problems** below the buttons, with the file and the first problem found, such as `Unknown key "extra"` or `Line 4: indent with spaces, not tabs.` Fixing the file and reopening the item clears it.
