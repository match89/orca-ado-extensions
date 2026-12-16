import { Box, Button, Callout, EmptyState, IconButton, Input, read, Row, set, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import type { ReleaseDefinitionStatus, ReleasesOverview, StageStatus } from '../../shared/overview'
import { STEP_GLYPH } from '../../shared/runs'
import type { OrgStatus } from '../../shared/types'
import { counted, OPEN_IN_ADO } from '../copy'
import { STAGE_TONE } from '../pipelines/run-card'
import { linkedProject } from '../state'
import { LoadFailure } from '../snapshot-parts'
import { foldActions, TabToolbar, type ToolAction } from '../toolbar'
import { Folders, matchesSearch } from './folders'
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

function DefinitionRow({ definition }: { definition: ReleaseDefinitionStatus }): OrcaNode {
  const note = noteOf(releasesAll, definition.id)
  return (
    <Box border radius="md" background="card" padding="sm" gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Text weight="semibold" size="sm" truncate>
            {definition.name}
          </Text>
        </Box>
        <Box shrink={false}>
          <IconButton
            icon="open-external"
            label={OPEN_IN_ADO}
            size="xs"
            variant="ghost"
            onPress={() => openExternal(releasesAll, definition.id, definition.url)}
          />
        </Box>
      </Row>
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

/** The Releases tab's All filter: each release definition with the latest deployment to each stage. */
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
        <Folders
          org={org.org}
          tab="releases"
          items={shown}
          count={items => counted(items.length, 'definition', 'definitions')}
          hint={failingHint}
          draw={definition => <DefinitionRow key={definition.id} definition={definition} />}
        />
      )}
    </Stack>
  )
}
