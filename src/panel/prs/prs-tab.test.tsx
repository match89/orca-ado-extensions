import { afterEach, assert, hostError, test, type MockRequests, type TestElement, type TestPanel, type TestQuery, type TreeSnapshot } from 'orca/testing'
import type { PrSnapshot, PrSummary, RowResult } from '../../shared/prs'
import type { OrgStatus } from '../../shared/types'
import { CHOOSE_ALL } from '../copy'
import { closeCleanly, countNodes, mountPanel, org, reloadPanel, requestsTo, type TestHost, switchOrg, openCardTitled } from '../test-support'
import { largeSets, NOW, OPTIONS, prOf, reviewerOf, setOf, snapshotOf } from './fixtures'
import { REVIEW_KEY, reviewOf } from './review/fixtures'

let panel: TestPanel

afterEach(() => closeCleanly(panel))

interface OpenOptions {
  orgs?: OrgStatus[]
  visible?: boolean
  tab?: string
  prefs?: Record<string, unknown>
}

async function open(snapshot: MockRequests['prs.snapshot'], more: MockRequests = {}, options: OpenOptions = {}) {
  const mounted = await mountPanel(
    options.orgs ?? [org('contoso')],
    { 'prs.snapshot': snapshot, 'actions.list': { actions: [], problems: [] }, 'actions.handbacks': [], ...more },
    { visible: options.visible, persisted: { plugin: options.prefs ? { prsPrefs: options.prefs } : {}, workspace: { tab: options.tab ?? 'prs' } } }
  )
  panel = mounted.panel
  return mounted.host
}

const inputsTo = (host: TestHost, name: string) => requestsTo(host, name).map(call => call.input)

const inside = (parent: TestElement, query: TestQuery) => panel.findAll(query).filter(item => item.path.startsWith(`${parent.path}/`))

const textOf = (node: TreeSnapshot | string): string => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))

const TICK = /^!(\d+)$/

const isTick = (node: TreeSnapshot | string): boolean => typeof node !== 'string' && node.type === 'Checkbox' && TICK.test(String(node.props?.label))

/** A pull request's card: a card box whose title row starts with its `!id` tick. */
const isCard = (node: TreeSnapshot): boolean => {
  const row = node.children?.[0]
  const first = typeof row !== 'string' && row?.type === 'Row' ? row.children?.[0] : undefined
  return node.type === 'Box' && node.props?.background === 'card' && typeof first === 'object' && first?.type === 'Box' && isTick(first.children?.[0] ?? '')
}

function walk(visit: (node: TreeSnapshot) => boolean): void {
  const step = (node: TreeSnapshot | string | null): void => {
    if (node === null || typeof node === 'string') return
    if (visit(node)) node.children?.forEach(step)
  }
  step(panel.tree())
}

const parentOf = (path: string) => path.replace(/\/[^/]+$/, '')

/**
 * Each card is the box around an `!id` tick, in drawn order. Finders only give innermost boxes,
 * so the card's path comes from its tick (card › title row › box › tick) and its props from the tree.
 */
function cards(): TestElement[] {
  const boxes: TreeSnapshot[] = []
  walk(node => {
    if (isCard(node)) boxes.push(node)
    return true
  })
  const ticks = panel.findAll({ type: 'Checkbox', label: TICK })
  assert.equal(boxes.length, ticks.length, 'one card box per tick')
  return ticks.map((tick, index) => ({
    type: 'Box',
    key: undefined,
    role: 'group',
    label: undefined,
    text: '',
    props: boxes[index]?.props ?? {},
    disabled: false,
    path: parentOf(parentOf(parentOf(tick.path)))
  }))
}

const tickOf = (card: TestElement) => inside(card, { type: 'Checkbox', label: TICK })[0]

const idOf = (card: TestElement) => Number(TICK.exec(tickOf(card)?.label ?? '')?.[1])

const titleOf = (card: TestElement) => inside(card, { type: 'Text' }).find(line => line.props.weight === 'semibold')?.text

const titles = () => cards().map(titleOf)

const ids = () => cards().map(idOf)

function cardOf(prId: number): TestElement {
  const card = cards().find(item => idOf(item) === prId)
  assert.ok(card, `!${prId} is drawn`)
  return card
}

/** The `source → target · when` line: the text around the card's RelativeTime. */
function metaOf(prId: number): TestElement {
  const card = cardOf(prId)
  const time = inside(card, { type: 'RelativeTime' })[0]
  const meta = time && inside(card, { type: 'Text' }).find(line => line.path === parentOf(time.path))
  assert.ok(meta, `!${prId} has its meta line`)
  return meta
}

const mutedLinesOf = (prId: number) => {
  const meta = metaOf(prId)
  return inside(cardOf(prId), { type: 'Text' })
    .filter(line => line.props.muted === true && line.path !== meta.path)
    .map(line => line.text)
}

const tick = (prId: number) => panel.toggle({ type: 'Checkbox', label: `!${prId}` })

const isTicked = (prId: number) => panel.find({ type: 'Checkbox', label: `!${prId}` })?.props.checked

const SELECTED = /^\d+ pull requests? selected$/

/** The bulk bar: the box around its `N selected` line (bar › row › box › text). */
function barPath(): string | null {
  const count = panel.find({ type: 'Text', text: SELECTED })
  return count ? parentOf(parentOf(parentOf(count.path))) : null
}

const inBar = (query: TestQuery) => {
  const path = barPath()
  return path === null ? [] : panel.findAll(query).filter(item => item.path.startsWith(`${path}/`))
}

const barText = () => panel.find({ type: 'Text', text: SELECTED })?.text ?? null

const barButtons = () => inBar({ type: 'Button' }).map(button => button.text)

const barResults = () => inBar({ type: 'Text', text: /^Pull Request \d+: / }).map(line => [line.text, line.props.tone])

const badgesOf = (prId: number) => inside(cardOf(prId), { type: 'Badge' }).map(badge => [badge.text, badge.props.tone])

const actionsOf = (prId: number) => inside(cardOf(prId), { type: 'Button' }).filter(button => button.text !== 'Open').map(button => button.text)

const isMore = (button: { label?: string }) => button.label === 'More actions' || button.label === 'Hide actions'
const moreOf = (prId: number) => inside(cardOf(prId), { type: 'IconButton' }).filter(isMore)[0]

async function showActions(...prIds: number[]): Promise<void> {
  for (const prId of prIds) await panel.press(moreOf(prId))
}

const pressIn = (prId: number, text: string) => {
  const button = inside(cardOf(prId), { type: 'Button', text })[0]
  assert.ok(button, `${text} is on !${prId}`)
  return panel.press(button)
}

const resultsOf = (prId: number) => inside(cardOf(prId), { type: 'Text', text: /^Pull Request \d+: / }).map(line => [line.text, line.props.tone])

const resultLines = () => panel.findAll({ type: 'Text', text: /^Pull Request \d+: / })

const mineButton = () => panel.find({ type: 'Button', text: 'Mine' })

const reviewButton = () => panel.find({ type: 'Button', text: /^To review/ })

const showToReview = () => panel.press({ type: 'Button', text: /^To review/ })

const views = () => [mineButton()?.props.variant, reviewButton()?.props.variant]

const projectSelect = () => panel.find({ type: 'Select', label: 'Project' })

const repoSelect = () => panel.find({ type: 'Select', label: 'Repository' })

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const isFoldLabel = (label: unknown): boolean => typeof label === 'string' && /^(Collapse|Expand) /.test(label) && !/ all$/.test(label)

const isSectionHeader = (node: TreeSnapshot): boolean =>
  node.type === 'Row' && (node.children ?? []).some(child => typeof child !== 'string' && child.type === 'IconButton' && isFoldLabel(child.props?.label))

function textsIn(node: TreeSnapshot): string[] {
  const found: string[] = []
  const step = (each: TreeSnapshot | string): void => {
    if (typeof each === 'string') return
    if (each.type === 'Text') found.push(textOf(each))
    else each.children?.forEach(step)
  }
  step(node)
  return found
}

/** Section headers and Reviewed by you flush left; cards, vote lines and merged links indented under them. */
function outline(): string[] {
  const lines: string[] = []
  walk(node => {
    if (isCard(node)) {
      lines.push(`  ${textOf(firstTitle(node))}`)
      return false
    }
    if (isSectionHeader(node)) {
      const [title, hint] = textsIn(node)
      lines.push(hint ? `${title} [${hint}]` : title)
      return false
    }
    if (node.type === 'Collapsible') lines.push(String(node.props?.title))
    if (node.type === 'Text' && / · you: /.test(textOf(node))) lines.push(`  ${textOf(node)}`)
    if (node.type === 'Link' && /^(\+ \d+ (merged|closed) · show|Hide (merged|closed))$/.test(textOf(node))) lines.push(`  ${textOf(node)}`)
    return true
  })
  return lines
}

function firstTitle(node: TreeSnapshot): TreeSnapshot {
  let found: TreeSnapshot | undefined
  const step = (each: TreeSnapshot | string): void => {
    if (found || typeof each === 'string') return
    if (each.type === 'Text' && each.props?.weight === 'semibold') found = each
    else each.children?.forEach(step)
  }
  step(node)
  assert.ok(found, 'a card has a title')
  return found
}

/** Each repository section's fold button and Reviewed by you, with whether it is open. */
function foldStates(): [string, boolean][] {
  const states: [string, boolean][] = []
  walk(node => {
    if (node.type === 'IconButton' && isFoldLabel(node.props?.label)) {
      const label = String(node.props?.label)
      states.push([label.replace(/^(Collapse|Expand) /, ''), label.startsWith('Collapse')])
    }
    if (node.type === 'Collapsible') states.push([String(node.props?.title), node.props?.open === true])
    return true
  })
  return states
}

/** Under Orca's limits with room to spare; `maxNodes` is Orca's own 5,000 for the worst case. */
function withinLimits(maxNodes = 4_000): void {
  const nodes = countNodes(panel.tree())
  const bytes = new TextEncoder().encode(JSON.stringify(panel.tree())).length
  assert.ok(nodes <= maxNodes, `${nodes} nodes`)
  assert.ok(bytes < 450 * 1024, `${bytes} bytes`)
}

const KEPT = 'Azure DevOps is unreachable. Showing the last results.'

const OPEN_UNAVAILABLE = "Orca couldn't ask to open the link. Bring its window to the front and try again."

const optionsSentence = (strategy: string, source: 'deletes' | 'keeps', items: string) =>
  `Auto-complete uses ${strategy}, ${source} the source branch, ${items}. Change this in Settings → Azure DevOps.`

const WEB = { projectId: 'proj-web', projectName: 'Fabrikam Web' }
const TOOLS = { projectId: 'proj-tools', projectName: 'Contoso Tools' }
const BOARDS = { projectId: 'proj-boards', projectName: 'Fabrikam Boards' }
const WEB_APP = { repoId: 'repo-web', repoName: 'web-app' }
const WEB_API = { repoId: 'repo-api', repoName: 'fabrikam-api' }
const TOOLS_APP = { repoId: 'repo-tools-app', repoName: 'web-app' }
const BOARDS_APP = { repoId: 'repo-boards', repoName: 'boards-app' }

const prIn = (prId: number, project: typeof WEB, repo: typeof WEB_APP, over: Partial<PrSummary> = {}): PrSummary => prOf(prId, { ...project, ...repo, ...over })

const merged = (prId: number, over: Partial<PrSummary> = {}) => prOf(prId, { status: 'completed', closedAt: NOW, ...over })

const myVote = (vote: number) => reviewerOf('Ada Lovelace', vote, { id: 'u-contoso' })

