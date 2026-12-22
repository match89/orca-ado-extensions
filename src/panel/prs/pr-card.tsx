import { Box, Button, Callout, Checkbox, IconButton, Link, RelativeTime, Row, Stack, Text, type OrcaNode, type Tone } from 'orca'
import { MERGE_STRATEGY_LABELS, teamAsked, teamName, type AutoCompleteOptions, type PrSnapshot, type PrSummary, type RowResult } from '../../shared/prs'
import { prShareItem } from '../../shared/share/pr-items'
import { PR_TEMPLATE, PR_VARS } from '../../shared/share/template'
import type { Identity } from '../../shared/types'
import { Chips } from '../chips'
import { OPEN_IN_ADO } from '../copy'
import { cutLabel } from '../label'
import { openComposer } from '../share/state'
import { showReview } from './review/state'
import { commentChips, needsApprove, needsAttention, needsAutoComplete, prKeyOf, statusChips, voteChips, waitingOn } from './rows'
import { act, copyFor, isActing, openInTab, isExpanded, isSelected, outcomeOf, toggleExpanded, toggleSelected, type Outcome } from './state'

export const optionsLine = (options: AutoCompleteOptions): string =>
  `Auto-complete uses ${MERGE_STRATEGY_LABELS[options.mergeStrategy]}, ${options.deleteSourceBranch ? 'deletes' : 'keeps'} the source branch, ${options.transitionWorkItems ? 'completes linked work items' : 'leaves work items alone'}. Change this in Settings → Azure DevOps.`

export const resultTone = (result: RowResult): Tone => (!result.ok ? 'danger' : result.warn ? 'warning' : 'success')

/** An action's result; `only` keeps one pull request's line, as a card shows from a bulk action. */
export function Result({ outcome, only }: { outcome: Outcome; only?: number }): OrcaNode | null {
  if ('error' in outcome) return only === undefined || outcome.prIds.length === 1 ? <Callout tone="danger">{outcome.error}</Callout> : null
  const results = only === undefined ? outcome.results : outcome.results.filter(result => result.prId === only)
  if (results.length === 0) return null
  return (
    <Callout tone={results.every(result => resultTone(result) === 'success') ? 'success' : 'warning'}>
      <Stack gap="xs">
        {results.map(result => (
          <Text key={result.prId} size="sm" tone={resultTone(result)}>
            {`Pull Request ${result.prId}: ${result.message}`}
          </Text>
        ))}
      </Stack>
    </Callout>
  )
}

function reviewersOf(prs: readonly PrSummary[], me: string | null): Identity[] {
  const byId = new Map<string, Identity>()
  for (const reviewer of prs.flatMap(pr => pr.reviewers)) {
    if (reviewer.id.toLowerCase() !== me?.toLowerCase() && !byId.has(reviewer.id)) {
      byId.set(reviewer.id, { id: reviewer.id, displayName: reviewer.name, uniqueName: reviewer.uniqueName, kind: reviewer.isGroup ? 'group' : 'user' })
    }
  }
  return [...byId.values()]
}

export function sharePrs(org: string, me: string | null, prs: readonly PrSummary[]): void {
  openComposer({
    org,
    kind: 'pr',
    host: 'prs',
    title: prs.length === 1 ? 'Share pull request' : 'Share pull requests',
    items: prs.map(pr => {
      const item = prShareItem(pr)
      return { key: item.key, label: `Pull Request ${pr.prId} → ${pr.target}`, item, checked: pr.status === 'active' }
    }),
    suggestions: reviewersOf(prs, me),
    reviewers: true,
    email: false,
    subject: '',
    fallback: PR_TEMPLATE,
    vars: PR_VARS
  })
}

const sameId = (a: string, b: string | null): boolean => b !== null && a.toLowerCase() === b.toLowerCase()

function whoLine(pr: PrSummary, { me, myTeams = [] }: Pick<PrSnapshot, 'me' | 'myTeams'>): string {
  const team = me === null ? null : teamAsked(pr, me, myTeams)
  return [sameId(pr.createdBy.id, me) ? '' : `by ${pr.createdBy.name}`, team ? `for ${teamName(team)}` : ''].filter(part => part !== '').join(' · ')
}

/** A border that tells a blocked pull request apart before you read it. */
function borderOf(pr: PrSummary): boolean | Tone {
  if (needsAttention(pr)) return 'danger'
  if (pr.isDraft) return 'neutral'
  return true
}

interface PrCardProps {
  org: string
  pr: PrSummary
  snapshot: Pick<PrSnapshot, 'me' | 'myTeams' | 'autoComplete'>
}

export function PrCard({ org, pr, snapshot }: PrCardProps): OrcaNode {
  const key = prKeyOf(pr)
  const open = isExpanded(key)
  const busy = isActing([pr.prId])
  const outcome = outcomeOf([pr.prId])
  const who = whoLine(pr, snapshot)
  const waiting = waitingOn(pr)
  const chips = [...statusChips(pr), ...voteChips(pr), ...commentChips(pr)]
  return (
    <Box key={key} border={borderOf(pr)} radius="md" background="card" padding="sm" gap="xs">
      <Row justify="between" align="start" gap="xs">
        <Box shrink={false}>
          <Checkbox label={`!${pr.prId}`} checked={isSelected(key)} onChange={() => toggleSelected(key)} />
        </Box>
        <Box grow shrink>
          <Text weight="semibold">{cutLabel(pr.title)}</Text>
        </Box>
        <Box direction="row" gap="xs" align="center" shrink={false}>
          <Button size="xs" variant="solid" tooltip="Open the pull request, with its diff, comments and actions" onPress={() => showReview(org, pr)}>
            Open
          </Button>
          <IconButton icon="expand" label="Open in tab" tooltip="Open the pull request in its own tab" size="xs" variant="ghost" onPress={() => void openInTab(org, pr)} />
          <IconButton icon="more" label={open ? 'Hide actions' : 'More actions'} size="xs" variant={open ? 'solid' : 'ghost'} onPress={() => toggleExpanded(key)} />
        </Box>
      </Row>
      <Text size="xs" muted>
        {`${pr.source} → ${pr.target} · `}
        <RelativeTime at={pr.createdAt} muted />
      </Text>
      {who ? (
        <Text size="xs" muted>
          {cutLabel(who)}
        </Text>
      ) : null}
      {chips.length > 0 ? <Chips chips={chips} /> : null}
      {waiting ? (
        <Text size="xs" muted>
          {cutLabel(waiting)}
        </Text>
      ) : null}
      {open ? (
        <Row gap="xs" wrap>
          {needsApprove(pr, snapshot.me) ? (
            <Button size="xs" variant="outline" icon="check" disabled={busy} onPress={() => act('prs.approve', org, [pr])}>
              Approve
            </Button>
          ) : null}
          {needsAutoComplete(pr) ? (
            <Button size="xs" variant="outline" tooltip={optionsLine(snapshot.autoComplete)} disabled={busy} onPress={() => act('prs.autoComplete', org, [pr])}>
              Auto-complete
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onPress={() => sharePrs(org, snapshot.me, [pr])}>
            Share…
          </Button>
          <Button size="xs" variant="ghost" icon="link" onPress={() => copyFor(pr, pr.url, 'the link')}>
            Copy link
          </Button>
          <Button size="xs" variant="ghost" icon="branch" onPress={() => copyFor(pr, pr.source, 'the source branch')}>
            Copy branch
          </Button>
          <Link href={pr.url}>{OPEN_IN_ADO}</Link>
        </Row>
      ) : null}
      {outcome ? <Result outcome={outcome} only={pr.prId} /> : null}
    </Box>
  )
}
