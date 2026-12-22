import { Callout, Input, read, set, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import { linkedProject } from '../state'
import type { PrSnapshot, PrSummary } from '../../shared/prs'
import { votePhrase } from '../../shared/reviews'
import type { OrgStatus } from '../../shared/types'
import { counted } from '../copy'
import { Group, ScopedEmpty } from '../group'
import { choicesOf, inScope, type Choices, type Place } from '../grouping'
import { cutLabel } from '../label'
import { choosePrsView, prsPrefs, prsViewIn, scopeIn, starredReposIn, type PrsView } from '../prefs'
import { Channels, openChannels } from '../share/channels'
import { Composer } from '../share/composer'
import { shareView } from '../share/state'
import { LoadFailure } from '../snapshot-parts'
import { foldActions, ScopePickers, Segmented, TabToolbar, type ToolAction } from '../toolbar'
import { PrCard } from './pr-card'
import { BulkBar } from './bulk-bar'
import { RepoSections } from './repo-sections'
import { ReviewView } from './review/review-view'
import { openReview } from './review/state'
import { attentionThenNewest, matchesSearch, myVoteOn, prKeyOf, prPlace, prsOfSets } from './rows'
import { load, notice, prSearch, refresh, refreshing, retryLoad, selectedIn, snapshot } from './state'

const MAX_MINE = 100
const MAX_TO_REVIEW = 50
const MAX_REVIEWED = 50

const prPlaces = (pr: PrSummary): Place[] => [prPlace(pr)]

interface View {
  org: string
  current: PrSnapshot
  choices: Choices
  /** The search typed above the list, trimmed; '' when none. */
  search: string
}

function Capped({ shown, total }: { shown: number; total: number }): OrcaNode {
  if (shown >= total) return null
  return (
    <Text size="sm" muted>
      {`Showing ${shown} of ${total} pull requests.`}
    </Text>
  )
}

function NoMatch({ search }: { search: string }): OrcaNode {
  return (
    <Text size="sm" muted>
      {cutLabel(`No pull requests match “${search}”.`)}
    </Text>
  )
}

function Mine(view: View): OrcaNode {
  const { org, current, choices, search } = view
  const prs = inScope(prsOfSets(current.sets), prPlaces, choices.scope)
  if (prs.length === 0) {
    return (
      <Stack gap="sm">
        <Selected view={view} />
        {search ? <NoMatch search={search} /> : <ScopedEmpty choices={choices} title="No open pull requests of yours" description="Pull requests you create, and open ones you pushed commits to, show up here." />}
      </Stack>
    )
  }
  const shown = [...prs].sort(attentionThenNewest).slice(0, MAX_MINE)
  return (
    <Stack gap="sm">
      <Selected view={view} />
      <RepoSections org={org} prefix="mine" prs={shown} snapshot={current} />
      <Capped shown={shown.length} total={prs.length} />
    </Stack>
  )
}

function ToReview(view: View): OrcaNode {
  const { org, current, choices, search } = view
  const waiting = inScope(current.toReview, prPlaces, choices.scope)
  const prefs = read(prsPrefs) ?? {}
  const starRank = (pr: PrSummary): number => {
    const at = starredReposIn(prefs, org, pr.projectId).indexOf(pr.repoId)
    return at < 0 ? Number.MAX_SAFE_INTEGER : at
  }
  const reviewed = [...inScope(current.reviewed, prPlaces, choices.scope)].sort((a, b) => starRank(a) - starRank(b)).slice(0, MAX_REVIEWED)
  if (waiting.length === 0 && reviewed.length === 0) {
    return (
      <Stack gap="sm">
        <Selected view={view} />
        {search ? <NoMatch search={search} /> : <ScopedEmpty choices={choices} title="Nothing to review" description="Pull requests that name you or one of your teams as a reviewer show up here until you vote." />}
      </Stack>
    )
  }
  const shown = [...waiting].sort(attentionThenNewest).slice(0, MAX_TO_REVIEW)
  return (
    <Stack gap="sm">
      <Selected view={view} />
      <RepoSections org={org} prefix="review" prs={shown} snapshot={current} />
      <Capped shown={shown.length} total={waiting.length} />
      {reviewed.length > 0 ? (
        <Group org={org} tab="prs" foldKey="review/reviewed" title="Reviewed by you" count={counted(reviewed.length, 'pull request', 'pull requests')}>
          <Stack gap="sm">
            {reviewed.map(pr => (
              <Stack key={prKeyOf(pr)} gap="xs">
                <Text size="xs" muted>
                  {cutLabel(`${pr.repoName} · you: ${votePhrase(myVoteOn(pr, current.me))}`)}
                </Text>
                <PrCard org={org} pr={pr} snapshot={current} />
              </Stack>
            ))}
          </Stack>
        </Group>
      ) : null}
    </Stack>
  )
}

/** The bulk bar for every ticked pull request in scope, on Mine and To review alike. */
function Selected({ view: { org, current, choices } }: { view: View }): OrcaNode | null {
  const inView = inScope([...prsOfSets(current.sets), ...current.toReview, ...current.reviewed], prPlaces, choices.scope)
  const unique = [...new Map(inView.map(pr => [prKeyOf(pr), pr])).values()]
  return <BulkBar org={org} prs={selectedIn(unique)} snapshot={current} />
}

function reviewLabel({ current, choices }: View): string {
  const count = inScope(current.toReview, prPlaces, choices.scope).length
  return count === 0 ? 'To review' : `To review · ${count}`
}

function Toolbar({ view, shown }: { view: View; shown: PrsView }): OrcaNode {
  const { org, current, choices } = view
  const actions: ToolAction[] = [
    ...foldActions(org, 'prs'),
    { icon: 'refresh', label: 'Refresh', disabled: read(refreshing), onPress: () => refresh(org) },
    { icon: 'settings', label: 'Teams channels', onPress: () => openChannels('prs') }
  ]
  return (
    <TabToolbar
      left={
        <>
          <ScopePickers org={org} choices={choices} prefs={prsPrefs} />
          <Segmented<PrsView>
            label="Pull requests view"
            value={shown}
            options={[
              { value: 'mine', label: 'Mine' },
              { value: 'review', label: reviewLabel(view) }
            ]}
            onChange={next => choosePrsView(org, next)}
          />
        </>
      }
      actions={actions}
      updatedAt={current.updatedAt}
      message={current.message}
      stale={current.stale}
    />
  )
}

const everyPr = (current: PrSnapshot): PrSummary[] => [...current.sets.flatMap(set => set.prs), ...current.toReview, ...current.reviewed]

/** The snapshot with only the pull requests that match the search. */
export function searched(current: PrSnapshot, search: string): PrSnapshot {
  if (search === '') return current
  const keep = (prs: PrSummary[]) => prs.filter(pr => matchesSearch(pr, search))
  return { ...current, sets: current.sets.map(set => ({ ...set, prs: keep(set.prs) })), toReview: keep(current.toReview), reviewed: keep(current.reviewed) }
}

function Search(): OrcaNode {
  return (
    <Input
      type="search"
      label="Search pull requests"
      labelHidden
      placeholder="Search by title, !id, repository, branch or author"
      value={read(prSearch)}
      onChange={text => set(prSearch, text)}
    />
  )
}

export function PrsTab({ org }: { org: OrgStatus }): OrcaNode {
  const shown = shareView('prs')
  if (shown === 'composer') return <Composer />
  if (shown === 'channels') return <Channels />
  const opened = read(openReview)
  if (opened && opened.org === org.org) return <ReviewView org={org} />
  const stored = read(snapshot)
  const current = stored?.org === org.org ? stored : null
  const status = read(load)
  if (!current) {
    if (status.status !== 'failed') return <Skeleton lines={3} label="Loading pull requests" />
    return <LoadFailure message={status.message} onRetry={retryLoad} />
  }
  const prefs = read(prsPrefs) ?? {}
  const prsView = prsViewIn(prefs, org.org)
  const search = read(prSearch).trim()
  const choices = choicesOf(everyPr(current), prPlaces, scopeIn(prefs, org.org), linkedProject(org))
  const view: View = { org: org.org, current: searched(current, search), choices, search }
  const failure = read(notice)
  return (
    <Stack gap="md">
      <Toolbar view={view} shown={prsView} />
      <Search />
      {failure ? <Callout tone="danger">{failure}</Callout> : null}
      {prsView === 'mine' ? <Mine {...view} /> : <ToReview {...view} />}
    </Stack>
  )
}