const grace = { id: 'u-grace', name: 'Grace Hopper' }

const mine = (...prs: PrSummary[]) => snapshotOf({ sets: prs.map(pr => setOf([pr])) })

const everywhere =
  (over: Partial<PrSnapshot>): MockRequests['prs.snapshot'] =>
  input =>
    snapshotOf({ ...over, org: input.org })

const maxChips: Partial<PrSummary> = {
  autoComplete: true,
  checks: { build: 'failed', policies: 'rejected' },
  isDraft: true,
  mergeStatus: 'conflicts',
  createdBy: grace,
  comments: { open: 12, resolved: 34 },
  reviewers: [
    reviewerOf('Grace Hopper', 10),
    reviewerOf('Margaret Hamilton', -10),
    reviewerOf('Linus Torvalds', -5),
    reviewerOf('Edsger Dijkstra', 0, { isRequired: true }),
    reviewerOf('Barbara Liskov', 0, { isRequired: true })
  ]
}

test('a pull request card shows its title, id, branches and age, then one chip per fact and who it waits for', async () => {
  await open(
    mine(
      prOf(55, {
        title: 'Fix the sign-in redirect',
        autoComplete: true,
        checks: { build: 'succeeded', policies: 'approved' },
        reviewers: [reviewerOf('Grace Hopper', 10), reviewerOf('Linus Torvalds', 5), reviewerOf('Edsger Dijkstra', 0, { isRequired: true })],
        comments: { open: 2, resolved: 3 }
      }),
      prOf(56, { target: 'qa', isDraft: true, mergeStatus: 'conflicts', checks: { build: 'failed', policies: 'rejected' }, reviewers: [reviewerOf('Margaret Hamilton', -10)] }),
      prOf(58, { checks: { build: 'running', policies: 'pending' } })
    )
  )
  const card = cardOf(55)
  assert.deepEqual([card.props.border, card.props.radius, card.props.background, card.props.padding, card.props.gap], [true, 'md', 'card', 'sm', 'xs'])
  assert.equal(titleOf(card), 'Fix the sign-in redirect')
  assert.equal(inside(card, { type: 'Text', text: 'Fix the sign-in redirect' })[0]?.props.weight, 'semibold', 'the title is plain semibold text, left aligned')
  assert.deepEqual(
    inside(card, { type: 'Button' }).map(button => [button.text, button.props.variant, button.props.size]),
    [['Open', 'solid', 'xs']]
  )
  assert.deepEqual(
    inside(card, { type: 'IconButton' }).map(button => [button.label, button.props.icon, button.props.variant]),
    [
      ['Open in tab', 'expand', 'ghost'],
      ['More actions', 'more', 'ghost']
    ]
  )
  const meta = metaOf(55)
  assert.match(meta.text, /^feature\/login → develop · /)
  assert.deepEqual([meta.props.size, meta.props.muted], ['xs', true])
  assert.deepEqual(
    inside(meta, { type: 'RelativeTime' }).map(time => time.props.at),
    [NOW]
  )
  assert.deepEqual(badgesOf(55), [
    ['✓ build', 'success'],
    ['✓ policies', 'success'],
    ['auto-complete', 'accent'],
    ['✓ 2 approved', 'success'],
    ['💬 2 open · 3 resolved', 'warning']
  ])
  assert.deepEqual(mutedLinesOf(55), ['waiting for Edsger Dijkstra'])
  assert.deepEqual(badgesOf(56), [
    ['draft', 'neutral'],
    ['conflicts', 'danger'],
    ['✗ build', 'danger'],
    ['✗ policies', 'danger'],
    ['✗ 1 rejected', 'danger']
  ])
  assert.deepEqual(badgesOf(58), [
    ['building', 'warning'],
    ['policies pending', 'neutral']
  ])
  assert.deepEqual(mutedLinesOf(58), [])
  assert.equal(inside(card, { type: 'Link' }).length, 0, 'the actions stay hidden until More actions')
})

test('a pull request someone else opened names its author, and the team that was asked', async () => {
  const team = { ...reviewerOf('[Fabrikam Web]\\Web Team', 0), id: 't-web', isGroup: true }
  await open({
    ...mine(prOf(55, { createdBy: grace, contributed: true, reviewers: [reviewerOf('Edsger Dijkstra', 0, { isRequired: true })] }), prOf(56), prOf(57, { createdBy: grace, reviewers: [team] })),
    myTeams: ['T-WEB']
  })
  assert.deepEqual(mutedLinesOf(55), ['by Grace Hopper', 'waiting for Edsger Dijkstra'])
  assert.deepEqual(mutedLinesOf(56), [])
  assert.deepEqual(mutedLinesOf(57), ['by Grace Hopper · for Web Team'])
  assert.equal(panel.find({ type: 'Badge', text: /contributed/ }), null)
})

test('only a required reviewer who has not voted and not declined counts as waited for', async () => {
  const pr = prOf(55, {
    reviewers: [
      reviewerOf('Ada Optional', 0),
      reviewerOf('Declined Required', 0, { isRequired: true, hasDeclined: true }),
      reviewerOf('Approved Required', 10, { isRequired: true }),
      reviewerOf('Rejected Required', -10, { isRequired: true }),
      reviewerOf('Pending Required', 0, { isRequired: true })
    ]
  })
  await open(mine(pr))
  assert.deepEqual(mutedLinesOf(55), ['waiting for Pending Required'])
  assert.deepEqual(badgesOf(55), [
    ['✓ 1 approved', 'success'],
    ['✗ 1 rejected', 'danger']
  ])
})

test('several waited-for reviewers share one line', async () => {
  await open(mine(prOf(55, { reviewers: [reviewerOf('Edsger Dijkstra', 0, { isRequired: true }), reviewerOf('Barbara Liskov', 0, { isRequired: true })] })))
  assert.deepEqual(mutedLinesOf(55), ['waiting for Edsger Dijkstra, Barbara Liskov'])
})

test('a reviewer who voted Waiting for author shows a warning chip, required or not, and is not waited for', async () => {
  const pr = prOf(55, {
    reviewers: [reviewerOf('Author Required', -5, { isRequired: true }), reviewerOf('Author Optional', -5), reviewerOf('Pending Required', 0, { isRequired: true })]
  })
  await open(mine(pr, prOf(56, { reviewers: [reviewerOf('Solo Author', -5)] })))
  assert.deepEqual(badgesOf(55), [['waiting for author', 'warning']])
  assert.deepEqual(mutedLinesOf(55), ['waiting for Pending Required'])
  assert.deepEqual(badgesOf(56), [['waiting for author', 'warning']])
  assert.deepEqual(mutedLinesOf(56), [])
})

test('a pull request needing attention has a danger border and a draft a neutral one', async () => {
  await open(
    mine(
      prOf(55),
      prOf(56, { mergeStatus: 'conflicts' }),
      prOf(57, { isDraft: true }),
      prOf(58, { isDraft: true, checks: { build: 'failed', policies: 'none' } }),
      prOf(59, { reviewers: [reviewerOf('Grace Hopper', -5)] })
    )
  )
  assert.deepEqual(
    [55, 56, 57, 58, 59].map(prId => [prId, cardOf(prId).props.border]),
    [
      [55, true],
      [56, 'danger'],
      [57, 'neutral'],
      [58, 'danger'],
      [59, 'danger']
    ]
  )
})

test('a pull request in two release sets shows as one card', async () => {
  await open(
    snapshotOf({
      sets: [setOf([prOf(55, { title: 'Shared' }), prOf(56)], { key: 'contoso:a' }), setOf([prOf(55, { title: 'Shared' }), prOf(57)], { key: 'contoso:b' })]
    })
  )
  assert.deepEqual(ids(), [57, 56, 55])
  assert.equal(titles().filter(title => title === 'Shared').length, 1)
  assert.deepEqual(outline()[0], 'web-app · 3 pull requests')
})

test('sets are split into pull requests before the scope, so a set across repositories and projects shows only what is in scope', async () => {
  await open(
    snapshotOf({
      sets: [
        setOf([prIn(70, WEB, WEB_APP, { title: 'App half' }), prIn(71, WEB, WEB_API, { title: 'Api half' }), prIn(72, TOOLS, TOOLS_APP, { title: 'Tools half' })], {
          title: 'Rename the tenant setting'
        }),
        setOf([prIn(80, BOARDS, BOARDS_APP, { title: 'Boards only' })])
      ]
    })
  )
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api half', 'web-app · 1 pull request', '  App half'])
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')
  assert.deepEqual(outline(), ['web-app · 1 pull request', '  App half'])
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api half'])
})

test('within a repository, pull requests needing attention come first, then the newest', async () => {
  await open(
    mine(
      prOf(55, { title: 'Old and fine', createdAt: NOW - 3_000 }),
      prOf(56, { title: 'Old and stuck', createdAt: NOW - 5_000, mergeStatus: 'conflicts' }),
      prOf(57, { title: 'New and fine', createdAt: NOW }),
      prOf(58, { title: 'New and stuck', createdAt: NOW - 1_000, checks: { build: 'failed', policies: 'none' } }),
      prOf(59, { title: 'Draft', createdAt: NOW - 2_000, isDraft: true })
    )
  )
  assert.deepEqual(titles(), ['New and stuck', 'Old and stuck', 'New and fine', 'Draft', 'Old and fine'])
})

test('repository sections are sorted by name, say how many need you, and each folds on its own', async () => {
  await open(
    mine(
      prIn(55, WEB, WEB_APP, { mergeStatus: 'conflicts' }),
      prIn(56, WEB, WEB_APP, { checks: { build: 'failed', policies: 'none' } }),
      prIn(57, WEB, WEB_APP),
      merged(58, { mergeStatus: 'conflicts' }),
      prIn(60, WEB, { repoId: 'repo-docs', repoName: 'Docs' }),
      prIn(61, WEB, WEB_API, { reviewers: [reviewerOf('Grace Hopper', -10)] })
    )
  )
  assert.deepEqual(outline(), [
    'Docs · 1 pull request',
    '  Change 60',
    'fabrikam-api · 1 pull request [1 needs you]',
    '  Change 61',
    'web-app · 4 pull requests [2 need you]',
    '  Change 56',
    '  Change 55',
    '  Change 57',
    '  + 1 merged · show'
  ])
  const header = panel.find({ type: 'Text', text: 'web-app · 4 pull requests' })
  assert.deepEqual([header?.props.weight, header?.props.size], ['semibold', 'sm'])
  assert.equal(panel.find({ type: 'Text', text: '2 need you' })?.props.tone, 'danger')

  const fold = panel.find({ type: 'IconButton', label: 'Collapse web-app' })
  assert.deepEqual([fold?.props.icon, fold?.props.variant, fold?.props.size], ['collapse', 'ghost', 'xs'])
  await panel.press({ type: 'IconButton', label: 'Collapse web-app' })
  assert.deepEqual(outline(), ['Docs · 1 pull request', '  Change 60', 'fabrikam-api · 1 pull request [1 needs you]', '  Change 61', 'web-app · 4 pull requests [2 need you]'])
  assert.equal(panel.find({ type: 'IconButton', label: 'Expand web-app' })?.props.icon, 'expand')
  await panel.press({ type: 'IconButton', label: 'Expand web-app' })
  assert.deepEqual(ids(), [60, 61, 56, 55, 57])
})

