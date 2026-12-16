import { Badge, Box, Button, Callout, IconButton, read, RelativeTime, Row, Text, type OrcaNode } from 'orca'
import type { RunState } from '../../shared/pipelines'
import type { ReleaseFilter, ReleaseSummary } from '../../shared/releases'
import { RUN_STATE_TONE } from '../../shared/runs'
import { StageChips } from '../pipelines/run-card'
import { isBusy, noteOf, openInAzureDevOps, openRelease, toggleWatch } from './state'

const STATE_BADGE: Record<RunState, string> = {
  queued: 'not started',
  running: 'deploying',
  waiting: 'waiting',
  cancelling: 'cancelling',
  succeeded: '✓ succeeded',
  warning: '! partial',
  failed: '✕ failed',
  canceled: 'abandoned'
}

function describe(release: ReleaseSummary, filter: ReleaseFilter): string {
  return [release.name, release.source, filter === 'mine' ? '' : release.createdBy.name].filter(part => part !== '').join(' · ')
}

export function ReleaseCard({ org, filter, release }: { org: string; filter: ReleaseFilter; release: ReleaseSummary }): OrcaNode {
  const note = noteOf(release.releaseId)
  return (
    <Box border radius="md" background="card" padding="sm" gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Box direction="row" gap="xs" align="center" grow minWidth={0}>
          <Box shrink={false}>
            <Badge tone={RUN_STATE_TONE[release.state]}>{STATE_BADGE[release.state]}</Badge>
          </Box>
          <Box grow minWidth={0}>
            <Text weight="semibold" size="sm" truncate>
              {release.definition.name}
            </Text>
          </Box>
        </Box>
        <Box shrink={false}>
          <Text size="xs" muted>
            <RelativeTime at={release.changedAt || release.createdAt} format="short" />
          </Text>
        </Box>
      </Row>
      <Text size="xs" muted>
        {describe(release, filter)}
      </Text>
      <StageChips stages={release.stages} />
      <Row gap="xs" align="center" wrap>
        <Button size="xs" variant="outline" disabled={isBusy(`open:${release.releaseId}`)} onPress={() => openRelease(org, release)}>
          Open release
        </Button>
        <IconButton
          icon="bell"
          label={release.watched ? 'Stop watching' : 'Watch'}
          size="xs"
          variant={release.watched ? 'solid' : 'ghost'}
          disabled={isBusy(`watch:${release.releaseId}`) || (!release.watched && !release.active)}
          onPress={() => toggleWatch(org, release)}
        />
        <IconButton icon="open-external" label="Open in Azure DevOps" size="xs" variant="ghost" onPress={() => openInAzureDevOps(org, release)} />
      </Row>
      {note ? <Callout tone="danger">{note}</Callout> : null}
    </Box>
  )
}
