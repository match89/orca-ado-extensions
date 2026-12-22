import { Box, Button, Callout, Row, Stack, Text, type OrcaNode } from 'orca'
import type { PrSnapshot, PrSummary } from '../../shared/prs'
import { counted } from '../copy'
import { optionsLine, resultTone, sharePrs } from './pr-card'
import { needsApprove, needsAutoComplete } from './rows'
import { actOnSelected, bulkOutcome, clearSelection, isActing, type Outcome } from './state'

type Snapshot = Pick<PrSnapshot, 'me' | 'autoComplete'>

/** An action the bar offers on the ticked pull requests it applies to. */
interface BulkAction {
  label: string
  tooltip?: (snapshot: Snapshot) => string
  applies: (pr: PrSummary, snapshot: Snapshot) => boolean
  run: (org: string, prs: PrSummary[], snapshot: Snapshot) => void
}

export const BULK_ACTIONS: readonly BulkAction[] = [
  {
    label: 'Share…',
    applies: () => true,
    run: (org, prs, snapshot) => sharePrs(org, snapshot.me, prs)
  },
  {
    label: 'Approve',
    applies: (pr, snapshot) => needsApprove(pr, snapshot.me),
    run: (org, prs) => void actOnSelected('prs.approve', org, prs)
  },
  {
    label: 'Auto-complete',
    tooltip: snapshot => optionsLine(snapshot.autoComplete),
    applies: pr => needsAutoComplete(pr),
    run: (org, prs) => void actOnSelected('prs.autoComplete', org, prs)
  }
]

/** Lines of a bulk result the bar spells out; each card still shows its own. */
const MAX_RESULT_LINES = 5

/** A bulk result as a count, with only the pull requests that went wrong spelled out. */
function BulkResult({ outcome }: { outcome: Outcome }): OrcaNode {
  if ('error' in outcome) return <Callout tone="danger">{outcome.error}</Callout>
  const done = outcome.results.filter(result => resultTone(result) === 'success').length
  const other = outcome.results.filter(result => resultTone(result) !== 'success')
  const listed = other.slice(0, MAX_RESULT_LINES)
  return (
    <Callout tone={other.length === 0 ? 'success' : 'warning'}>
      <Stack gap="xs">
        <Text size="sm">{other.length === 0 ? `Done for ${counted(done, 'pull request', 'pull requests')}.` : `Done for ${done} of ${outcome.results.length}.`}</Text>
        {listed.map(result => (
          <Text key={result.prId} size="sm" tone={resultTone(result)}>
            {`Pull Request ${result.prId}: ${result.message}`}
          </Text>
        ))}
        {other.length > listed.length ? <Text size="sm" muted>{`${other.length - listed.length} more; each card shows its own.`}</Text> : null}
      </Stack>
    </Callout>
  )
}

interface BulkBarProps {
  org: string
  /** The ticked pull requests in scope, wherever they are drawn. */
  prs: readonly PrSummary[]
  snapshot: Snapshot
}

export function BulkBar({ org, prs, snapshot }: BulkBarProps): OrcaNode | null {
  const outcome = bulkOutcome()
  if (prs.length === 0 && !outcome) return null
  const busy = isActing(prs.map(pr => pr.prId))
  return (
    <Box border radius="md" background="card" padding="sm" gap="xs">
      {prs.length > 0 ? (
        <Row gap="xs" align="center" wrap>
          <Box grow shrink>
            <Text size="sm" weight="semibold">{`${counted(prs.length, 'pull request', 'pull requests')} selected`}</Text>
          </Box>
          {BULK_ACTIONS.map(action => {
            const applicable = prs.filter(pr => action.applies(pr, snapshot))
            if (applicable.length === 0) return null
            const label = applicable.length === prs.length ? action.label : `${action.label} ${applicable.length}`
            return (
              <Button key={action.label} size="xs" variant="outline" tooltip={action.tooltip?.(snapshot)} disabled={busy} onPress={() => action.run(org, applicable, snapshot)}>
                {label}
              </Button>
            )
          })}
          <Button size="xs" variant="ghost" onPress={clearSelection}>
            Clear
          </Button>
        </Row>
      ) : null}
      {outcome ? <BulkResult outcome={outcome} /> : null}
    </Box>
  )
}
