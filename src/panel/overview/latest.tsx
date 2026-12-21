import { Box, Button, IconButton, read, RelativeTime, Row, set, Text, type OrcaNode } from 'orca'
import { ACTION_LABELS } from '../../shared/action-flow'
import type { PipelinesOverview, ReleasesOverview } from '../../shared/overview'
import type { RunState } from '../../shared/pipelines'
import { isActive } from '../../shared/runs'
import { ActionsSection } from '../actions/actions-section'
import { isBusy, openExternal, openFrom, toggleWatchFrom, type Overview } from './state'

export interface Latest {
  kind: 'run' | 'release'
  id: number
  state: RunState
  url: string
}

/** The card's first line, as on Mine: the state badge and name, with the row's own buttons at the end. */
export function CardHeader({ name, badge, tools }: { name: string; badge: OrcaNode; tools: OrcaNode }): OrcaNode {
  return (
    <Row justify="between" align="center" gap="xs">
      <Box direction="row" gap="xs" align="center" grow minWidth={0}>
        {badge ? <Box shrink={false}>{badge}</Box> : null}
        <Box grow minWidth={0}>
          <Text weight="semibold" size="sm" truncate>
            {name}
          </Text>
        </Box>
      </Box>
      <Box direction="row" gap="none" align="center" shrink={false}>
        {tools}
      </Box>
    </Row>
  )
}

/** What the newest run or release is and built, with how long ago it finished or started. */
export function MetaLine({ text, at }: { text: string; at: number | null }): OrcaNode {
  return (
    <Row justify="between" align="center" gap="xs">
      <Box grow minWidth={0}>
        <Text size="xs" muted truncate>
          {text}
        </Text>
      </Box>
      {at ? (
        <Box shrink={false}>
          <Text size="xs" muted>
            <RelativeTime at={at} format="short" />
          </Text>
        </Box>
      ) : null}
    </Row>
  )
}

type Props = { org: string; projectId: string; rowId: number; latest: Latest | null; extra?: OrcaNode } & (
  | { view: Overview<PipelinesOverview> }
  | { view: Overview<ReleasesOverview> }
)

/** A row's footer: the Mine card's buttons for its newest run or release, `extra` at the end, and its actions once asked for. */
export function LatestActions(props: Props): OrcaNode {
  const { org, projectId, rowId, latest, extra } = props
  const view = props.view as Overview<PipelinesOverview | ReleasesOverview>
  if (!latest && !extra) return null
  const showsActions = latest !== null && read(view.actionsOf) === rowId
  return (
    <>
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs" align="center" wrap>
          {latest ? <Buttons view={view} rowId={rowId} latest={latest} /> : null}
        </Row>
        {extra ? (
          <Box direction="row" gap="none" align="center" shrink={false}>
            {extra}
          </Box>
        ) : null}
      </Row>
      {showsActions ? (
        <ActionsSection
          target={latest.kind === 'run' ? { kind: 'run', org, projectId, buildId: latest.id } : { kind: 'release', org, projectId, releaseId: latest.id }}
          asked
        />
      ) : null}
    </>
  )
}

function Buttons({ view, rowId, latest }: { view: Overview<PipelinesOverview | ReleasesOverview>; rowId: number; latest: Latest }): OrcaNode {
  const target = latest.kind === 'run' ? { buildId: latest.id } : { releaseId: latest.id }
  const watched = read(view.value)?.watched.includes(latest.id) ?? false
  const showsActions = read(view.actionsOf) === rowId
  const noun = latest.kind
  return (
    <>
      <Button size="xs" variant="outline" disabled={isBusy(view, `open:${latest.id}`)} onPress={() => openFrom(view, rowId, target)}>
        {`Open ${noun}`}
      </Button>
      <IconButton
        icon="bell"
        label={watched ? 'Stop watching' : 'Watch'}
        size="xs"
        variant={watched ? 'solid' : 'ghost'}
        disabled={isBusy(view, `watch:${latest.id}`) || (!watched && !isActive(latest))}
        onPress={() => toggleWatchFrom(view, rowId, target)}
      />
      <IconButton icon="open-external" label={`Open ${noun} in Azure DevOps`} size="xs" variant="ghost" onPress={() => openExternal(view, rowId, latest.url)} />
      <Button size="xs" variant={showsActions ? 'solid' : 'ghost'} onPress={() => set(view.actionsOf, showsActions ? null : rowId)}>
        {showsActions ? ACTION_LABELS.hide : ACTION_LABELS.show}
      </Button>
    </>
  )
}
