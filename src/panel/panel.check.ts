import { defineCheck } from 'orca/testing'
import type { LinkState } from '../shared/links'
import type { OrgStatus } from '../shared/types'
import { approvalOf, MINUTE, NOW as RUN_NOW, runOf, runsSnapshotOf, stageOf, waitingRun } from './pipelines/fixtures'
import { prOf as summaryOf, reviewerOf, setOf, snapshotOf } from './prs/fixtures'
import { OPEN_REVIEW, reviewOf } from './prs/review/fixtures'
import { CARDS_CONTENT, draftOf, LEVELS, OPEN_PAGE, pageOf, PROJECT_WIKI } from './wiki/fixtures'

function org(name: string, over: Partial<OrgStatus> = {}): OrgStatus {
  return {
    org: name,
    url: `https://dev.azure.com/${name}`,
    method: 'azure-cli',
    state: 'connected',
    account: { adoId: `u-${name}`, uniqueName: `ada@${name}.com`, displayName: 'Ada Lovelace', tenantId: null, objectId: null },
    tokenStore: { kind: 'az-profile', path: `/Users/ada/.orca-azure-devops/az/${name}` },
    boards: null,
    codeProjects: 'all',
    ...over
  }
}

const BOARDS = { projectId: 'proj-web', projectName: 'Fabrikam Web', teamId: 'team-web', teamName: 'Web Team' }
const ORCA_PROJECT = { id: 'orca-web', name: 'web', path: '/repos/web' }
const LINKED: LinkState = { status: 'linked', project: ORCA_PROJECT, link: { org: 'contoso', ...BOARDS } }
const UNLINKED: LinkState = { status: 'unlinked', project: ORCA_PROJECT, suggestion: null }

const NOW = 1_700_000_000_000
const WEB_API = { repoId: 'repo-api', repoName: 'fabrikam-api' }
const TOOLS_APP = { projectId: 'proj-tools', projectName: 'Contoso Tools', repoId: 'repo-tools-app', repoName: 'web-app' }
const GRACE = { id: 'u-grace', name: 'Grace Hopper' }

const prsSnapshot = snapshotOf({
  sets: [
    setOf(
      [
        summaryOf(70, { target: 'develop', checks: { build: 'running', policies: 'pending' } }),
        summaryOf(71, { ...TOOLS_APP, target: 'develop', reviewers: [reviewerOf('Grace Hopper', 0, { isRequired: true })] })
      ],
      { title: 'Rename the tenant setting in every project', sources: ['feature/tenant-setting'] }
    ),
    setOf(
      [
        summaryOf(55, {
          target: 'develop',
          autoComplete: true,
          checks: { build: 'succeeded', policies: 'approved' },
          reviewers: [reviewerOf('Grace Hopper', 10), reviewerOf('Edsger Dijkstra', 0, { isRequired: true })]
        }),
        summaryOf(56, { target: 'qa', mergeStatus: 'conflicts', checks: { build: 'failed', policies: 'rejected' } }),
        summaryOf(57, { target: 'main', status: 'completed', closedAt: NOW - 3_600_000 }),
        summaryOf(58, { ...WEB_API, source: 'feature/login-api', target: 'develop', checks: { build: 'running', policies: 'pending' } })
      ],
      { title: 'Fix the sign-in redirect that sends people to the wrong page', sources: ['feature/login', 'feature/login-api'] }
    ),
    setOf([summaryOf(60, { ...WEB_API, title: 'Add CSV export', isDraft: true, checks: { build: 'running', policies: 'pending' } })]),
    setOf([summaryOf(61, { title: 'Tidy the footer links', status: 'completed', closedAt: NOW - 600_000 }), summaryOf(62, { title: 'Tidy the footer links' })]),
    setOf([summaryOf(65, { ...TOOLS_APP, title: 'Pin the build image', autoComplete: true, checks: { build: 'succeeded', policies: 'approved' } })])
  ],
  toReview: [
    summaryOf(80, { ...WEB_API, title: 'Cache the lookups', createdBy: GRACE }),
    summaryOf(82, { ...TOOLS_APP, title: 'Speed up the nightly export', createdBy: GRACE }),
    summaryOf(83, { title: 'Tighten the cookie settings', createdBy: GRACE })
  ],
  toReviewCount: 3,
  reviewed: [
    summaryOf(81, {
      ...WEB_API,
      title: 'Add the health endpoint',
      createdBy: GRACE,
      reviewers: [reviewerOf('Ada Lovelace', 5, { id: 'u-contoso' })]
    })
  ],
  updatedAt: NOW
})