test('merged pull requests in a repository fold behind + N merged · show, per section and only for the session', async () => {
  const first = setOf([prOf(55), merged(56), merged(57), prOf(59)], { key: 'contoso:first' })
  const second = setOf([prIn(70, WEB, WEB_API), merged(71, WEB_API)], { key: 'contoso:second' })
  await open(snapshotOf({ sets: [first, second] }))
  const folded = ['fabrikam-api · 2 pull requests', '  Change 70', '  + 1 merged · show', 'web-app · 4 pull requests', '  Change 59', '  Change 55', '  + 2 merged · show']
  assert.deepEqual(outline(), folded)
  assert.equal(panel.findAll({ type: 'Row', text: '+ 2 merged · show' }).length, 1, 'the fold link sits left in its own row')

  await panel.press({ type: 'Link', text: '+ 2 merged · show' })
  const unfolded = ['fabrikam-api · 2 pull requests', '  Change 70', '  + 1 merged · show', 'web-app · 4 pull requests', '  Change 59', '  Change 55', '  Change 57', '  Change 56', '  Hide merged']
  assert.deepEqual(outline(), unfolded)
  assert.deepEqual(badgesOf(56), [['merged', 'success']])

  await panel.post('prs.changed', snapshotOf({ sets: [second, first], updatedAt: NOW + 1 }))
  assert.deepEqual(outline(), unfolded)
  assert.equal(JSON.stringify(panel.persisted.plugin).includes('merged'), false)

  await panel.press({ type: 'Link', text: 'Hide merged' })
  assert.deepEqual(outline(), folded)
})

test('a section with an abandoned pull request folds them behind + N closed · show instead', async () => {
  await open(mine(prOf(55), merged(56), prOf(60, { status: 'abandoned', closedAt: NOW })))
  assert.deepEqual(outline(), ['web-app · 3 pull requests', '  Change 55', '  + 2 closed · show'])
  await panel.press({ type: 'Link', text: '+ 2 closed · show' })
  assert.deepEqual(outline(), ['web-app · 3 pull requests', '  Change 55', '  Change 60', '  Change 56', '  Hide closed'])
  assert.deepEqual(badgesOf(60), [['abandoned', 'neutral']])
  await panel.press({ type: 'Link', text: 'Hide closed' })
  assert.deepEqual(outline(), ['web-app · 3 pull requests', '  Change 55', '  + 2 closed · show'])
})

test('ticks across repositories make one bulk bar that stays through a fold, To review and the repository picker', async () => {
  await open(snapshotOf({ ...mine(prOf(55), prIn(70, WEB, WEB_API)), toReview: [prIn(80, WEB, WEB_API)], toReviewCount: 1 }))
  assert.equal(barText(), null, 'no bar with nothing ticked')
  assert.deepEqual([isTicked(55), isTicked(70)], [false, false])
  await tick(55)
  await tick(70)
  assert.deepEqual([isTicked(55), isTicked(70)], [true, true])
  assert.equal(barText(), '2 pull requests selected')
  assert.ok(barPath() !== null && cards().every(card => !card.path.startsWith(`${barPath()}/`)), 'the bar sits apart from the cards')

  await panel.press({ type: 'IconButton', label: 'Collapse web-app' })
  assert.deepEqual(ids(), [70])
  assert.equal(barText(), '2 pull requests selected', 'a folded tick still counts')

  await showToReview()
  assert.equal(barText(), '2 pull requests selected')
  await tick(80)
  assert.equal(barText(), '3 pull requests selected')
  await panel.press(mineButton() as TestElement)
  assert.equal(barText(), '3 pull requests selected')

  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.equal(barText(), '2 pull requests selected', 'only ticks in scope count')
  await panel.select({ type: 'Select', label: 'Repository' }, '*')
  assert.equal(barText(), '3 pull requests selected')
  await tick(70)
  assert.equal(barText(), '2 pull requests selected')
})

test('the bulk bar offers each action that applies to a ticked pull request, with the count when only some apply', async () => {
  await open(
    mine(
      prOf(55),
      prOf(56, { reviewers: [myVote(10)], autoComplete: true }),
      prOf(57),
      prOf(58, { isDraft: true })
    )
  )
  await tick(55)
  assert.equal(barText(), '1 pull request selected')
  assert.equal(panel.find({ type: 'Text', text: SELECTED })?.props.weight, 'semibold')
  assert.deepEqual(barButtons(), ['Share…', 'Approve', 'Auto-complete', 'Clear'])
  assert.deepEqual(
    inBar({ type: 'Button' }).map(button => [button.text, button.props.variant, button.props.size]),
    [
      ['Share…', 'outline', 'xs'],
      ['Approve', 'outline', 'xs'],
      ['Auto-complete', 'outline', 'xs'],
      ['Clear', 'ghost', 'xs']
    ]
  )
  assert.equal(inBar({ type: 'Button', text: 'Auto-complete' })[0]?.props.tooltip, optionsSentence('Merge (no fast-forward)', 'keeps', 'leaves work items alone'))
  await tick(56)
  await tick(57)
  assert.equal(barText(), '3 pull requests selected')
  assert.deepEqual(barButtons(), ['Share…', 'Approve 2', 'Auto-complete 2', 'Clear'])
  await tick(55)
  await tick(57)
  await tick(58)
  assert.deepEqual(barButtons(), ['Share…', 'Clear'], 'nothing to approve or auto-complete on an approved, auto-completing PR and a draft')
})

test('bulk Approve sends only the pull requests it applies to; the bar counts what went through and lists the rest, and each card shows its own', async () => {
  let release: () => void = () => {}
  const answer = {
    results: [
      { prId: 55, ok: true, message: 'Approved.' },
      { prId: 57, ok: false, message: 'You need Contribute access to approve.' }
    ]
  }
  const host = await open(mine(prOf(55), prOf(56, { reviewers: [myVote(10)] }), prIn(57, WEB, WEB_API)), {
    'prs.approve': () => new Promise<typeof answer>(resolve => (release = () => resolve(answer)))
  })
  await tick(55)
  await tick(56)
  await tick(57)
  const pressing = panel.press(inBar({ type: 'Button', text: 'Approve 2' })[0] as TestElement)
  await pause(10)
  assert.deepEqual(inBar({ type: 'Button' }).map(button => [button.text, button.disabled]), [
    ['Share…', true],
    ['Approve 2', true],
    ['Auto-complete', true],
    ['Clear', false]
  ])
  release()
  await pressing
  assert.deepEqual(inputsTo(host, 'prs.approve'), [
    {
      org: 'contoso',
      prs: [
        { projectId: 'proj-web', repoId: 'repo-web', prId: 55 },
        { projectId: 'proj-web', repoId: 'repo-api', prId: 57 }
      ]
    }
  ])
  assert.ok(inBar({ type: 'Text', text: 'Done for 1 of 2.' })[0])
  assert.deepEqual(barResults(), [['Pull Request 57: You need Contribute access to approve.', 'danger']])
  assert.equal(inBar({ type: 'Callout' })[0]?.props.tone, 'warning')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Approved.', 'success']])
  assert.equal(inside(cardOf(55), { type: 'Callout' })[0]?.props.tone, 'success')
  assert.deepEqual(resultsOf(57), [['Pull Request 57: You need Contribute access to approve.', 'danger']])
  assert.deepEqual(resultsOf(56), [])
  assert.equal(inBar({ type: 'Button', text: 'Approve 2' })[0]?.disabled, false)
})

test('bulk Share… opens the composer with every ticked pull request', async () => {
  const host = await open(mine(prOf(55), prIn(70, WEB, WEB_API, { target: 'main' }), prOf(56)))
  await tick(55)
  await tick(70)
  await panel.press(inBar({ type: 'Button', text: 'Share…' })[0] as TestElement)
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Share pull requests')
  assert.deepEqual(
    panel.findAll({ type: 'Checkbox', label: /^Pull Request / }).map(box => [box.label, box.props.checked]),
    [
      ['Pull Request 55 → develop', true],
      ['Pull Request 70 → main', true]
    ]
  )
  assert.deepEqual(inputsTo(host, 'share.prefs'), [{ org: 'contoso', kind: 'pr' }])
})

test('Clear unticks every pull request and removes the bar with its result', async () => {
  await open(mine(prOf(55), prOf(56)), { 'prs.approve': { results: [{ prId: 55, ok: true, message: 'Approved.' }, { prId: 56, ok: true, message: 'Approved.' }] } })
  await tick(55)
  await tick(56)
  await panel.press(inBar({ type: 'Button', text: 'Approve' })[0] as TestElement)
  assert.ok(inBar({ type: 'Text', text: 'Done for 2 pull requests.' })[0])
  assert.equal(inBar({ type: 'Callout' })[0]?.props.tone, 'success')
  await panel.press(inBar({ type: 'Button', text: 'Clear' })[0] as TestElement)
  assert.equal(barText(), null)
  assert.deepEqual([isTicked(55), isTicked(56)], [false, false])
  assert.equal(resultLines().length, 2, 'each card keeps its own line')
})

test('a tick on a pull request that leaves the snapshot is dropped, and stays dropped if it comes back', async () => {
  await open(mine(prOf(55), prOf(56)))
  await tick(55)
  await tick(56)
  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(56)), updatedAt: NOW + 1 }))
  assert.equal(barText(), '1 pull request selected')
  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(55), prOf(56)), updatedAt: NOW + 2 }))
  assert.equal(barText(), '1 pull request selected')
  assert.deepEqual([isTicked(55), isTicked(56)], [false, true])
  await panel.post('prs.changed', snapshotOf({ toReview: [prOf(56)], toReviewCount: 1, updatedAt: NOW + 3 }))
  await showToReview()
  assert.equal(barText(), '1 pull request selected', 'a tick follows its pull request into To review')
})

test('More actions shows the card actions, Approve and Auto-complete only when the pull request needs them, and Hide actions hides them', async () => {
  await open(
    mine(
      prOf(55),
      prOf(60, { reviewers: [myVote(10)], autoComplete: true }),
      prOf(65, { isDraft: true }),
      prOf(70, { autoComplete: true }),
      prOf(75, { reviewers: [myVote(10)] }),
      merged(80)
    )
  )
  assert.deepEqual(actionsOf(55), [])
  await showActions(55)
  const toggle = moreOf(55)
  assert.deepEqual([toggle.label, toggle.props.variant], ['Hide actions', 'solid'])
  assert.deepEqual(
    inside(cardOf(55), { type: 'Button' }).map(button => [button.text, button.props.variant, button.props.icon, button.props.size]),
    [
      ['Open', 'solid', undefined, 'xs'],
      ['Approve', 'outline', 'check', 'xs'],
      ['Auto-complete', 'outline', undefined, 'xs'],
      ['Share…', 'outline', undefined, 'xs'],
      ['Copy link', 'ghost', 'link', 'xs'],
      ['Copy branch', 'ghost', 'branch', 'xs']
    ]
  )
  assert.deepEqual(
    inside(cardOf(55), { type: 'Link' }).map(link => [link.text, link.props.href]),
    [
      ['Open in Azure DevOps', prOf(55).url]
    ]
  )
  const row = inside(cardOf(55), { type: 'Row' }).find(each => each.text.startsWith('Approve'))
  assert.deepEqual([row?.props.gap, row?.props.wrap], ['xs', true])
  assert.deepEqual(actionsOf(60), [], 'other cards stay closed')

  await showActions(60, 65, 70, 75)
  const always = ['Share…', 'Copy link', 'Copy branch']
  assert.deepEqual(actionsOf(60), always)
  assert.deepEqual(actionsOf(65), always)
  assert.deepEqual(actionsOf(70), ['Approve', ...always])
  assert.deepEqual(actionsOf(75), ['Auto-complete', ...always])
  await panel.press({ type: 'Link', text: '+ 1 merged · show' })
  await showActions(80)
  assert.deepEqual(actionsOf(80), always)

  await panel.press(moreOf(55))
  assert.deepEqual(actionsOf(55), [])
  assert.equal(moreOf(55).label, 'More actions')
})

