import { Callout, EmptyState, read, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import { releaseCounts, releasesFor, type ReleaseFilter, type ReleasesSnapshot } from '../../shared/releases'
import type { OrgStatus } from '../../shared/types'
import { LoadFailure } from '../snapshot-parts'
import { Segmented, TabToolbar, type ToolAction } from '../toolbar'
import { ReleasesAll } from '../overview/releases-all'
import { ReleaseCard } from './release-card'
import { load, notice, refresh, refreshing, releaseFilter, retryLoad, selectFilter, snapshot, type ReleasesView } from './state'

const FILTERS: { id: ReleasesView; label: string }[] = [
  { id: 'mine', label: 'Mine' },
  { id: 'running', label: 'Running' },
  { id: 'failed', label: 'Failed' },
  { id: 'all', label: 'All' }
]

const EMPTY: Record<ReleaseFilter, { title: string; description: string }> = {
  mine: { title: 'No releases of yours', description: 'Releases you created among the latest in this project show up here.' },
  running: { title: 'Nothing is deploying', description: 'Releases with a stage deploying or waiting show up here.' },
  failed: { title: 'No failed releases', description: 'Releases with a failed stage in the last 7 days show up here.' }
}

export const filterOf = (stored: string): ReleasesView => FILTERS.find(item => item.id === stored)?.id ?? 'mine'

function Filters({ filter, current, now }: { filter: ReleasesView; current: ReleasesSnapshot | null; now: number }): OrcaNode {
  const counts = current ? releaseCounts(current.releases, now) : null
  const countOf = (id: ReleasesView): number => (counts && (id === 'running' || id === 'failed') ? counts[id] : 0)
  return (
    <Segmented<ReleasesView>
      label="Releases filter"
      value={filter}
      options={FILTERS.map(({ id, label }) => ({ value: id, label: countOf(id) > 0 ? `${label} · ${countOf(id)}` : label }))}
      onChange={selectFilter}
    />
  )
}

function Toolbar({ org, filter, current, now }: { org: string; filter: ReleaseFilter; current: ReleasesSnapshot; now: number }): OrcaNode {
  const actions: ToolAction[] = [{ icon: 'refresh', label: 'Refresh', disabled: read(refreshing), onPress: () => refresh(org) }]
  return (
    <TabToolbar
      left={<Filters filter={filter} current={current} now={now} />}
      actions={actions}
      updatedAt={current.updatedAt}
      message={current.message}
      stale={current.stale}
    />
  )
}

export function ReleasesTab({ org }: { org: OrgStatus }): OrcaNode {
  const stored = read(snapshot)
  const current = stored?.org === org.org ? stored : null
  const chosen = filterOf(read(releaseFilter))
  if (chosen === 'all') return <ReleasesAll org={org} filters={<Filters filter="all" current={current} now={Date.now()} />} />
  const status = read(load)
  if (!current) {
    if (status.status !== 'failed') return <Skeleton lines={3} label="Loading releases" />
    return <LoadFailure message={status.message} onRetry={retryLoad} />
  }
  const failure = read(notice)
  const filter = chosen
  const now = Date.now()
  const releases = releasesFor(filter, current.releases, now)
  return (
    <Stack gap="md">
      <Toolbar org={org.org} filter={filter} current={current} now={now} />
      {failure ? <Callout tone="danger">{failure}</Callout> : null}
      {releases.length === 0 ? (
        <EmptyState title={EMPTY[filter].title} description={EMPTY[filter].description} />
      ) : (
        <Stack gap="sm">
          {releases.map(release => (
            <ReleaseCard key={release.releaseId} org={org.org} filter={filter} release={release} />
          ))}
          <Text size="sm" muted>
            {`The latest ${current.releases.length} releases in this project.`}
          </Text>
        </Stack>
      )}
    </Stack>
  )
}
