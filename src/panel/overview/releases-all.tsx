import { Badge, Box, Button, Callout, EmptyState, IconButton, Input, read, Row, set, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import { commitLine, type RecentRelease, type ReleaseDefinitionStatus, type ReleasesOverview, type StageStatus } from '../../shared/overview'
import { RUN_STATE_TEXT, RUN_STATE_TONE, STEP_GLYPH } from '../../shared/runs'
import type { OrgStatus } from '../../shared/types'
import { counted, OPEN_IN_ADO } from '../copy'
import { STAGE_TONE } from '../pipelines/run-card'
import { STATE_BADGE } from '../releases/release-card'
import { linkedProject } from '../state'
import { LoadFailure } from '../snapshot-parts'
import { foldActions, TabToolbar, type ToolAction } from '../toolbar'
import { Folders, matchesSearch } from './folders'
import { RUN_GLYPH } from './pipelines-all'
import { CardHeader, LatestActions, MetaLine } from './latest'
import { MoveButtons, splitStarred, StarButton, StarredGroup } from './starred'
import { noteOf, openExternal, openFrom, refreshOverview, releasesAll, retryOverview } from './state'

function StageChip({ definition, stage }: { definition: ReleaseDefinitionStatus; stage: StageStatus }): OrcaNode {
  const release = stage.release
  if (!release) {
    return (
      <Button size="xs" variant="ghost" disabled tooltip={`Nothing deployed to ${stage.name} yet`}>
        {`${stage.name} · never`}
      </Button>
    )
  }
  return (
    <Button
      size="xs"
      variant="outline"
      tone={STAGE_TONE[stage.state]}
      tooltip={`${stage.name} · ${release.name} · ${stage.state}`}
      onPress={() => openFrom(releasesAll, definition.id, { releaseId: release.id })}
    >
      {`${stage.name} ${STEP_GLYPH[stage.state]}`}
    </Button>
  )
}

function releaseText(release: RecentRelease): string {
  return [release.name, RUN_STATE_TEXT[release.state], release.source, release.commit ? commitLine(release.commit) : ''].filter(part => part !== '').join(' · ')
}

/** The newest releases, newest first, as ✓ and ✗. */
function Recent({ definition }: { definition: ReleaseDefinitionStatus }): OrcaNode {
  if (definition.recent.length === 0) return null
  return (
    <Row gap="xs" align="center">
      <Text size="xs" muted>
        Recent
      </Text>
      <Row gap="none" align="center">
        {definition.recent.map(release => (
          <Button
            key={release.id}
            size="xs"
            variant="ghost"
            tone={RUN_STATE_TONE[release.state]}
            tooltip={releaseText(release)}
            onPress={() => openFrom(releasesAll, definition.id, { releaseId: release.id })}
          >
            {RUN_GLYPH[release.state]}
          </Button>
        ))}
      </Row>
    </Row>
  )
}

interface RowProps {
  org: string
  projectId: string
  definition: ReleaseDefinitionStatus
  starred: boolean
  known: readonly number[]
  /** The starred definitions shown, when this row is one of them. */
  order: readonly number[] | null
}

function DefinitionRow({ org, projectId, definition, starred, known, order }: RowProps): OrcaNode {
  const note = noteOf(releasesAll, definition.id)
  const [newest] = definition.recent
  const about = newest ? [newest.name, newest.source, newest.commit ? commitLine(newest.commit) : ''].filter(part => part !== '').join(' · ') : null
  return (
    <Box border radius="md" background="card" padding="sm" gap="xs">
      <CardHeader
        name={definition.name}
        badge={newest ? <Badge tone={RUN_STATE_TONE[newest.state]}>{STATE_BADGE[newest.state]}</Badge> : null}
        tools={
          <>
            <StarButton view={releasesAll} id={definition.id} starred={starred} known={known} />
            <IconButton
              icon="open-external"
              label={OPEN_IN_ADO}
              size="xs"
              variant="ghost"
              onPress={() => openExternal(releasesAll, definition.id, definition.url)}
            />
          </>
        }
      />
      {about ? <MetaLine text={about} at={newest?.createdAt || null} /> : null}
      {definition.stages.length > 0 ? (
        <Row gap="xs" wrap>
          {definition.stages.map(stage => (
            <StageChip key={stage.id} definition={definition} stage={stage} />
          ))}
        </Row>
      ) : (
        <Text size="xs" muted>
          No stages.
        </Text>
      )}
      <Recent definition={definition} />
      <LatestActions
        view={releasesAll}
        org={org}
        projectId={projectId}
        rowId={definition.id}
        latest={newest ? { kind: 'release', id: newest.id, state: newest.state, url: newest.url } : null}
        extra={order ? <MoveButtons view={releasesAll} id={definition.id} order={order} /> : null}
      />
      {note ? <Callout tone="danger">{note}</Callout> : null}
    </Box>
  )
}

function failingHint(definitions: readonly ReleaseDefinitionStatus[]): string | undefined {
  const failing = definitions.filter(each => each.stages.some(stage => stage.state === 'failed')).length
  return failing > 0 ? `${failing} failing` : undefined
}

function Toolbar({ org, filters, current }: { org: string; filters: OrcaNode; current: ReleasesOverview }): OrcaNode {
  const actions: ToolAction[] = [
    ...foldActions(org, 'releases'),
    { icon: 'refresh', label: 'Refresh', disabled: read(releasesAll.refreshing), onPress: () => refreshOverview(releasesAll) }
  ]
  return <TabToolbar left={filters} actions={actions} updatedAt={current.updatedAt} message={current.message} stale={current.stale} />
}

/** The Releases tab's All filter: each release definition with the latest deployment to each stage and its recent releases, starred ones first. */
export function ReleasesAll({ org, filters }: { org: OrgStatus; filters: OrcaNode }): OrcaNode {
  const stored = read(releasesAll.value)
  const linked = linkedProject(org)
  const current = stored?.org === org.org && stored.projectId === linked.id ? stored : null
  const status = read(releasesAll.load)
  if (!current) {
    if (status.status !== 'failed') return <Skeleton lines={3} label="Loading release definitions" />
    return <LoadFailure message={status.message} onRetry={() => retryOverview(releasesAll)} />
  }
  const search = read(releasesAll.search)
  const shown = current.definitions.filter(definition => matchesSearch(definition, search))
  const notice = read(releasesAll.notice)
  const known = current.definitions.map(definition => definition.id)
  const split = splitStarred(shown, current.starred)
  const order = split.starred.map(definition => definition.id)
  const count = (items: readonly ReleaseDefinitionStatus[]) => counted(items.length, 'definition', 'definitions')
  return (
    <Stack gap="md">
      <Toolbar org={org.org} filters={filters} current={current} />
      {notice ? <Callout tone="danger">{notice}</Callout> : null}
      {current.definitions.length > 0 ? (
        <Input
          label="Search release definitions"
          labelHidden
          type="search"
          placeholder="Search releases"
          value={search}
          onChange={text => set(releasesAll.search, text)}
        />
      ) : null}
      {current.definitions.length === 0 ? (
        <EmptyState title="No release definitions" description="This project has no classic release pipelines." />
      ) : shown.length === 0 ? (
        <EmptyState title="Nothing matches" description="No release definition name or folder has that text." />
      ) : (
        <Stack gap="sm">
          <StarredGroup
            org={org.org}
            tab="releases"
            items={split.starred}
            count={count}
            hint={failingHint}
            draw={definition => <DefinitionRow key={definition.id} org={org.org} projectId={current.projectId} definition={definition} starred known={known} order={order} />}
          />
          <Folders
            org={org.org}
            tab="releases"
            items={split.rest}
            count={count}
            hint={failingHint}
            draw={definition => <DefinitionRow key={definition.id} org={org.org} projectId={current.projectId} definition={definition} starred={false} known={known} order={null} />}
          />
        </Stack>
      )}
    </Stack>
  )
}
