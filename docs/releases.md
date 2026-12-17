# Releases

Classic releases (Azure DevOps **Pipelines → Releases**) have their own tab in the panel, beside **Pipelines**, and open in a full tab like a run. YAML pipelines with deployment stages are runs, and show in the [Pipelines tab](pipelines.md).

The plugin only reads releases. Approving a stage, redeploying and creating a release stay in Azure DevOps (**Open in Azure DevOps**).

## The Releases tab

The tab lists the latest 25 releases of the linked Azure DevOps project, newest first. A footnote under the list says how many it read.

### Filters

- **Mine**: releases you created, or that were created for you.
- **Running**: releases with a stage deploying, or waiting for an approval, a gate or an agent.
- **Failed**: releases with a failed stage that changed in the last 7 days.
- **All**: every release definition with the release last deployed to each of its stages.

Running and Failed show their counts. The tab remembers the filter for each workspace.

### All release definitions

**All** lists every enabled release definition of the linked project, by folder, with a search box. Each stage shows one chip with the state of the release last deployed to it, the way the Azure DevOps releases overview does, so one definition can show stages from different releases. The chip's tooltip names the release, and pressing it opens that release in the release tab. A stage nothing was ever deployed to shows `<stage> · never`, greyed out.

### A release card

- The state, the release definition and when a stage last started or finished.
- The release name, the version and branch of its primary artifact, like `20261215.1 · main`, and, outside Mine, who created it.
- A chip for each stage with its state.
- **Open release** opens the release tab.
- **Watch** (the bell) notifies you when the release stops deploying: `<definition> <release> failed` or `<definition> <release> finished deploying`, with the state of its stages. It works while a stage is deploying or waiting. The plugin keeps up to 20 watched releases, and forgets them when it restarts. Watching follows the `notifyWatchedRuns` setting.
- **Open in Azure DevOps** opens the release there.
- **Actions** shows the release's agent actions; **Hide actions** closes them. See [Actions](actions.md).

## The release tab

**Open release** writes `<workspace>/.orca-ado/<org>.r<releaseId>.adorelease` in your focused workspace and opens it, the same way **Open run** writes an `.adorun` file (see [The run tab](pipelines.md#the-run-tab)). It needs a local workspace, and refuses a release from a project no Orca project is linked to.

The tab is the run tab's layout, with stages in place of a run's stages, and their jobs and tasks:

- **Logs**: the stage strip, the jobs and tasks of the selected stage with their durations, the **Errors** box, and the log of the selected task. [The log](pipelines.md#the-log) and [Errors and Open in Orca](pipelines.md#errors-and-open-in-orca) work as in a run. A stage that hasn't deployed has no jobs yet.
- **Tests**: the failed tests of every stage. Each names its stage and test run. See below.
- **Artifacts**: **Release logs**, every log of the release as one zip, and one row per stage that has deployed, with that stage's logs. This is Azure DevOps's **Download all logs**, whole or split by stage.
- The toolbar has the state, **Watch** and **Open in Azure DevOps**. There's no rerun or cancel.
- Your release actions show below the toolbar, and failed test actions in **Tests**. See [Actions](actions.md).

The tab reads the release again every 15 seconds while it is visible and a stage is deploying or waiting.

### Failed tests and screenshots

The plugin reads the test runs Azure DevOps published for the release, from an hour before it was created to an hour after its last stage changed. It finds screenshots as a run does ([Failed tests and screenshots](pipelines.md#failed-tests-and-screenshots)): images attached to a failed test, then images and zips attached to its test run, then the release logs zip, including zips inside it, like a `screenshots.zip` a stage published to its logs. The release logs zip is read only up to 100 MB.

### Downloads

**Download** saves to your download folder (`downloadFolder` in the [settings](reference.md#settings)), named after the release, like `Web-CD Release-42 logs.zip` or `Web-CD Release-42 Production logs.zip`. Names never overwrite, and **Reveal** shows the file, as for runs.

A stage's logs are cut out of the release logs zip without unpacking it. When the whole zip is over 100 MB, the stage row says so: download all logs instead.

## Access

Releases need **Release: Read** (`vso.release`), and the failed tests **Test Management: Read** (`vso.test`). Without Release access the tab says so. See [PAT scopes](connecting.md#pat-scopes).

## Refreshing

- The tab reads the list when it opens, when it's over 20 seconds old, and every 60 seconds while it is visible. **Refresh** reads it at once. Nothing reads releases while the tab is hidden.
- Watched releases are read every 60 seconds until they stop deploying.
- A release that has stopped deploying is kept on disk with its logs and failed tests, so its tab shows at once next time and is checked in the background (see [Saved on disk](reference.md#saved-on-disk)). The release tab remembers what it showed, like the [run tab](pipelines.md#what-the-tab-shows).
