import { Badge, Box, Button, Callout, EmptyState, IconButton, Input, read, Row, set, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import { commitLine, latestRun, MAX_BRANCHES, type BranchRun, type BranchStatus, type PipelineStatus, type PipelinesOverview } from '../../shared/overview'
import type { RunState } from '../../shared/pipelines'
import { RUN_STATE_TEXT, RUN_STATE_TONE } from '../../shared/runs'
import type { OrgStatus } from '../../shared/types'
import { counted, OPEN_IN_ADO } from '../copy'
import { ScopedEmpty } from '../group'
import { choicesOf, inScope, type Choices, type Place } from '../grouping'
import { STATE_BADGE } from '../pipelines/run-card'
import { runsPrefs, scopeIn } from '../prefs'
import { linkedProject } from '../state'
import { LoadFailure } from '../snapshot-parts'
import { foldActions, ScopePickers, TabToolbar, type ToolAction } from '../toolbar'
import { Folders, matchesSearch } from './folders'
import { CardHeader, LatestActions, MetaLine } from './latest'
import { MoveButtons, splitStarred, StarButton, StarredGroup } from './starred'
import {
  branchEditor,
  branchNotice,
  closeBranches,
  editBranches,
  noteOf,
  openExternal,
  openFrom,
  pipelinesAll,
  refreshOverview,
  retryOverview,
  saveBranches,
  savingBranches,
  typeBranches,
  type BranchTarget
} from './state'

export const RUN_GLYPH: Record<RunState, string> = {
  queued: '○',
  running: '●',
  waiting: '⏸',
  cancelling: '⊘',
  succeeded: '✓',
  warning: '!',
  failed: '✗',
  canceled: '⊘'
}

const placesOf =
  (linked: { id: string; name: string }) =>
  (pipeline: PipelineStatus): Place[] => [
    { projectId: linked.id, projectName: linked.name, repoId: pipeline.repo?.id ?? null, repoName: pipeline.repo?.name ?? null }
  ]

function runText(run: BranchRun): string {
  return [`${run.number} ${RUN_STATE_TEXT[run.state]}`, run.commit ? commitLine(run.commit) : ''].filter(part => part !== '').join(' · ')
}

/** One branch's runs, newest first: the one going, then the finished ones, as ✓ and ✗. */
function BranchRuns({ pipeline, status }: { pipeline: PipelineStatus; status: BranchStatus }): OrcaNode {
  const runs = [...(status.running ? [status.running] : []), ...status.recent]
  return (
    <Row gap="xs" align="center">
      <Text size="xs" muted>
        {status.branch}
      </Text>
      {runs.length === 0 ? (
        <Text size="xs" muted>
          no runs
        </Text>
      ) : (
        <Row gap="none" align="center">
          {runs.map(run => (
            <Button
              key={run.buildId}
              size="xs"
              variant="ghost"
              tone={RUN_STATE_TONE[run.state]}
              tooltip={`${status.branch} · ${runText(run)}`}
              onPress={() => openFrom(pipelinesAll, pipeline.id, { buildId: run.buildId })}
            >
              {RUN_GLYPH[run.state]}
            </Button>
          ))}
        </Row>
      )}
    </Row>
  )
}

function BranchEditor({ target, custom }: { target: BranchTarget; custom: boolean }): OrcaNode {
  const editor = read(branchEditor)
  const notice = read(branchNotice)
  const saving = read(savingBranches)
  if (!editor) return null
  const project = target === 'project'
  return (
    <Box border radius="md" padding="sm" gap="xs">
      <Input
        label={project ? 'Branches for every pipeline' : 'Branches for this pipeline'}
        value={editor.text}
        placeholder="main, develop"
        onChange={typeBranches}
        onSubmit={() => saveBranches()}
      />
      <Text size="xs" muted>
        {project
          ? `Up to ${MAX_BRANCHES}, separated by commas. Leave empty to show each repository's default branch.`
          : `Up to ${MAX_BRANCHES}, separated by commas. Leave empty to use the project's branches.`}
      </Text>
      <Row gap="xs" wrap>
        <Button size="xs" variant="solid" disabled={saving} onPress={() => saveBranches()}>
          Save
        </Button>
        {!project && custom ? (
          <Button size="xs" variant="ghost" disabled={saving} onPress={() => saveBranches(true)}>
            Use project branches
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" disabled={saving} onPress={closeBranches}>
          Cancel
        </Button>
      </Row>
      {notice ? <Callout tone="danger">{notice}</Callout> : null}
    </Box>
  )
}

interface RowProps {
  org: string
  projectId: string
  pipeline: PipelineStatus
  starred: boolean
  known: readonly number[]
  /** The starred pipelines shown, when this row is one of them. */
  order: readonly number[] | null
}

function PipelineRow({ org, projectId, pipeline, starred, known, order }: RowProps): OrcaNode {
  const note = noteOf(pipelinesAll, pipeline.id)
  const editing = read(branchEditor)?.target === pipeline.id
  const latest = latestRun(pipeline)
  const about = latest ? [latest.run.number, latest.branch, latest.run.commit ? commitLine(latest.run.commit) : ''].filter(part => part !== '').join(' · ') : null
  return (
    <Box border radius="md" background="card" padding="sm" gap="xs">
      <CardHeader
        name={pipeline.name}
        badge={latest ? <Badge tone={RUN_STATE_TONE[latest.run.state]}>{STATE_BADGE[latest.run.state]}</Badge> : null}
        tools={
          <>
            <StarButton view={pipelinesAll} id={pipeline.id} starred={starred} known={known} />
            <IconButton
              icon="branch"
              label={pipeline.custom ? "Change this pipeline's branches" : 'Choose branches for this pipeline'}
              size="xs"
              variant={pipeline.custom ? 'solid' : 'ghost'}
              onPress={() => (editing ? closeBranches() : editBranches(pipeline.id))}
            />
            <IconButton icon="open-external" label={OPEN_IN_ADO} size="xs" variant="ghost" onPress={() => openExternal(pipelinesAll, pipeline.id, pipeline.url)} />
          </>
        }
      />
      {about ? <MetaLine text={about} at={latest?.run.finishedAt ?? null} /> : null}
      {pipeline.branches.length > 0 ? (
        <Stack gap="none">
          {pipeline.branches.map(status => (
            <BranchRuns key={status.branch} pipeline={pipeline} status={status} />
          ))}
        </Stack>
      ) : (
        <Text size="xs" muted>
          No branch to show. Choose branches for it.
        </Text>
      )}
      <LatestActions
        view={pipelinesAll}
        org={org}
        projectId={projectId}
        rowId={pipeline.id}
        latest={latest ? { kind: 'run', id: latest.run.buildId, state: latest.run.state, url: latest.run.url } : null}
        extra={order ? <MoveButtons view={pipelinesAll} id={pipeline.id} order={order} /> : null}
      />
      {editing ? <BranchEditor target={pipeline.id} custom={pipeline.custom} /> : null}
      {note ? <Callout tone="danger">{note}</Callout> : null}
    </Box>
  )
}

function failingHint(pipelines: readonly PipelineStatus[]): string | undefined {
  const failing = pipelines.filter(each => each.branches.some(status => status.last?.state === 'failed')).length
  return failing > 0 ? `${failing} failing` : undefined
}

function Toolbar({ org, filters, current, choices }: { org: string; filters: OrcaNode; current: PipelinesOverview; choices: Choices }): OrcaNode {
  const editing = read(branchEditor)?.target === 'project'
  const actions: ToolAction[] = [
    ...foldActions(org, 'pipelines'),
    { icon: 'branch', label: 'Branches for every pipeline', onPress: () => (editing ? closeBranches() : editBranches('project')) },
    { icon: 'refresh', label: 'Refresh', disabled: read(pipelinesAll.refreshing), onPress: () => refreshOverview(pipelinesAll) }
  ]
  return (
    <TabToolbar
      left={
        <>
          <ScopePickers org={org} choices={choices} prefs={runsPrefs} />
          {filters}
        </>
      }
      actions={actions}
      updatedAt={current.updatedAt}
      message={current.message}
      stale={current.stale}
    />
  )
}

/** The Pipelines tab's All filter: every pipeline's recent runs on each chosen branch, starred ones first. */
export function PipelinesAll({ org, filters }: { org: OrgStatus; filters: OrcaNode }): OrcaNode {
  const stored = read(pipelinesAll.value)
  const linked = linkedProject(org)
  const current = stored?.org === org.org && stored.projectId === linked.id ? stored : null
  const status = read(pipelinesAll.load)
  if (!current) {
    if (status.status !== 'failed') return <Skeleton lines={3} label="Loading pipelines" />
    return <LoadFailure message={status.message} onRetry={() => retryOverview(pipelinesAll)} />
  }
  const places = placesOf(linked)
  const choices = choicesOf(current.pipelines, places, scopeIn(read(runsPrefs) ?? {}, org.org), linked)
  const search = read(pipelinesAll.search)
  const scoped = inScope(current.pipelines, places, choices.scope)
  const shown = scoped.filter(pipeline => matchesSearch(pipeline, search))
  const notice = read(pipelinesAll.notice)
  const known = current.pipelines.map(pipeline => pipeline.id)
  const split = splitStarred(shown, current.starred)
  const order = split.starred.map(pipeline => pipeline.id)
  const count = (items: readonly PipelineStatus[]) => counted(items.length, 'pipeline', 'pipelines')
  return (
    <Stack gap="md">
      <Toolbar org={org.org} filters={filters} current={current} choices={choices} />
      {read(branchEditor)?.target === 'project' ? <BranchEditor target="project" custom={false} /> : null}
      {notice ? <Callout tone="danger">{notice}</Callout> : null}
      {current.pipelines.length > 0 ? (
        <Input label="Search pipelines" labelHidden type="search" placeholder="Search pipelines" value={search} onChange={text => set(pipelinesAll.search, text)} />
      ) : null}
      {current.pipelines.length === 0 ? (
        <EmptyState title="No pipelines" description="This project has no pipelines yet." />
      ) : scoped.length === 0 ? (
        <ScopedEmpty choices={choices} title="No pipelines here" description="No pipeline builds this repository." />
      ) : shown.length === 0 ? (
        <EmptyState title="Nothing matches" description="No pipeline name or folder has that text." />
      ) : (
        <Stack gap="sm">
          <StarredGroup
            org={org.org}
            tab="pipelines"
            items={split.starred}
            count={count}
            hint={failingHint}
            draw={pipeline => <PipelineRow key={pipeline.id} org={org.org} projectId={current.projectId} pipeline={pipeline} starred known={known} order={order} />}
          />
          <Folders
            org={org.org}
            tab="pipelines"
            items={split.rest}
            count={count}
            hint={failingHint}
            draw={pipeline => <PipelineRow key={pipeline.id} org={org.org} projectId={current.projectId} pipeline={pipeline} starred={false} known={known} order={null} />}
          />
        </Stack>
      )}
    </Stack>
  )
}