test('Approve sends prs.approve with its pull request and shows the result under that card', async () => {
  const host = await open(mine(prOf(55), prIn(56, WEB, WEB_API)), {
    'prs.approve': { results: [{ prId: 55, ok: true, warn: true, message: 'Already set to auto-complete. It will delete the source branch Pull Request 59 also uses.' }] }
  })
  await showActions(55)
  assert.equal(panel.find({ type: 'Callout' }), null)
  await pressIn(55, 'Approve')
  assert.deepEqual(inputsTo(host, 'prs.approve'), [{ org: 'contoso', prs: [{ projectId: 'proj-web', repoId: 'repo-web', prId: 55 }] }])
  assert.equal(requestsTo(host, 'prs.approve')[0]?.timeoutMs, 90000)
  assert.equal(requestsTo(host, 'prs.autoComplete').length, 0)
  assert.equal(inside(cardOf(55), { type: 'Callout' })[0]?.props.tone, 'warning')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Already set to auto-complete. It will delete the source branch Pull Request 59 also uses.', 'warning']])
  assert.deepEqual(resultsOf(56), [])
})

test('a result that did not go through is a danger line in a warning callout, and all-good results are a success callout', async () => {
  let answer: RowResult = { prId: 55, ok: false, message: 'You need Contribute access to approve.' }
  await open(mine(prOf(55)), { 'prs.approve': () => ({ results: [answer] }) })
  await showActions(55)
  await pressIn(55, 'Approve')
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'warning')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: You need Contribute access to approve.', 'danger']])
  answer = { prId: 55, ok: true, message: 'Approved.' }
  await pressIn(55, 'Approve')
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'success')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Approved.', 'success']])
})

test('Auto-complete sends prs.autoComplete; its tooltip reflects the snapshot', async () => {
  const options = { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: true } as const
  const host = await open(snapshotOf({ ...mine(prOf(55), prOf(56)), autoComplete: options }), {
    'prs.autoComplete': { results: [{ prId: 56, ok: true, message: 'Auto-complete set. Source branch kept: Pull Request 55 also uses it.' }] }
  })
  await showActions(56)
  const tooltip = () => panel.find({ type: 'Button', text: 'Auto-complete' })?.props.tooltip
  assert.equal(tooltip(), optionsSentence('Squash commit', 'deletes', 'completes linked work items'))
  await pressIn(56, 'Auto-complete')
  assert.deepEqual(inputsTo(host, 'prs.autoComplete'), [{ org: 'contoso', prs: [{ projectId: 'proj-web', repoId: 'repo-web', prId: 56 }] }])
  assert.equal(requestsTo(host, 'prs.autoComplete')[0]?.timeoutMs, 90000)
  assert.equal(requestsTo(host, 'prs.approve').length, 0)
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'success')
  assert.equal(resultLines().length, 1)

  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(55), prOf(56)), autoComplete: { ...OPTIONS, mergeStrategy: 'rebaseMerge' } }))
  assert.equal(tooltip(), optionsSentence('Semi-linear merge', 'keeps', 'leaves work items alone'))
})

test("the auto-complete settings sentence is the Auto-complete button's tooltip, not a line in the list", async () => {
  await open(mine(prOf(55), prOf(56, { autoComplete: true })))
  await showActions(55, 56)
  const sentence = optionsSentence('Merge (no fast-forward)', 'keeps', 'leaves work items alone')
  assert.equal(panel.find({ type: 'Text', text: /^Auto-complete uses/ }), null)
  assert.deepEqual(
    panel.findAll({ type: 'Button', text: 'Auto-complete' }).map(button => [button.props.tooltip, button.path.startsWith(`${cardOf(55).path}/`)]),
    [[sentence, true]]
  )
  assert.equal(JSON.stringify(panel.tree()).split('Auto-complete uses').length - 1, 1)
})

test('the Auto-complete tooltip names each merge type', async () => {
  const labels = { noFastForward: 'Merge (no fast-forward)', squash: 'Squash commit', rebase: 'Rebase and fast-forward', rebaseMerge: 'Semi-linear merge' } as const
  await open(mine(prOf(55)))
  await showActions(55)
  for (const [strategy, label] of Object.entries(labels)) {
    await panel.post('prs.changed', snapshotOf({ ...mine(prOf(55)), autoComplete: { ...OPTIONS, mergeStrategy: strategy as keyof typeof labels } }))
    assert.equal(panel.find({ type: 'Button', text: 'Auto-complete' })?.props.tooltip, optionsSentence(label, 'keeps', 'leaves work items alone'), strategy)
  }
})

test('a failed action shows the message and frees the buttons', async () => {
  await open(mine(prOf(55)), {
    'prs.approve': () => {
      throw hostError('action_failed', 'Azure DevOps refused the request.')
    }
  })
  await showActions(55)
  await pressIn(55, 'Approve')
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'danger')
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Azure DevOps refused the request.')
  assert.equal(panel.find({ type: 'Button', text: 'Approve' })?.disabled, false)
})

test('Open in tab asks for a tab for that pull request; a refusal or failure shows on its card, success shows nothing', async () => {
  let answer: () => { opened: boolean; message?: string } = () => ({ opened: false, message: 'Open a local workspace first; pull requests open in a tab there.' })
  const host = await open(mine(prOf(55, { title: 'Fix the sign-in redirect' }), prOf(56)), { 'reviews.openTab': () => answer() })
  const openInTab = () => panel.press(inside(cardOf(55), { type: 'IconButton', label: 'Open in tab' })[0])
  const cardCallouts = (prId: number) => inside(cardOf(prId), { type: 'Callout' }).map(callout => [callout.props.tone, callout.text])
  await openInTab()
  assert.deepEqual(inputsTo(host, 'reviews.openTab'), [{ org: 'contoso', projectId: 'proj-web', repoId: 'repo-web', prId: 55, title: 'Fix the sign-in redirect' }])
  assert.deepEqual(cardCallouts(55), [['danger', 'Open a local workspace first; pull requests open in a tab there.']])
  assert.deepEqual(cardCallouts(56), [])

  answer = () => {
    throw hostError('action_failed', 'Orca could not open the editor.')
  }
  await openInTab()
  assert.deepEqual(cardCallouts(55), [['danger', 'Orca could not open the editor.']], 'the earlier refusal is replaced')

  answer = () => ({ opened: true })
  await openInTab()
  assert.equal(panel.find({ type: 'Callout' }), null)
})

test("a card's Approve and Auto-complete are disabled while its action runs, and other cards stay free", async () => {
  let release: (value: { results: RowResult[] }) => void = () => {}
  const held = new Promise<{ results: RowResult[] }>(resolve => {
    release = resolve
  })
  await open(mine(prOf(55), prOf(60)), { 'prs.approve': () => held })
  await showActions(55, 60)
  const buttons = (text: string) => [60, 55].map(prId => inside(cardOf(prId), { type: 'Button', text })[0]?.disabled)
  assert.deepEqual(buttons('Approve'), [false, false])
  const pending = pressIn(55, 'Approve')
  await pause(10)
  assert.deepEqual(buttons('Approve'), [false, true])
  assert.deepEqual(buttons('Auto-complete'), [false, true])
  assert.deepEqual(buttons('Copy link'), [false, false])
  release({ results: [{ prId: 55, ok: true, message: 'Approved.' }] })
  await pending
  assert.deepEqual(buttons('Approve'), [false, false])
})

test('a second press before the buttons redraw sends nothing', async () => {
  let release: (value: { results: RowResult[] }) => void = () => {}
  const held = new Promise<{ results: RowResult[] }>(resolve => {
    release = resolve
  })
  const host = await open(mine(prOf(55)), { 'prs.approve': () => held, 'prs.autoComplete': () => held })
  await showActions(55)
  const approve = panel.find({ type: 'Button', text: 'Approve' })
  const complete = panel.find({ type: 'Button', text: 'Auto-complete' })
  assert.ok(approve && complete)
  const presses = [panel.press(approve), panel.press(approve), panel.press(complete)]
  await pause(10)
  release({ results: [{ prId: 55, ok: true, message: 'Approved.' }] })
  await Promise.all(presses)
  assert.equal(requestsTo(host, 'prs.approve').length, 1)
  assert.equal(requestsTo(host, 'prs.autoComplete').length, 0)
})

test('an action result stays with its pull request when the snapshot changes and is never persisted', async () => {
  await open(snapshotOf({ sets: [setOf([prOf(55), prOf(56)], { key: 'contoso:55' })] }), {
    'prs.approve': { results: [{ prId: 55, ok: true, message: 'Approved.' }] }
  })
  await showActions(55)
  await pressIn(55, 'Approve')
  assert.equal(resultLines().length, 1)
  await panel.post('prs.changed', snapshotOf({ sets: [setOf([prOf(57), prOf(55)], { key: 'contoso:57' })], updatedAt: NOW + 1 }))
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Approved.', 'success']])
  assert.deepEqual(panel.persisted, { plugin: {}, workspace: { tab: 'prs' }, storage: {} })
})

test('Copy link and Copy branch send prs.copy with the text and say what was copied; a failure shows why', async () => {
  let fails = false
  const host = await open(mine(prOf(55, { source: 'feature/sign-in' }), prOf(56)), {
    'prs.copy': () => {
      if (fails) throw hostError('action_failed', 'Copying needs wl-clipboard or xclip.')
      return { copied: true }
    }
  })
  await showActions(55)
  await pressIn(55, 'Copy link')
  assert.deepEqual(inputsTo(host, 'prs.copy'), [{ text: prOf(55).url }])
  assert.equal(inside(cardOf(55), { type: 'Callout' })[0]?.props.tone, 'success')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Copied the link.', 'success']])

  await pressIn(55, 'Copy branch')
  assert.deepEqual(inputsTo(host, 'prs.copy').at(-1), { text: 'feature/sign-in' })
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Copied the source branch.', 'success']])
  assert.deepEqual(resultsOf(56), [])

  fails = true
  await pressIn(55, 'Copy link')
  const callouts = inside(cardOf(55), { type: 'Callout' })
  assert.deepEqual(
    callouts.map(callout => [callout.props.tone, callout.text]),
    [['danger', 'Copying needs wl-clipboard or xclip.']]
  )
  assert.equal(JSON.stringify(panel.persisted).includes('Copying'), false)
})

test('Share… on a card opens the composer with just that pull request', async () => {
  const host = await open(mine(prOf(55, { reviewers: [reviewerOf('Grace Hopper', 0), myVote(0)] }), prOf(56)))
  await showActions(55)
  await pressIn(55, 'Share…')
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Share pull request')
  assert.deepEqual(
    panel.findAll({ type: 'Checkbox', label: /^Pull Request / }).map(box => [box.label, box.props.checked]),
    [['Pull Request 55 → develop', true]]
  )
  assert.deepEqual(inputsTo(host, 'share.prefs'), [{ org: 'contoso', kind: 'pr' }])
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.deepEqual(ids(), [56, 55])
})