const runsSnapshot = runsSnapshotOf({
  runs: [
    waitingRun(3, [approvalOf('approval-3', 3, { canApprove: true, instructions: 'Check the smoke tests before approving.' })], {
      repository: { id: 'repo-web-app', name: 'web-app' }
    }),
    runOf(2, {
      repository: { id: 'repo-api', name: 'fabrikam-api' },
      state: 'running',
      startedAt: RUN_NOW - 4 * MINUTE,
      finishedAt: null,
      watched: true,
      stages: [stageOf('Build', 'succeeded'), stageOf('Image', 'running'), stageOf('Deploy production', 'pending')]
    }),
    runOf(1, {
      projectId: 'proj-tools',
      projectName: 'Contoso Tools',
      repository: { id: 'repo-tools-app', name: 'web-app' },
      state: 'failed',
      prId: 77,
      finishedAt: RUN_NOW - 12 * MINUTE,
      stages: [stageOf('Build', 'succeeded'), stageOf('Image', 'failed'), stageOf('Deploy production', 'skipped')]
    })
  ]
})

export default defineCheck({
  empty: { requests: { 'orgs.list': [], 'links.state': UNLINKED } },
  unlinked: {
    requests: {
      'orgs.list': [org('contoso')],
      'links.state': { ...UNLINKED, suggestion: { org: 'contoso', projectName: 'Fabrikam Web', repo: 'web-app' } },
      'ado.projects': [
        { id: 'proj-web', name: 'Fabrikam Web' },
        { id: 'proj-tools', name: 'Contoso Tools' }
      ]
    }
  },
  'signing-in': { requests: { 'orgs.list': [org('contoso', { state: 'signing-in', account: null })], 'links.state': LINKED } },
  'signing-in-microsoft': {
    requests: {
      'links.state': LINKED,
      'orgs.list': [
        org('contoso', {
          method: 'entra',
          state: 'signing-in',
          account: null,
          tokenStore: { kind: 'orca-secrets' },
          signInUrl:
            'https://login.microsoftonline.com/0f0e0d0c-0b0a-4908-8706-050403020100/oauth2/v2.0/authorize?client_id=6a1d3b5c-7e9f-4b2d-8c4a-1f3e5d7b9a20'
        })
      ]
    }
  },
  connected: { requests: { 'orgs.list': [org('contoso'), org('fabrikam')], 'links.state': LINKED } },
  prs: {
    persisted: { workspace: { tab: 'prs' } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'prs.snapshot': prsSnapshot
    }
  },
  prsToReview: {
    persisted: { plugin: { prsPrefs: { contoso: { project: 'proj-web', repo: null, view: 'review' } } }, workspace: { tab: 'prs' } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'prs.snapshot': prsSnapshot
    }
  },
  review: {
    persisted: { workspace: { tab: 'prs', openReview: OPEN_REVIEW } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'prs.snapshot': prsSnapshot,
      'reviews.open': reviewOf()
    }
  },
  pipelines: {
    persisted: { workspace: { tab: 'pipelines' } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'runs.snapshot': runsSnapshot
    }
  },
  wiki: {
    persisted: { workspace: { tab: 'wiki', wikiPage: OPEN_PAGE } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'wiki.list': [PROJECT_WIKI],
      'wiki.pages': input => LEVELS[input.path] ?? { pages: [], total: 0 },
      'wiki.page': pageOf('/Runbooks/Deploy', { content: CARDS_CONTENT }),
      'wiki.drafts': [draftOf('/Runbooks/Deploy', { changed: true })]
    }
  },
  wikiTree: {
    persisted: { plugin: { wikiExpanded: { 'contoso|wiki-project': ['/Runbooks'] } }, workspace: { tab: 'wiki' } },
    requests: {
      'links.state': LINKED,
      'orgs.list': [org('contoso')],
      'ui.visibility': { ok: true },
      'wiki.list': [PROJECT_WIKI],
      'wiki.pages': input => LEVELS[input.path] ?? { pages: [], total: 0 },
      'wiki.drafts': [draftOf('/Runbooks/Deploy', { changed: true }), draftOf('/Home', { publishedAt: 1_700_000_000_000 })]
    }
  },
  mismatch: {
    requests: {
      'links.state': LINKED,
      'orgs.list': [
        org('contoso', {
          state: 'mismatch',
          message: 'Signed in as grace@contoso.com, but this org is pinned to ada@contoso.com.'
        })
      ]
    }
  }
})
