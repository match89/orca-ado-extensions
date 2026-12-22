# Azure DevOps for Orca

![Azure DevOps for Orca: a board you can work in, one-click agents, and pull requests, pipelines and wikis](assets/cover.jpg)

Azure DevOps work items, pull requests, pipelines and wikis in the [Orca](https://github.com/stablyai/orca) sidebar, a full-tab board you can work in, and a workspace and agent started from any item in one click. Connect any number of organisations with the Azure CLI, a Microsoft account or a personal access token, and each one stays pinned to the account you signed in with.

Unofficial: not made or endorsed by Microsoft. Azure DevOps is a trademark of Microsoft.

## Install

Find **Azure DevOps** in Orca's plugin list ([catalog page](https://onorca.dev/plugins/kloppers-labs/orca-azure-devops)), or run:

```bash
orca plugin install kloppers-labs/orca-azure-devops
```

Orca lists what the plugin may do before you approve it, and [Permissions](docs/reference.md#permissions) explains each item. Starting a workspace or an agent from an item asks Orca to create the workspace and start the agent (`workspace:create`, `agent:launch`). Only cloning a repository runs one line in a terminal of yours (`terminal:send`): `git clone`, `orca repo add` and `orca worktree create`. The plugin runs its own code with your account's access; community plugins are checked by machine, not reviewed by the Orca team. `orca plugin update` fetches newer releases.

Then open **Azure DevOps** in Orca's sidebar, connect an organisation and link the focused Orca project to an Azure DevOps project, as [Connecting and signing in](docs/connecting.md) describes. Everything below works with the linked project only.

## What it does

- **Work:** the linked team's sprint and board, each in a full tab: the sprint from the calendar icon in the panel header, the board from **+ → Azure DevOps board**. The sprint shows tasks by state with suggested moves for your merged pull requests; the board with drag-and-drop, where a card opens its details, tasks and comments beside the board to comment, reassign, and tick off or add tasks; a workspace and an agent started in one click from an item on the sprint or the board, in any repository in Orca or one it clones from Azure DevOps. [Work guide](docs/work.md)
- **Pull requests:** one card per pull request in repository sections you can star to the top, with its checks, votes, open comments and draft state at a glance, **Mine** and **To review** (yours and your teams'), Approve, Auto-complete, Copy link and Copy branch, sharing to Teams or the clipboard, a bar to approve, auto-complete or share several ticked pull requests at once, and PR reviews with diffs, votes and comment threads, also in a pull request tab of its own. [Pull requests guide](docs/pull-requests.md)
- **Actions:** your own buttons on work items, pull requests, pipeline runs, releases and failed tests that start Copilot or Claude, optionally as one of your custom agents, with the object's details written into the workspace. An agent can hand back review comments or a pull request draft for you to edit and publish. The **Actions** tab has an agent propose action files for a project and flags agents, skills or Azure DevOps changes that need them updated. [Actions guide](docs/actions.md)
- **Pipelines:** your runs grouped by project with their stages, an **All** view with every pipeline's last 5 outcomes and latest commit on the branches you choose, with starred pipelines in your order at the top, approvals you can give or share, and a full-tab run view with a live log, the commits and work items it built, an error summary, failed tests with their screenshots, and artifact and log downloads. [Pipelines guide](docs/pipelines.md)
- **Releases:** classic releases with their stage chips, filtered to **Mine**, **Running** and **Failed**, an **All** view with the last deployment to each stage and the last 5 releases of every definition, starred ones first, and a release tab with stage logs, what changed since the previous release, failed tests with their screenshots, Download all logs (whole or one stage) and Watch. [Releases guide](docs/releases.md)
- **Wiki:** a page tree, search, Open in tab with Mermaid diagrams drawn, and Edit in Orca with a Publish that handles conflicts. [Wiki guide](docs/wiki.md)
- **Everywhere:** desktop notifications, `ADO · N failed · N approvals · N to review` on the status bar, and proxy and certificate settings for restricted networks. [Reference](docs/reference.md)

## Screenshots

<table>
  <tr>
    <td colspan="2"><img src="assets/screenshots/board.jpg" alt="The full-tab board with a card's details open: description, tasks, a pull request and its check, a comment and the start footer"></td>
  </tr>
  <tr>
    <td colspan="2">A board you can work in: open a card to comment, reassign, tick off tasks or start an agent.</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/pull-requests.jpg" alt="The PRs tab with release sets grouped by project, and the To review list"></td>
    <td width="50%"><img src="assets/screenshots/pipelines.jpg" alt="The Pipelines tab with runs, their stage chips and a production approval"></td>
  </tr>
  <tr>
    <td>Pull requests grouped by project, ready to share, approve or review.</td>
    <td>Every run with its stages, and approvals you can give or share.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="assets/screenshots/wiki.jpg" alt="The Wiki tab with the page tree, drafts and a page with diagram and table cards"></td>
  </tr>
  <tr>
    <td colspan="2">Browse and edit wikis; Open in tab draws Mermaid diagrams full width.</td>
  </tr>
</table>

## Requirements

- Orca 1.4.304 or later.
- To clone a repository from an item: macOS or Linux, with bash or zsh as your shell.
- For Azure CLI sign-in: Azure CLI 2.54 or later.
- For Sign in with Microsoft: an app registration an admin creates once, as [Registering the app (for admins)](docs/connecting.md#registering-the-app-for-admins) describes. Without one, use the Azure CLI or a personal access token.

## Documentation

- [Connecting and signing in](docs/connecting.md): the three ways to connect, PAT scopes, troubleshooting, registering the app, and proxies and certificates
- [Work, the board and agents](docs/work.md)
- [Actions: your own agent buttons on work items, pull requests and runs](docs/actions.md)
- [Pull requests, sharing and reviews](docs/pull-requests.md)
- [Pipelines and runs](docs/pipelines.md)
- [Releases](docs/releases.md)
- [The Wiki tab](docs/wiki.md)
- [Notifications, polling, settings and permissions](docs/reference.md)
- [Development](docs/development.md): building, testing, and the live checks still pending

## Feedback and security

Report problems and ideas in [Issues](https://github.com/kloppers-labs/orca-azure-devops/issues). Never paste a token, a sign-in code or a Teams webhook URL there. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