test('prs.changed replaces the pull requests; a stale snapshot keeps them with the warning', async () => {
  await open(mine(prOf(55, { title: 'First' })))
  assert.deepEqual(titles(), ['First'])
  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(60, { title: 'Second' }), prOf(61, { title: 'Third' })), updatedAt: NOW + 1 }))
  assert.deepEqual(titles(), ['Third', 'Second'])

  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(60, { title: 'Second' })), stale: true, message: KEPT, updatedAt: NOW + 1 }))
  assert.deepEqual(titles(), ['Second'])
  assert.equal(panel.find({ type: 'Text', text: KEPT })?.props.tone, 'warning')

  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(60, { title: 'Second' })), message: 'Some pull requests were left out.', updatedAt: NOW + 2 }))
  const note = panel.find({ type: 'Text', text: 'Some pull requests were left out.' })
  assert.equal(note?.props.muted, true)
  assert.equal(note?.props.tone, undefined)
  assert.equal(panel.find({ type: 'Text', text: KEPT }), null)
})

test('prs.changed for another org is ignored', async () => {
  await open(mine(prOf(55, { title: 'Mine' })))
  await panel.post('prs.changed', snapshotOf({ ...mine(prOf(90, { title: 'Theirs' })), org: 'fabrikam' }))
  assert.deepEqual(titles(), ['Mine'])
})

test('Refresh asks for prs.refresh and shows the result; a failure shows its message', async () => {
  let refreshes = 0
  const host = await open(mine(prOf(55, { title: 'Before' })), {
    'prs.refresh': () => {
      refreshes += 1
      if (refreshes > 1) throw hostError('action_failed', 'Azure DevOps is unreachable.')
      return snapshotOf({ ...mine(prOf(55, { title: 'After' })), updatedAt: NOW + 1 })
    }
  })
  await panel.press({ label: 'Refresh' })
  assert.deepEqual(inputsTo(host, 'prs.refresh'), [{ org: 'contoso' }])
  assert.deepEqual(titles(), ['After'])
  await panel.press({ label: 'Refresh' })
  assert.deepEqual(titles(), ['After'])
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Azure DevOps is unreachable.')
  assert.equal(panel.find({ label: 'Refresh' })?.disabled, false)
})

test('the header shows when the list was updated', async () => {
  await open(mine(prOf(55)))
  assert.equal(panel.find({ type: 'Text', text: /^Updated/ })?.props.muted, true)
  assert.ok(panel.find({ type: 'RelativeTime' }))
})

test('the toolbar holds the repository picker, Mine and To review, then Collapse all, Expand all, Refresh and Teams channels', async () => {
  const host = await open(snapshotOf({ ...mine(prOf(55, { title: 'Back again' })), toReview: [prIn(80, WEB, WEB_API)], toReviewCount: 1 }), {
    'share.channels': []
  })
  const toolbar = panel.findAll({ type: 'IconButton' }).filter(button => ['Collapse all', 'Expand all', 'Refresh', 'Teams channels'].includes(button.label ?? ''))
  assert.deepEqual(
    toolbar.map(button => [button.label, button.props.icon, button.props.variant, button.props.size]),
    [
      ['Collapse all', 'collapse', 'ghost', 'xs'],
      ['Expand all', 'expand', 'ghost', 'xs'],
      ['Refresh', 'refresh', 'ghost', 'xs'],
      ['Teams channels', 'settings', 'ghost', 'xs']
    ]
  )
  assert.equal(projectSelect(), null)
  assert.equal(repoSelect()?.props.labelHidden, true)
  assert.deepEqual(
    [mineButton(), reviewButton()].map(button => [button?.text, button?.props.size, button?.props.variant]),
    [
      ['Mine', 'xs', 'outline'],
      ['To review · 1', 'xs', 'ghost']
    ]
  )
  await panel.press({ label: 'Teams channels' })
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Teams channels')
  assert.deepEqual(inputsTo(host, 'share.channels'), [{}])
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.deepEqual(titles(), ['Back again'])
})

test('a failed first load shows the message and Try again loads again', async () => {
  let loads = 0
  await open(() => {
    loads += 1
    if (loads === 1) throw hostError('action_failed', 'Azure DevOps is unreachable.')
    return mine(prOf(55, { title: 'Back' }))
  })
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'danger')
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Azure DevOps is unreachable.')
  await panel.press({ type: 'Button', text: 'Try again' })
  assert.deepEqual(titles(), ['Back'])
})

test('a To review card opens the review in the panel from its title', async () => {
  const toReview = [
    prOf(4110, { title: 'Harden the login redirect', source: 'hotfix/1211-login-redirect', target: 'main', createdBy: grace, createdAt: NOW - 3_600_000 }),
    prOf(81, { title: 'Fix the footer' })
  ]
  const host = await open(snapshotOf({ toReview, toReviewCount: 2 }), { 'reviews.open': input => reviewOf({ key: input, pr: toReview[0] }) })
  assert.deepEqual(cards(), [])
  await showToReview()
  assert.deepEqual(titles(), ['Fix the footer', 'Harden the login redirect'])
  assert.deepEqual(mutedLinesOf(4110), ['by Grace Hopper'])
  await openCardTitled(panel, 'Harden the login redirect')
  assert.deepEqual(inputsTo(host, 'reviews.open'), [REVIEW_KEY])
  assert.deepEqual(host.callsOf('shell.openExternal'), [])
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Harden the login redirect')
  assert.equal(panel.find({ type: 'Text', text: /^Pull Request 4110 ·/ })?.text, 'Pull Request 4110 · web-app · hotfix/1211-login-redirect → main')
  assert.match(panel.find({ type: 'Text', text: /^Grace Hopper · opened / })?.text ?? '', /^Grace Hopper · opened .+ · loaded .+$/)
  assert.deepEqual(panel.persisted.workspace.openReview, { ...REVIEW_KEY, title: 'Harden the login redirect' })
})

test('Open on a pull request of mine opens its review', async () => {
  const pr = prOf(4110, { title: 'Harden the login redirect' })
  const host = await open(mine(pr), { 'reviews.open': input => reviewOf({ key: input, pr }) })
  await pressIn(4110, 'Open')
  assert.deepEqual(inputsTo(host, 'reviews.open'), [REVIEW_KEY])
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Harden the login redirect')
  assert.deepEqual(panel.persisted.workspace.openReview, { ...REVIEW_KEY, title: 'Harden the login redirect' })
})

test('Reviewed by you lists the cards I voted on in the linked project, each under its repository and my vote', async () => {
  const reviewed = [
    prIn(90, WEB, WEB_API, { title: 'Add the health endpoint', createdBy: grace, reviewers: [myVote(5)] }),
    prOf(91, { title: 'Rework the cache', createdBy: grace, reviewers: [reviewerOf('Dennis Ritchie', 10), myVote(-5)] }),
    prOf(92, { title: 'Drop the legacy route', createdBy: grace, reviewers: [myVote(-10)] }),
    prOf(93, { title: 'Pin the base image', createdBy: grace, reviewers: [myVote(10)] }),
    prIn(94, TOOLS, TOOLS_APP, { title: 'Elsewhere', createdBy: grace, reviewers: [myVote(10)] })
  ]
  const host = await open(snapshotOf({ reviewed, toReview: [prOf(80, { title: 'Cache the lookups' })], toReviewCount: 1 }), {
    'reviews.open': input => reviewOf({ key: input, pr: reviewed[0] })
  })
  await showToReview()
  assert.deepEqual(outline(), [
    'web-app · 1 pull request',
    '  Cache the lookups',
    'Reviewed by you · 4 pull requests',
    '  fabrikam-api · you: Approved with suggestions',
    '  Add the health endpoint',
    '  web-app · you: Waiting for author',
    '  Rework the cache',
    '  web-app · you: Rejected',
    '  Drop the legacy route',
    '  web-app · you: Approved',
    '  Pin the base image'
  ])
  const vote = panel.find({ type: 'Text', text: 'web-app · you: Rejected' })
  assert.deepEqual([vote?.props.size, vote?.props.muted], ['xs', true])
  await openCardTitled(panel, 'Add the health endpoint')
  assert.deepEqual(inputsTo(host, 'reviews.open'), [{ ...REVIEW_KEY, repoId: 'repo-api', prId: 90 }])
  assert.equal(panel.find({ type: 'Heading' })?.text, 'Add the health endpoint')
  assert.deepEqual(host.callsOf('shell.openExternal'), [])
})

test('To review shows reviewed pull requests alone, and its switch reads just To review', async () => {
  await open(snapshotOf({ reviewed: [prOf(90, { title: 'Add the health endpoint', reviewers: [myVote(10)] })] }))
  assert.equal(reviewButton()?.text, 'To review')
  await showToReview()
  assert.equal(panel.find({ type: 'EmptyState' }), null)
  assert.deepEqual(outline(), ['Reviewed by you · 1 pull request', '  web-app · you: Approved', '  Add the health endpoint'])
})

test('Reviewed by you shows at most 50 pull requests and is absent when empty', async () => {
  const reviewed = Array.from({ length: 60 }, (_, index) => prOf(100 + index, { title: `Voted ${index}` }))
  await open(snapshotOf({ reviewed, toReview: [prOf(80)], toReviewCount: 1 }))
  await showToReview()
  assert.equal(cards().length, 51)
  assert.equal(panel.find({ type: 'Collapsible' })?.props.title, 'Reviewed by you · 50 pull requests')
  await panel.post('prs.changed', snapshotOf({ toReview: [prOf(80)], toReviewCount: 1, updatedAt: NOW + 1 }))
  assert.equal(panel.find({ type: 'Collapsible' }), null)
})

test('a long title, repository and author are cut to the label limit', async () => {
  const fits = (text: string | undefined) => assert.ok(text?.endsWith('…') && new TextEncoder().encode(text).length <= 1024, text?.slice(0, 20))
  await open(snapshotOf({ toReview: [prOf(80, { title: '界'.repeat(400), repoName: 'R'.repeat(2_000), createdBy: { id: 'u-grace', name: 'G'.repeat(2_000) } })], toReviewCount: 1 }))
  await showToReview()
  fits(titleOf(cardOf(80)))
  fits(mutedLinesOf(80)[0])
  fits(panel.find({ type: 'Text', text: /^RRR/ })?.text)
})

test('To review groups its cards by repository in the linked project, apart from Reviewed by you', async () => {
  await open(
    snapshotOf({
      toReview: [
        prIn(80, WEB, WEB_API, { title: 'Api review' }),
        prIn(81, WEB, WEB_APP, { title: 'Web review' }),
        prIn(82, TOOLS, TOOLS_APP, { title: 'Tools review' }),
        prIn(83, WEB, WEB_APP, { title: 'Stuck web review', mergeStatus: 'conflicts' })
      ],
      toReviewCount: 4,
      reviewed: [prIn(90, WEB, WEB_APP, { title: 'Voted', reviewers: [myVote(10)] })]
    })
  )
  await showToReview()
  assert.deepEqual(outline(), [
    'fabrikam-api · 1 pull request',
    '  Api review',
    'web-app · 2 pull requests [1 needs you]',
    '  Stuck web review',
    '  Web review',
    'Reviewed by you · 1 pull request',
    '  web-app · you: Approved',
    '  Voted'
  ])
})

test('a To review card asked of my team names the team', async () => {
  const team = { ...reviewerOf('[Fabrikam Web]\\Web Team', 0), id: 't-web', isGroup: true }
  await open(snapshotOf({ toReview: [prOf(4110, { createdBy: grace, reviewers: [team] })], toReviewCount: 1, myTeams: ['T-WEB'] }))
  await showToReview()
  assert.deepEqual(mutedLinesOf(4110), ['by Grace Hopper · for Web Team'])
})

