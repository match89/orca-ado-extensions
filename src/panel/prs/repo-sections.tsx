import { Box, IconButton, Link, Row, Stack, Text, type OrcaNode } from 'orca'
import type { PrSnapshot, PrSummary } from '../../shared/prs'
import { counted, needYouHint } from '../copy'
import { isFoldOpen, setFoldOpen } from '../folds'
import { cutLabel } from '../label'
import { PrCard } from './pr-card'
import { attentionThenNewest, needsAttention, prKeyOf } from './rows'
import { isMergedShown, toggleMerged } from './state'

export interface RepoSection {
  key: string
  projectId: string
  repoId: string
  repoName: string
  prs: PrSummary[]
}

const byRepoName = (a: RepoSection, b: RepoSection): number =>
  a.repoName.localeCompare(b.repoName, undefined, { sensitivity: 'base' }) || (a.repoId < b.repoId ? -1 : a.repoId > b.repoId ? 1 : 0)

/** Pull requests by repository, each repository's in attention-then-newest order. */
export function repoSections(prs: readonly PrSummary[]): RepoSection[] {
  const byRepo = new Map<string, RepoSection>()
  for (const pr of prs) {
    const key = `project:${pr.projectId}/repo:${pr.repoId}`
    const section = byRepo.get(key) ?? { key, projectId: pr.projectId, repoId: pr.repoId, repoName: pr.repoName, prs: [] }
    section.prs.push(pr)
    byRepo.set(key, section)
  }
  const sections = [...byRepo.values()].sort(byRepoName)
  for (const section of sections) section.prs.sort(attentionThenNewest)
  return sections
}

interface SectionProps {
  org: string
  prefix: string
  section: RepoSection
  snapshot: Pick<PrSnapshot, 'me' | 'myTeams' | 'autoComplete'>
}

function Section({ org, prefix, section, snapshot }: SectionProps): OrcaNode {
  const foldKey = `${prefix}/${section.key}`
  const open = isFoldOpen(org, 'prs', foldKey)
  const live = section.prs.filter(pr => pr.status === 'active')
  const closed = section.prs.filter(pr => pr.status !== 'active')
  const showClosed = isMergedShown(foldKey)
  const closedWord = closed.every(pr => pr.status === 'completed') ? 'merged' : 'closed'
  const needing = live.filter(needsAttention).length
  const count = counted(section.prs.length, 'pull request', 'pull requests')
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center">
        <IconButton
          icon={open ? 'collapse' : 'expand'}
          label={cutLabel(open ? `Collapse ${section.repoName}` : `Expand ${section.repoName}`)}
          size="xs"
          variant="ghost"
          onPress={() => setFoldOpen(org, 'prs', foldKey, !open)}
        />
        <Box grow shrink>
          <Text weight="semibold" size="sm" truncate>
            {cutLabel(`${section.repoName} · ${count}`)}
          </Text>
        </Box>
        {needing > 0 ? (
          <Text size="xs" tone="danger">
            {needYouHint(needing)}
          </Text>
        ) : null}
      </Row>
      {open ? (
        <Stack gap="sm">
          {(showClosed ? section.prs : live).map(pr => (
            <PrCard key={prKeyOf(pr)} org={org} pr={pr} snapshot={snapshot} />
          ))}
          {closed.length > 0 ? (
            <Row>
              <Link onPress={() => toggleMerged(foldKey)}>{showClosed ? `Hide ${closedWord}` : `+ ${closed.length} ${closedWord} · show`}</Link>
            </Row>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  )
}

interface RepoSectionsProps {
  org: string
  prefix: string
  prs: readonly PrSummary[]
  snapshot: Pick<PrSnapshot, 'me' | 'myTeams' | 'autoComplete'>
}

export function RepoSections({ org, prefix, prs, snapshot }: RepoSectionsProps): OrcaNode {
  return (
    <Stack gap="md">
      {repoSections(prs).map(section => (
        <Section key={section.key} org={org} prefix={prefix} section={section} snapshot={snapshot} />
      ))}
    </Stack>
  )
}