test('To review shows at most 50 pull requests and says how many there are in the linked project', async () => {
  const toReview = [
    ...Array.from({ length: 60 }, (_, index) => prOf(100 + index, { title: `Review ${index}` })),
    ...Array.from({ length: 15 }, (_, index) => prIn(200 + index, TOOLS, TOOLS_APP, { title: `Tools review ${index}` }))
  ]
  await open(snapshotOf({ toReview, toReviewCount: 75 }))
  assert.equal(reviewButton()?.text, 'To review · 60')
  await showToReview()
  assert.equal(cards().length, 50)
  assert.equal(ids()[0], 159, 'the newest come first')
  assert.equal(panel.find({ type: 'Text', text: 'Showing 50 of 60 pull requests.' })?.props.muted, true)
})

test('To review with nothing waiting shows its empty state', async () => {
  await open(mine(prOf(55)))
  assert.equal(reviewButton()?.text, 'To review')
  await showToReview()
  const empty = panel.find({ type: 'EmptyState' })
  assert.deepEqual(
    [empty?.label, empty?.props.description],
    ['Nothing to review', 'Pull requests that name you or one of your teams as a reviewer show up here until you vote.']
  )
  assert.equal(panel.find({ type: 'Collapsible' }), null)
  assert.deepEqual(cards(), [])
})

test('no pull requests of mine shows the empty state', async () => {
  await open(snapshotOf())
  const empty = panel.find({ type: 'EmptyState' })
  assert.equal(empty?.label, 'No open pull requests of yours')
  assert.equal(empty?.props.description, 'Pull requests you create, and open ones you pushed commits to, show up here.')
  assert.deepEqual(cards(), [])
})

test('a chosen repository with nothing in the shown view says Nothing here and points to All repos', async () => {
  await open(snapshotOf({ ...mine(prIn(55, WEB, WEB_APP)), toReview: [prIn(80, WEB, WEB_API, { title: 'Api review' })], toReviewCount: 1 }))
  const empty = () => [panel.find({ type: 'EmptyState' })?.label, panel.find({ type: 'EmptyState' })?.props.description]
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.deepEqual(empty(), ['Nothing here for fabrikam-api', CHOOSE_ALL])
  assert.deepEqual(cards(), [])

  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')
  await showToReview()
  assert.equal(reviewButton()?.text, 'To review')
  assert.deepEqual(empty(), ['Nothing here for web-app', CHOOSE_ALL])

  await panel.select({ type: 'Select', label: 'Repository' }, '*')
  assert.equal(reviewButton()?.text, 'To review · 1')
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api review'])
})

test('Mine shows at most 100 pull requests, needing attention first, and says how many there are', async () => {
  const prs = Array.from({ length: 200 }, (_, index) => prOf(300 + index, index === 7 ? { mergeStatus: 'conflicts' } : {}))
  await open(snapshotOf({ sets: [setOf(prs.slice(0, 120)), setOf(prs.slice(120))] }))
  assert.equal(cards().length, 100)
  assert.deepEqual(ids().slice(0, 3), [307, 499, 498])
  assert.equal(panel.find({ type: 'Text', text: 'Showing 100 of 200 pull requests.' })?.props.muted, true)
})

test('100 pull requests of mine show no cap note', async () => {
  await open(snapshotOf({ sets: [setOf(Array.from({ length: 100 }, (_, index) => prOf(300 + index)))] }))
  assert.equal(cards().length, 100)
  assert.equal(panel.find({ type: 'Text', text: /^Showing/ }), null)
})

test('cut lists keep their note under the sections, counted within the chosen repository', async () => {
  const sets = [
    setOf(Array.from({ length: 160 }, (_, index) => prIn(1000 + index, WEB, WEB_APP))),
    setOf(Array.from({ length: 5 }, (_, index) => prIn(2000 + index, WEB, WEB_API))),
    setOf(Array.from({ length: 5 }, (_, index) => prIn(3000 + index, TOOLS, TOOLS_APP)))
  ]
  const toReview = [
    ...Array.from({ length: 55 }, (_, index) => prIn(400 + index, WEB, WEB_APP)),
    ...Array.from({ length: 5 }, (_, index) => prIn(500 + index, WEB, WEB_API)),
    ...Array.from({ length: 5 }, (_, index) => prIn(600 + index, TOOLS, TOOLS_APP))
  ]
  await open(snapshotOf({ sets, toReview, toReviewCount: 75 }))
  const note = () => {
    const found = panel.find({ type: 'Text', text: /^Showing/ })
    if (!found) return null
    const texts = panel.findAll({ type: 'Text' }).map(text => text.path)
    const last = cards().at(-1)
    assert.ok(last && texts.indexOf(found.path) > texts.indexOf(metaOf(idOf(last)).path), 'the note sits under the cards')
    return found.text
  }
  assert.equal(note(), 'Showing 100 of 165 pull requests.')
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')
  assert.equal(note(), 'Showing 100 of 160 pull requests.')
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.equal(note(), null)

  await panel.select({ type: 'Select', label: 'Repository' }, '*')
  await showToReview()
  assert.equal(reviewButton()?.text, 'To review · 60')
  assert.equal(note(), 'Showing 50 of 60 pull requests.')
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')
  assert.equal(reviewButton()?.text, 'To review · 55')
  assert.equal(note(), 'Showing 50 of 55 pull requests.')
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.equal(note(), null)
})

test('only the selected tab is drawn, so the tabs never add up past the node limit', async () => {
  await open(mine(prOf(55, { title: 'Hidden title' })))
  const drawn = (text: string) => JSON.stringify(panel.tree()).includes(text)
  assert.equal(drawn('Hidden title'), true)
  await panel.select({ type: 'Tabs' }, 'wiki')
  assert.equal(drawn('Hidden title'), false)
  await panel.select({ type: 'Tabs' }, 'prs')
  assert.equal(drawn('Hidden title'), true)
})

test('cards are capped so the render stays within the node limit, with every chip, merged pull requests shown, actions open and every card ticked', async () => {
  const sets = Array.from({ length: 30 }, (_, index) =>
    setOf(
      Array.from({ length: 12 }, (_, row) => prIn(1000 + index * 100 + row, WEB, [WEB_APP, WEB_API][index % 2], row === 11 ? { ...maxChips, status: 'completed', closedAt: NOW } : maxChips)),
      { key: `contoso:${index}` }
    )
  )
  const toReview = Array.from({ length: 100 }, (_, index) => prOf(9000 + index, maxChips))
  const reviewed = Array.from({ length: 60 }, (_, index) => prOf(9500 + index, { ...maxChips, reviewers: [...(maxChips.reviewers ?? []), myVote(10)] }))
  await open(snapshotOf({ sets, toReview, toReviewCount: 100, reviewed }))
  for (const link of panel.findAll({ type: 'Link', text: /^\+ \d+ merged · show$/ })) await panel.press(link)
  const openAndTick = async () => {
    for (const card of cards()) {
      await panel.press(inside(card, { type: 'IconButton' }).filter(isMore)[0])
      await panel.toggle(tickOf(card))
    }
  }
  await openAndTick()
  assert.deepEqual(panel.errors, [])
  assert.equal(cards().length, 100)
  assert.equal(panel.findAll({ type: 'IconButton', label: 'Hide actions' }).length, 100)
  assert.equal(panel.find({ type: 'Text', text: 'Showing 100 of 360 pull requests.' })?.props.muted, true)
  assert.equal(barText(), '100 pull requests selected')
  withinLimits(5_000)
  await showToReview()
  await openAndTick()
  assert.deepEqual(panel.errors, [])
  assert.equal(cards().length, 100)
  assert.equal(panel.findAll({ type: 'IconButton', label: 'Hide actions' }).length, 100)
  assert.equal(barText(), '200 pull requests selected')
  withinLimits(5_000)
})

const OPEN_IN_ADO = { type: 'IconButton', label: 'Open in Azure DevOps' }

const labelsIn = (node: TreeSnapshot | string): unknown[] =>
  typeof node === 'string' ? [] : [...(typeof node.props?.label === 'string' ? [node.props.label] : []), ...(node.children ?? []).flatMap(labelsIn)]

function assertInReviewHeader(message: string): void {
  let header: TreeSnapshot | undefined
  walk(node => {
    if (node.type === 'Stack' && node.children?.some(child => typeof child !== 'string' && child.type === 'Heading')) header = node
    return true
  })
  assert.ok(header, 'the review header is drawn')
  const [top, ...rest] = header.children ?? []
  assert.ok(labelsIn(top).includes(OPEN_IN_ADO.label), 'Open in Azure DevOps is in the header row')
  const kindOf = (node: TreeSnapshot | string) => (typeof node === 'string' ? node : node.type === 'Callout' ? `Callout: ${textOf(node)}` : node.type)
  assert.deepEqual(rest.slice(0, 4).map(kindOf), ['Heading', 'Text', 'Text', `Callout: ${message}`], 'the notice is the first thing after the header lines')
}

async function pressReview(answer: unknown) {
  const pr = prOf(80, { title: 'Cache the lookups' })
  const host = await open(snapshotOf({ toReview: [pr], toReviewCount: 1 }), { 'reviews.open': input => reviewOf({ key: input, pr }) })
  host.respond('shell.openExternal', answer)
  await showToReview()
  await openCardTitled(panel, 'Cache the lookups')
  await panel.press(OPEN_IN_ADO)
  return host
}

test('a link Orca refuses to open shows the error message and the next press clears it', async () => {
  const host = await pressReview(() => {
    throw hostError('action_failed', 'Orca could not open the link.')
  })
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'danger')
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Orca could not open the link.')
  assertInReviewHeader('Orca could not open the link.')
  host.respond('shell.openExternal', { opened: true })
  await panel.press(OPEN_IN_ADO)
  assert.equal(panel.find({ type: 'Callout' }), null)
  assert.equal(host.callsOf('shell.openExternal').length, 2)
  assert.deepEqual(host.callsOf('shell.openExternal')[0], { url: prOf(80).url })
})

test('a link Orca could not ask about shows a fixed message', async () => {
  await pressReview({ opened: false, reason: 'consent-unavailable' })
  assert.equal(panel.find({ type: 'Callout' })?.props.tone, 'danger')
  assert.equal(panel.find({ type: 'Callout' })?.text, OPEN_UNAVAILABLE)
  assertInReviewHeader(OPEN_UNAVAILABLE)
})

test('a link the person declined to open stays silent', async () => {
  const host = await pressReview({ opened: false, reason: 'cancelled' })
  assert.equal(panel.find({ type: 'Callout' }), null)
  assert.equal(host.callsOf('shell.openExternal').length, 1)
})

test('To review stays chosen when the tab is left and shown again', async () => {
  await open(snapshotOf({ toReview: [prOf(80, { title: 'Cache the lookups' })], toReviewCount: 1 }))
  await showToReview()
  assert.deepEqual(titles(), ['Cache the lookups'])
  await panel.select({ type: 'Tabs' }, 'wiki')
  await panel.select({ type: 'Tabs' }, 'prs')
  assert.deepEqual(titles(), ['Cache the lookups'])
  assert.deepEqual(views(), ['ghost', 'outline'])
})

test('visibility changes call ui.visibility with surface prs', async () => {
  const host = await open(input => snapshotOf({ org: input.org }), {}, { orgs: [org('contoso'), org('fabrikam')] })
  const calls = () => inputsTo(host, 'ui.visibility').filter(input => (input as { surface: string }).surface === 'prs')
  assert.deepEqual(calls(), [{ surface: 'prs', org: 'contoso', visible: true }])

  await panel.rerender()
  assert.equal(calls().length, 1)

  await panel.setVisible(false)
  await panel.setVisible(false)
  assert.deepEqual(calls().slice(1), [{ surface: 'prs', org: 'contoso', visible: false }])

  await panel.setVisible(true)
  await panel.select({ type: 'Tabs' }, 'wiki')
  await panel.select({ type: 'Tabs' }, 'prs')
  assert.deepEqual(calls().slice(2), [
    { surface: 'prs', org: 'contoso', visible: true },
    { surface: 'prs', org: 'contoso', visible: false },
    { surface: 'prs', org: 'contoso', visible: true }
  ])

  await switchOrg(panel, 'fabrikam')
  assert.deepEqual(calls().slice(5), [
    { surface: 'prs', org: 'contoso', visible: false },
    { surface: 'prs', org: 'fabrikam', visible: true }
  ])
})

test('a panel that starts hidden loads and reports nothing until it is shown', async () => {
  const host = await open(mine(prOf(55, { title: 'Late' })), {}, { visible: false })
  assert.deepEqual(requestsTo(host, 'ui.visibility'), [])
  assert.deepEqual(requestsTo(host, 'prs.snapshot'), [])
  await panel.setVisible(true)
  assert.deepEqual(inputsTo(host, 'ui.visibility'), [{ surface: 'prs', org: 'contoso', visible: true }])
  assert.deepEqual(titles(), ['Late'])
})

test('the snapshot waits for the PRs tab and is asked for once', async () => {
  const host = await open(mine(prOf(55)), {}, { tab: 'wiki' })
  assert.deepEqual(requestsTo(host, 'prs.snapshot'), [])
  await panel.select({ type: 'Tabs' }, 'prs')
  assert.deepEqual(inputsTo(host, 'prs.snapshot'), [{ org: 'contoso' }])
  await panel.select({ type: 'Tabs' }, 'wiki')
  await panel.select({ type: 'Tabs' }, 'prs')
  assert.equal(requestsTo(host, 'prs.snapshot').length, 1)
  assert.deepEqual(titles(), ['Change 55'])
})

test('settings hide the PRs surface and closing the panel does too', async () => {
  const host = await open(snapshotOf(), { 'ado.projects': [], 'ado.teams': [] })
  await panel.press({ label: 'Azure DevOps settings' })
  assert.deepEqual(inputsTo(host, 'ui.visibility'), [
    { surface: 'prs', org: 'contoso', visible: true },
    { surface: 'prs', org: 'contoso', visible: false }
  ])
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.equal(inputsTo(host, 'ui.visibility').length, 3)
  await panel.unmount()
  assert.deepEqual(inputsTo(host, 'ui.visibility').slice(3), [{ surface: 'prs', org: 'contoso', visible: false }])
})

test("switching organization loads that org and drops the other one's results and open actions", async () => {
  const host = await open(
    input =>
      snapshotOf({
        ...mine(prOf(55, { title: `${input.org} change` })),
        org: input.org,
        toReview: [prOf(input.org === 'contoso' ? 80 : 95)],
        toReviewCount: 1
      }),
    { 'prs.approve': { results: [{ prId: 55, ok: true, message: 'Approved.' }] } },
    { orgs: [org('contoso'), org('fabrikam')] }
  )
  await showActions(55)
  await pressIn(55, 'Approve')
  assert.equal(resultLines().length, 1)
  await showToReview()
  assert.deepEqual(views(), ['ghost', 'outline'])
  await switchOrg(panel, 'fabrikam')
  assert.deepEqual(views(), ['outline', 'ghost'])
  assert.deepEqual(titles(), ['fabrikam change'])
  assert.equal(panel.find({ type: 'Callout' }), null)
  assert.deepEqual(actionsOf(55), [])
  assert.deepEqual(inputsTo(host, 'prs.snapshot'), [{ org: 'contoso' }, { org: 'fabrikam' }])
  await switchOrg(panel, 'contoso')
  assert.deepEqual(views(), ['ghost', 'outline'])
  await panel.press({ type: 'Button', text: 'Mine' })
  assert.deepEqual(titles(), ['contoso change'])
  assert.equal(resultLines().length, 0)
})

test('Mine and To review switch the list, both by repository, and the choice and repository are remembered', async () => {
  const toReview = [
    ...[1, 2, 3].map(n => prIn(100 + n, TOOLS, TOOLS_APP, { title: `Tools review ${n}` })),
    ...[1, 2].map(n => prIn(110 + n, WEB, WEB_APP, { title: `Web review ${n}` })),
    ...[1, 2].map(n => prIn(120 + n, WEB, WEB_API, { title: `Api review ${n}` }))
  ]
  const reviewed = [
    prIn(130, WEB, WEB_API, { title: 'Voted on the API', reviewers: [myVote(10)] }),
    prIn(131, WEB, WEB_APP, { title: 'Voted on the app', reviewers: [myVote(-5)] }),
    prIn(132, TOOLS, TOOLS_APP, { title: 'Voted on the tools', reviewers: [myVote(-5)] })
  ]
  const sets = [setOf([prIn(55, WEB, WEB_APP, { title: 'Web change' })]), setOf([prIn(56, WEB, WEB_API, { title: 'Api change' })]), setOf([prIn(60, TOOLS, TOOLS_APP)])]
  await open(snapshotOf({ sets, toReview, toReviewCount: 7, reviewed }))
  assert.deepEqual(views(), ['outline', 'ghost'])
  assert.equal(reviewButton()?.text, 'To review · 4')
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api change', 'web-app · 1 pull request', '  Web change'])

  await showToReview()
  assert.deepEqual(views(), ['ghost', 'outline'])
  assert.deepEqual(outline(), [
    'fabrikam-api · 2 pull requests',
    '  Api review 2',
    '  Api review 1',
    'web-app · 2 pull requests',
    '  Web review 2',
    '  Web review 1',
    'Reviewed by you · 2 pull requests',
    '  fabrikam-api · you: Approved',
    '  Voted on the API',
    '  web-app · you: Waiting for author',
    '  Voted on the app'
  ])
  assert.deepEqual(panel.persisted.plugin.prsPrefs, { contoso: { view: 'review' } })

  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.equal(reviewButton()?.text, 'To review · 2')
  assert.deepEqual(outline(), ['fabrikam-api · 2 pull requests', '  Api review 2', '  Api review 1', 'Reviewed by you · 1 pull request', '  fabrikam-api · you: Approved', '  Voted on the API'])

  await panel.press({ type: 'Button', text: 'Mine' })
  assert.deepEqual(views(), ['outline', 'ghost'])
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api change'])
  assert.deepEqual(panel.persisted.plugin.prsPrefs, { contoso: { view: 'mine', repo: 'repo-api' } })
})

test('the repository picker comes from my pull requests, To review and Reviewed by you in the linked project whatever the view, and filters the shown view', async () => {
  await open(
    snapshotOf({
      ...mine(prIn(55, WEB, WEB_APP, { title: 'Web change' })),
      toReview: [prIn(80, WEB, WEB_API, { title: 'Api review' }), prIn(81, WEB, WEB_APP, { title: 'Web review' })],
      toReviewCount: 2,
      reviewed: [
        prIn(90, BOARDS, BOARDS_APP, { title: 'Boards vote', reviewers: [myVote(10)] }),
        prIn(91, WEB, { repoId: 'repo-docs', repoName: 'docs' }, { title: 'Docs vote', reviewers: [myVote(10)] })
      ]
    })
  )
  const options = (select: TestElement | null) => ((select?.props.options as { value: string; label: string }[] | undefined) ?? []).map(option => [option.value, option.label])
  const repos = [
    ['*', 'All repos'],
    ['repo-docs', 'docs'],
    ['repo-api', 'fabrikam-api'],
    ['repo-web', 'web-app']
  ]
  assert.equal(projectSelect(), null)
  assert.deepEqual(options(repoSelect()), repos)
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  assert.deepEqual(panel.find({ type: 'EmptyState' })?.label, 'Nothing here for fabrikam-api')
  await showToReview()
  assert.deepEqual(options(repoSelect()), repos)
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api review'])
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')
  assert.deepEqual(outline(), ['web-app · 1 pull request', '  Web review'])
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-docs')
  assert.deepEqual(outline(), ['Reviewed by you · 1 pull request', '  docs · you: Approved', '  Docs vote'])
})

test('the chosen view and repository survive a reload, per organisation', async () => {
  const orgs = [org('contoso'), org('fabrikam')]
  const data = everywhere({
    sets: [setOf([prIn(55, WEB, WEB_APP, { title: 'Web change' })]), setOf([prIn(56, WEB, WEB_API, { title: 'Api change' })]), setOf([prIn(60, TOOLS, TOOLS_APP)])],
    toReview: [prIn(80, WEB, WEB_API, { title: 'Api review' }), prIn(81, WEB, WEB_APP, { title: 'Web review' }), prIn(82, TOOLS, TOOLS_APP, { title: 'Tools review' })],
    toReviewCount: 3
  })
  await open(data, {}, { orgs })
  await showToReview()
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-api')
  const apiOnly = ['fabrikam-api · 1 pull request', '  Api review']
  assert.deepEqual(outline(), apiOnly)

  const reloaded = await reloadPanel(panel, orgs, { 'prs.snapshot': data })
  panel = reloaded.panel
  assert.deepEqual(views(), ['ghost', 'outline'])
  assert.equal(repoSelect()?.props.value, 'repo-api')
  assert.deepEqual(outline(), apiOnly)

  await switchOrg(panel, 'fabrikam')
  assert.deepEqual(views(), ['outline', 'ghost'])
  assert.equal(repoSelect()?.props.value, '*')
  assert.deepEqual(titles(), ['Api change', 'Web change'])
  await panel.select({ type: 'Select', label: 'Repository' }, 'repo-web')

  await switchOrg(panel, 'contoso')
  assert.deepEqual(views(), ['ghost', 'outline'])
  assert.equal(repoSelect()?.props.value, 'repo-api')
  assert.deepEqual(panel.persisted.plugin.prsPrefs, {
    contoso: { view: 'review', repo: 'repo-api' },
    fabrikam: { repo: 'repo-web' }
  })
})

test('a remembered repository with nothing in it now shows All repos', async () => {
  const remembered = { contoso: { repo: 'repo-gone', view: 'mine' } }
  await open(mine(prIn(55, WEB, WEB_APP, { title: 'Web change' }), prIn(56, WEB, WEB_API, { title: 'Api change' }), prIn(60, TOOLS, TOOLS_APP)), {}, { prefs: remembered })
  assert.equal(repoSelect()?.props.value, '*')
  assert.deepEqual(outline(), ['fabrikam-api · 1 pull request', '  Api change', 'web-app · 1 pull request', '  Web change'])
  assert.equal(panel.find({ type: 'EmptyState' }), null)
  assert.deepEqual(panel.persisted.plugin.prsPrefs, remembered)

  await panel.post(
    'prs.changed',
    snapshotOf({
      ...mine(prIn(55, WEB, WEB_APP, { title: 'Web change' }), prIn(61, WEB, { repoId: 'repo-gone', repoName: 'legacy-app' }, { title: 'Legacy change' })),
      toReview: [prIn(62, WEB, { repoId: 'repo-other', repoName: 'legacy-api' })],
      toReviewCount: 1,
      updatedAt: NOW + 1
    })
  )
  assert.equal(repoSelect()?.props.value, 'repo-gone')
  assert.deepEqual(outline(), ['legacy-app · 1 pull request', '  Legacy change'])
})

test('Collapse all and Expand all close and open every repository section and Reviewed by you, in both views', async () => {
  await open(
    snapshotOf({
      ...mine(prIn(55, WEB, WEB_APP), prIn(56, WEB, WEB_API), prIn(60, TOOLS, TOOLS_APP)),
      toReview: [prIn(80, WEB, WEB_APP), prIn(82, TOOLS, TOOLS_APP)],
      toReviewCount: 2,
      reviewed: [prIn(90, WEB, WEB_APP, { reviewers: [myVote(10)] })]
    })
  )
  assert.deepEqual(foldStates(), [
    ['fabrikam-api', true],
    ['web-app', true]
  ])
  await panel.press({ type: 'IconButton', label: 'Collapse all' })
  assert.deepEqual(foldStates(), [
    ['fabrikam-api', false],
    ['web-app', false]
  ])
  assert.deepEqual(cards(), [])
  await panel.press({ type: 'IconButton', label: 'Expand web-app' })
  assert.deepEqual(foldStates(), [
    ['fabrikam-api', false],
    ['web-app', true]
  ])
  assert.deepEqual(ids(), [55])

  await showToReview()
  assert.deepEqual(foldStates(), [
    ['web-app', false],
    ['Reviewed by you · 1 pull request', false]
  ])
  await panel.press({ type: 'IconButton', label: 'Expand all' })
  assert.deepEqual(foldStates(), [
    ['web-app', true],
    ['Reviewed by you · 1 pull request', true]
  ])
  assert.deepEqual(ids(), [80, 90])
  await panel.press({ type: 'Button', text: 'Mine' })
  assert.deepEqual(ids(), [56, 55])
})

test("the large fixture, with every merged pull request shown and To review full, stays within Orca's limits in both views", async () => {
  const fixture = largeSets()
  const linked = (pr: PrSummary): PrSummary => (pr.projectId === WEB.projectId ? pr : { ...pr, ...WEB })
  const snapshot: PrSnapshot = {
    ...fixture,
    sets: fixture.sets.map(set => ({ ...set, prs: set.prs.map(linked) })),
    toReview: fixture.toReview.map(linked),
    reviewed: fixture.reviewed.map(linked)
  }
  const prs = snapshot.sets.flatMap(set => set.prs)
  assert.equal(prs.length, 50)
  assert.equal(new Set(prs.map(pr => pr.repoId)).size, 5)
  await open(snapshot)
  for (const link of panel.findAll({ type: 'Link', text: /^\+ \d+ merged · show$/ })) await panel.press(link)
  assert.deepEqual(panel.errors, [])
  assert.equal(cards().length, 50)
  assert.equal(foldStates().length, 5)
  withinLimits()

  await showToReview()
  assert.equal(cards().length, 100)
  assert.ok(foldStates().every(([, open]) => open))
  withinLimits()
})

const DOCS = { repoId: 'repo-docs', repoName: 'Docs' }

test('a starred repository moves to the top of Mine and To review, in star order, and is remembered per project', async () => {
  await open(
    snapshotOf({
      ...mine(prIn(55, WEB, WEB_APP), prIn(56, WEB, WEB_API), prIn(57, WEB, DOCS)),
      toReview: [prIn(80, WEB, WEB_APP), prIn(81, WEB, DOCS)],
      toReviewCount: 2,
      reviewed: [prIn(90, WEB, DOCS, { title: 'Voted docs', reviewers: [myVote(10)] }), prIn(91, WEB, WEB_APP, { title: 'Voted web', reviewers: [myVote(10)] })]
    })
  )
  const headers = () => outline().filter(line => !line.startsWith('  '))
  assert.deepEqual(headers(), ['Docs · 1 pull request', 'fabrikam-api · 1 pull request', 'web-app · 1 pull request'])
  const star = panel.find({ type: 'IconButton', label: 'Star web-app to keep it at the top' })
  assert.deepEqual([star?.props.icon, star?.props.variant], ['star', 'ghost'])
  assert.equal(panel.find({ type: 'Button', text: '↑' }), null, 'no move buttons before anything is starred')

  await panel.press({ type: 'IconButton', label: 'Star web-app to keep it at the top' })
  await panel.press({ type: 'IconButton', label: 'Star fabrikam-api to keep it at the top' })
  assert.deepEqual(headers(), ['web-app · 1 pull request', 'fabrikam-api · 1 pull request', 'Docs · 1 pull request'])
  assert.equal(panel.find({ type: 'IconButton', label: 'Unstar web-app' })?.props.variant, 'solid')
  assert.deepEqual(
    panel.findAll({ type: 'Button', text: '↑' }).map(button => button.props.disabled),
    [true, false],
    'the first starred repository cannot move up'
  )
  assert.deepEqual(panel.persisted.plugin.prsPrefs, { contoso: { starredRepos: { 'proj-web': ['repo-web', 'repo-api'] } } })

  await panel.press({ type: 'Button', text: '↓' })
  assert.deepEqual(headers(), ['fabrikam-api · 1 pull request', 'web-app · 1 pull request', 'Docs · 1 pull request'])

  await panel.press({ type: 'Button', text: 'To review · 2' })
  assert.deepEqual(outline(), [
    'web-app · 1 pull request',
    '  Change 80',
    'Docs · 1 pull request',
    '  Change 81',
    'Reviewed by you · 2 pull requests',
    '  web-app · you: Approved',
    '  Voted web',
    '  Docs · you: Approved',
    '  Voted docs'
  ])

  await panel.press({ type: 'IconButton', label: 'Unstar web-app' })
  assert.deepEqual(panel.persisted.plugin.prsPrefs.contoso.starredRepos, { 'proj-web': ['repo-api'] })
})

test('stars survive a reload, and a remembered entry without stars or with broken ones still loads', async () => {
  await open(mine(prIn(55, WEB, WEB_APP), prIn(57, WEB, DOCS)), {}, { prefs: { contoso: { view: 'mine', repo: null } } })
  assert.deepEqual(outline().filter(line => !line.startsWith('  ')), ['Docs · 1 pull request', 'web-app · 1 pull request'])
  await panel.press({ type: 'IconButton', label: 'Star web-app to keep it at the top' })
  assert.deepEqual(panel.persisted.plugin.prsPrefs, { contoso: { view: 'mine', repo: null, starredRepos: { 'proj-web': ['repo-web'] } } })

  const saved = panel.persisted.plugin.prsPrefs as Record<string, unknown>
  await closeCleanly(panel)
  await open(mine(prIn(55, WEB, WEB_APP), prIn(57, WEB, DOCS)), {}, { prefs: saved })
  assert.deepEqual(outline().filter(line => !line.startsWith('  ')), ['web-app · 1 pull request', 'Docs · 1 pull request'])

  await closeCleanly(panel)
  await open(mine(prIn(55, WEB, WEB_APP), prIn(57, WEB, DOCS)), {}, { prefs: { contoso: { view: 'mine', starredRepos: { 'proj-web': [42, 'repo-web', 'repo-web'] } } } })
  assert.deepEqual(outline().filter(line => !line.startsWith('  ')), ['web-app · 1 pull request', 'Docs · 1 pull request'])
  await closeCleanly(panel)
  await open(mine(prIn(55, WEB, WEB_APP), prIn(57, WEB, DOCS)), {}, { prefs: { contoso: { view: 'mine', starredRepos: 'nonsense' } } })
  assert.deepEqual(outline().filter(line => !line.startsWith('  ')), ['Docs · 1 pull request', 'web-app · 1 pull request'])
})

test('a project with the most starred repositories keeps them when another is starred', async () => {
  const full = Array.from({ length: 50 }, (_, index) => `repo-gone-${index}`)
  await open(mine(prIn(55, WEB, WEB_APP)), {}, { prefs: { contoso: { starredRepos: { 'proj-web': full } } } })
  await panel.press({ type: 'IconButton', label: 'Star web-app to keep it at the top' })
  assert.deepEqual(panel.persisted.plugin.prsPrefs, { contoso: { starredRepos: { 'proj-web': full } } })
})

test('a bulk result with many failures lists the first 5 in the bar, and a bulk error shows only in the bar', async () => {
  const prs = Array.from({ length: 8 }, (_, index) => prOf(60 + index))
  const results = prs.map(pr => ({ prId: pr.prId, ok: false, message: 'Refused.' }))
  await open(mine(...prs), { 'prs.approve': { results } })
  for (const pr of prs) await tick(pr.prId)
  await panel.press(inBar({ type: 'Button', text: 'Approve' })[0] as TestElement)
  assert.ok(inBar({ type: 'Text', text: 'Done for 0 of 8.' })[0])
  assert.equal(barResults().length, 5)
  assert.ok(inBar({ type: 'Text', text: '3 more; each card shows its own.' })[0])

  await closeCleanly(panel)
  await open(mine(prOf(55), prOf(56)), { 'prs.approve': () => Promise.reject(hostError('action_failed', 'Azure DevOps is unreachable.')) })
  await tick(55)
  await tick(56)
  await panel.press(inBar({ type: 'Button', text: 'Approve' })[0] as TestElement)
  assert.equal(inBar({ type: 'Callout' })[0]?.text, 'Azure DevOps is unreachable.')
  assert.deepEqual([inside(cardOf(55), { type: 'Callout' }).length, inside(cardOf(56), { type: 'Callout' }).length], [0, 0])
})

test('ticks on To review show the bar on Mine even when Mine is empty', async () => {
  await open(snapshotOf({ toReview: [prOf(80)], toReviewCount: 1 }))
  await showToReview()
  await tick(80)
  await panel.press({ type: 'Button', text: 'Mine' })
  assert.equal(barText(), '1 pull request selected')
  assert.ok(panel.find({ type: 'EmptyState' }))
})

test("a card action after a bulk action clears only that card's result", async () => {
  await open(mine(prOf(55), prOf(57)), {
    'prs.approve': { results: [{ prId: 55, ok: true, message: 'Approved.' }, { prId: 57, ok: false, message: 'Refused.' }] },
    'prs.copy': { copied: true }
  })
  await tick(55)
  await tick(57)
  await panel.press(inBar({ type: 'Button', text: 'Approve' })[0] as TestElement)
  await showActions(57)
  await pressIn(57, 'Copy link')
  assert.deepEqual(resultsOf(55), [['Pull Request 55: Approved.', 'success']])
  assert.deepEqual(resultsOf(57), [['Pull Request 57: Copied the link.', 'success']])
})

test('the search narrows the list by title, id, repository, branch or author, and says when nothing matches', async () => {
  await open(
    mine(
      prOf(55, { title: 'Fix the sign-in redirect', source: 'feature/login' }),
      prOf(56, { title: 'Cache the lookups', createdBy: { id: 'u-hedy', name: 'Hedy Lamarr' } }),
      prOf(58, { title: 'Add the health endpoint' })
    )
  )
  const ids = () => panel.findAll({ type: 'Checkbox', label: TICK }).map(tick => String(tick.label))
  assert.deepEqual(ids().sort(), ['!55', '!56', '!58'])
  const search = { type: 'Input', label: 'Search pull requests' } as const
  await panel.type(search, 'sign-in', { replace: true })
  assert.deepEqual(ids(), ['!55'])
  await panel.type(search, 'lamarr', { replace: true })
  assert.deepEqual(ids(), ['!56'])
  await panel.type(search, '!58', { replace: true })
  assert.deepEqual(ids(), ['!58'])
  await panel.type(search, 'login fix', { replace: true })
  assert.deepEqual(ids(), ['!55'])
  await panel.type(search, 'nothing like it', { replace: true })
  assert.deepEqual(ids(), [])
  assert.ok(panel.find({ type: 'Text', text: 'No pull requests match “nothing like it”.' }))
  await panel.type(search, '', { replace: true })
  assert.equal(ids().length, 3)
})
