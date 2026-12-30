import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mountWorker, test } from 'orca/testing'
import type { ActionTarget } from '../../src/shared/actions'
import type { Handback, PrDraft } from '../../src/shared/handback'
import type { ReviewResult } from '../../src/shared/reviews'
import type { AdoHttp, AdoRequest } from '../ado/http'
import type { RawPullRequest } from '../ado/pullrequests'
import { HANDBACK_CHANGED, NOTHING_CHOSEN, prCreated, prOfRepo, prRepoNotFound, prsCreated, prsPartly, pushFirst, reviewPartly, reviewPublished } from '../messages'
import { memoryStore } from '../test-support'
import type { WorkspaceEntry } from '../workspace/focused'
import { createHandbacks, type NewHandback } from './handback'
import { registerHandbackHandlers, type HandbackDeps } from './handback-handlers'

const T0 = Date.parse('2026-12-14T09:00:00Z')
const PR: ActionTarget = { kind: 'pullRequest', org: 'contoso', projectId: 'proj-1', repoId: 'repo-1', prId: 77 }
const ITEM = { kind: 'workItem', org: 'contoso', id: 1204 } as const satisfies ActionTarget
const BRANCH = 'feature/1204-search'
const REVIEW_DIR = '.orca-ado/context/review-pr-77'
const IMPLEMENT_DIR = '.orca-ado/context/implement-1204'
const WALK_DIR = '.orca-ado/context/walkthrough-pr-77'

function rawPr(over: Partial<RawPullRequest>): RawPullRequest {
  return {
    pullRequestId: 88,
    status: 'active',
    title: 'Search',
    sourceRefName: `refs/heads/${BRANCH}`,
    targetRefName: 'refs/heads/main',
    createdBy: { id: 'me', displayName: 'Ada' },
    creationDate: new Date(T0).toISOString(),
    repository: { id: 'repo-1', name: 'web-app', project: { id: 'proj-1', name: 'Fabrikam Web' } },
    ...over
  }
}

async function setup(run: (desk: Awaited<ReturnType<typeof deskOf>>) => Promise<void>): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-handback-')))
  try {
    await run(await deskOf(dir))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function deskOf(dir: string) {
  const workspace: WorkspaceEntry = { id: 'ws-1', kind: 'worktree', name: BRANCH, path: path.join(dir, 'ws'), branch: `refs/heads/${BRANCH}`, hostId: null }
  const api: WorkspaceEntry = { id: 'ws-api', kind: 'worktree', name: `api-${BRANCH}`, path: path.join(dir, 'api'), branch: `refs/heads/${BRANCH}`, hostId: null }
  const linked: string[] = []
  const failing = new Set<string>()
  await fs.mkdir(path.join(workspace.path, REVIEW_DIR), { recursive: true })
  await fs.mkdir(path.join(workspace.path, IMPLEMENT_DIR), { recursive: true })
  const handbacks = await createHandbacks(memoryStore().store, () => T0)
  const base = { workspaceId: workspace.id, workspaceName: workspace.name, workspacePath: workspace.path, startedAt: T0 }
  const review: NewHandback = { ...base, target: PR, actionTitle: 'Review', output: 'reviewComments', contextDir: REVIEW_DIR }
  const draft: NewHandback = { ...base, target: { ...ITEM, repo: 'contoso/fabrikam web/web-app' }, actionTitle: 'Implement', output: 'pullRequestDraft', contextDir: IMPLEMENT_DIR }
  await handbacks.record(review)
  await handbacks.record(draft)

  const comments: { input: Record<string, unknown>; orGeneral?: boolean }[] = []
  const walked: { id: string; status: string }[] = []
  const notes: { title: string; body: string }[] = []
  const requests: AdoRequest[] = []
  const pushed = new Set(['main'])
  const http: AdoHttp = {
    json: async <T>(req: AdoRequest) => {
      requests.push(req)
      const answer = (data: unknown) => ({ data: data as T, headers: new Headers() })
      if (req.path === '/_apis/git/repositories/web-app') return answer({ id: 'repo-1', project: { id: 'proj-1' }, defaultBranch: 'refs/heads/main' })
      if (req.path === '/_apis/git/repositories/api') return answer({ id: 'repo-2', project: { id: 'proj-1' }, defaultBranch: 'refs/heads/develop' })
      if (req.path === '/_apis/git/repositories/repo-1/refs' || req.path === '/_apis/git/repositories/repo-2/refs') {
        const names = [...pushed].map(name => `refs/heads/${name}`).filter(name => name.startsWith(`refs/${req.query?.filter}`))
        return answer({ value: [...names, `refs/${req.query?.filter}-old`].map(name => ({ name })) })
      }
      if (req.method === 'POST' && failing.has(req.path)) throw new Error('Azure DevOps said no.')
      if (req.method === 'POST' && req.path === '/_apis/git/repositories/repo-1/pullrequests') return answer(rawPr({}))
      if (req.method === 'POST' && req.path === '/_apis/git/repositories/repo-2/pullrequests')
        return answer(rawPr({ pullRequestId: 89, repository: { id: 'repo-2', name: 'api', project: { id: 'proj-1', name: 'Fabrikam Web' } } }))
      if (req.method === 'PATCH') return answer({})
      throw new Error(`unexpected ${req.method ?? 'GET'} ${req.path}`)
    }
  }
  const deps: HandbackDeps = {
    handbacks,
    fs,
    call: async method => {
      if (method === 'workspace.list') return { workspaces: [workspace, api] }
      throw new Error(`unexpected ${method}`)
    },
    http,
    comment: async (input, options) => {
      comments.push({ input: { ...input }, orGeneral: options.orGeneral })
      if (input.text === 'boom') return { ok: false, message: 'Azure DevOps said no.' } satisfies ReviewResult
      return input.path === '/gone.ts' ? { ok: true, message: 'general', warn: true } : { ok: true, message: 'posted' }
    },
    remoteSets: async folder => ({ ado: [{ remote: 'origin', org: 'contoso', project: 'Fabrikam Web', repo: folder === api.path ? 'api' : 'web-app' }], other: null }),
    links: { siblings: () => linked },
    notify: async note => void notes.push(note),
    log: () => {},
    walkthroughDone: async (record, state) => void walked.push({ id: record.id, status: state.status })
  }
  const w = await mountWorker({ default: orca => registerHandbackHandlers(orca, deps) })
  const write = (folder: string, data: unknown) => fs.writeFile(path.join(workspace.path, folder, 'output.json'), typeof data === 'string' ? data : JSON.stringify(data))
  const files = (folder: string) => fs.readdir(path.join(workspace.path, folder)).then(names => names.sort())
  const list = (target: ActionTarget): Promise<Handback[]> => w.request('actions.handbacks', { target })
  const done = () => w.emit('agent.status.changed', { workspaceId: workspace.id, paneKey: 'p', state: 'done', receivedAt: T0 })
  return { w, write, files, list, done, comments, notes, requests, pushed, linked, failing, handbacks, base, walked }
}

test("a draft is waited for, offered once the agent writes it, and its agent finishing notifies once", () =>
  setup(async ({ w, write, list, done, notes }) => {
    const [waiting] = await list(PR)
    assert.deepEqual([waiting.actionTitle, waiting.workspace, waiting.state], ['Review', { id: 'ws-1', name: BRANCH }, { status: 'waiting' }])

    await write(REVIEW_DIR, '{ nope')
    assert.deepEqual((await list(PR))[0].state, { status: 'invalid', message: "output.json isn't valid JSON." })

    await write(REVIEW_DIR, { summary: 'Fine.', vote: 'approve' })
    await done()
    await done()
    assert.deepEqual(notes.map(note => note.title), ['Review: draft ready'], 'a draft is announced once')
    assert.ok(w.posts.some(post => post.event === 'actions.handbackChanged'))
    const [ready] = await list(PR)
    assert.ok(ready.state.status === 'ready')
    assert.deepEqual(ready.state.draft, { kind: 'reviewComments', summary: 'Fine.', vote: 'approve', comments: [] })
  }))

test('publishing posts what was chosen, comments off the diff on the whole pull request, and resumes after a failure', () =>
  setup(async ({ w, write, files, list, comments }) => {
    await write(REVIEW_DIR, {
      summary: 'Overall fine.',
      comments: [{ file: 'src/a.ts', line: 3, text: 'Rename.' }, { file: '/gone.ts', line: 9, text: 'Moved?' }, { text: 'Thanks.' }]
    })
    const [handback] = await list(PR)
    assert.ok(handback.state.status === 'ready')
    const { hash } = handback.state
    const publish = (summary: string | null, chosen: { index: number; text: string }[], at = hash) =>
      w.request('actions.publishReview', { target: PR, id: handback.id, hash: at, summary, comments: chosen })

    assert.deepEqual(await publish(null, [], 'stale'), { status: 'refused', message: HANDBACK_CHANGED })
    assert.deepEqual(await publish(null, []), { status: 'refused', message: NOTHING_CHOSEN })
    const first = await publish('Overall fine.', [{ index: 0, text: 'Rename it.' }, { index: 1, text: 'boom' }, { index: 2, text: 'Thanks.' }])
    assert.deepEqual(first, { status: 'partial', message: reviewPartly(2, 4, 'Azure DevOps said no.') })
    assert.deepEqual(comments[1], {
      input: { org: 'contoso', projectId: 'proj-1', repoId: 'repo-1', prId: 77, text: 'Rename it.', path: '/src/a.ts', line: 3, side: undefined },
      orGeneral: true
    })
    assert.equal((await list(PR))[0].state.status, 'ready', 'a partly published draft is still offered')

    const second = await publish('Overall fine.', [{ index: 0, text: 'Rename it.' }, { index: 1, text: 'Moved?' }, { index: 2, text: 'Thanks.' }])
    assert.deepEqual(second, { status: 'done', message: reviewPublished(4, 1) })
    assert.deepEqual(comments.map(each => each.input.text), ['Overall fine.', 'Rename it.', 'boom', 'Moved?', 'Thanks.'], 'what was posted is not posted again')
    assert.deepEqual(await files(REVIEW_DIR), ['output.published.json'])
    assert.deepEqual(await list(PR), [])
  }))

test('a pull request is created from the pushed branch into the default one, linking the work item', () =>
  setup(async ({ w, write, files, list, requests, pushed }) => {
    await write(IMPLEMENT_DIR, { title: 'Add search filters', description: 'Adds filters.', workItems: [9, 1204] })
    const [handback] = await list(ITEM)
    assert.ok(handback.state.status === 'ready')
    assert.deepEqual(handback.places, [{ repo: 'web-app', workspace: BRANCH, defaultTarget: 'main', created: null }], "the repository's default branch when the draft names none")
    const [spec] = (handback.state.draft as PrDraft).pullRequests
    const create = () => w.request('actions.createPr', {
      target: ITEM,
      id: handback.id,
      hash: handback.state.status === 'ready' ? handback.state.hash : '',
      pullRequests: [{ index: 0, title: spec.title, description: spec.description, targetBranch: 'main', draft: true }]
    })

    assert.deepEqual(await create(), { status: 'refused', message: pushFirst(BRANCH) }, 'a prefix match is not the branch')
    pushed.add(BRANCH)
    const created = await create()
    assert.equal(created.status, 'done')
    assert.equal(created.message, prCreated(88))
    assert.match(created.status === 'done' ? (created.url ?? '') : '', /pullrequest\/88$/)
    assert.deepEqual(requests.find(req => req.method === 'POST')?.body, {
      sourceRefName: `refs/heads/${BRANCH}`,
      targetRefName: 'refs/heads/main',
      title: 'Add search filters',
      description: 'Adds filters.',
      isDraft: true,
      workItemRefs: [{ id: '1204' }, { id: '9' }]
    })
    assert.deepEqual(await files(IMPLEMENT_DIR), ['output.published.json'])
  }))

test("a draft for several repositories opens each pull request from the item's worktree there, resumes after a failure and links them", () =>
  setup(async ({ w, write, files, list, requests, pushed, linked, failing }) => {
    pushed.add(BRANCH).add('develop')
    await write(IMPLEMENT_DIR, {
      pullRequests: [
        { repo: 'web-app', title: 'Web filters', description: 'Web part.' },
        { repo: 'API', title: 'Api filters', workItems: [9] },
        { repo: 'docs', title: 'Docs' }
      ]
    })
    let [handback] = await list(ITEM)
    assert.deepEqual(handback.places?.map(place => [place.repo, place.workspace]), [['web-app', BRANCH], ['API', null], ['docs', null]], 'not linked yet')
    linked.push('ws-1', 'ws-api')
    ;[handback] = await list(ITEM)
    assert.deepEqual(handback.places, [
      { repo: 'web-app', workspace: BRANCH, defaultTarget: 'main', created: null },
      { repo: 'api', workspace: `api-${BRANCH}`, defaultTarget: 'develop', created: null },
      { repo: 'docs', workspace: null, defaultTarget: null, created: null }
    ])
    const hash = handback.state.status === 'ready' ? handback.state.hash : ''
    const choice = (index: number, title: string, targetBranch: string, description = '') => ({ index, title, description, targetBranch, draft: false })
    const create = (...pullRequests: ReturnType<typeof choice>[]) => w.request('actions.createPr', { target: ITEM, id: handback.id, hash, pullRequests })
    const posts = () => requests.filter(req => req.method === 'POST').length

    assert.deepEqual(await create(choice(0, 'Web', 'main'), choice(2, 'Docs', 'main')), { status: 'refused', message: prRepoNotFound('docs') })
    assert.deepEqual(await create(choice(0, 'Web', 'main'), choice(1, 'Api', 'nope')), { status: 'refused', message: prOfRepo('api', 'The target branch nope isn\'t in Azure DevOps.') })
    assert.equal(posts(), 0, 'nothing is created until every pull request checks out')

    failing.add('/_apis/git/repositories/repo-2/pullrequests')
    assert.deepEqual(await create(choice(0, 'Web', 'main', 'Web part.'), choice(1, 'Api', 'develop')), {
      status: 'partial',
      message: prsPartly([88], 2, prOfRepo('api', 'Azure DevOps said no.'))
    })
    ;[handback] = await list(ITEM)
    assert.deepEqual(handback.places?.map(place => place.created?.prId ?? null), [88, null, null])

    failing.clear()
    const done = await create(choice(0, 'Web', 'main'), choice(1, 'Api', 'develop'))
    assert.deepEqual([done.status, done.message], ['done', prsCreated([89])])
    assert.equal(posts(), 3, 'the created one is not created again')
    assert.deepEqual(requests.filter(req => req.method === 'POST').at(-1)?.body, {
      sourceRefName: `refs/heads/${BRANCH}`,
      targetRefName: 'refs/heads/develop',
      title: 'Api',
      description: '',
      isDraft: false,
      workItemRefs: [{ id: '1204' }, { id: '9' }]
    })
    const patches = requests.filter(req => req.method === 'PATCH').slice(-2)
    assert.deepEqual(patches.map(req => req.path), ['/_apis/git/repositories/repo-1/pullrequests/88', '/_apis/git/repositories/repo-2/pullrequests/89'])
    assert.match(String((patches[0].body as { description: string }).description), /^Web part\.\n\nRelated pull requests:\n- api: \[!89\]\(.+\/pullrequest\/89\)$/)
    assert.match(String((patches[1].body as { description: string }).description), /^Related pull requests:\n- web-app: \[!88\]/)
    assert.deepEqual(await files(IMPLEMENT_DIR), ['output.json'], 'the docs pull request is still to be made, or dismissed')
  }))

test('a dismissed draft is set aside and no longer offered', () =>
  setup(async ({ w, write, files, list }) => {
    await write(IMPLEMENT_DIR, { title: 'Add search filters' })
    const [handback] = await list(ITEM)
    assert.deepEqual(await w.request('actions.dismissHandback', { target: PR, id: handback.id }), { ok: true })
    assert.equal((await list(ITEM)).length, 1, 'another object cannot dismiss it')
    await w.request('actions.dismissHandback', { target: ITEM, id: handback.id })
    assert.deepEqual(await list(ITEM), [])
    assert.deepEqual(await files(IMPLEMENT_DIR), ['output.dismissed.json'])
  }))

test('a walkthrough hand-back goes to the pull request tab, not to the drafts', () =>
  setup(async ({ w, write, list, done, handbacks, base, walked }) => {
    await fs.mkdir(path.join(base.workspacePath, WALK_DIR), { recursive: true })
    await handbacks.record({ ...base, target: PR, actionTitle: 'Walkthrough', output: 'walkthrough', contextDir: WALK_DIR })
    await write(WALK_DIR, { summary: 'S', steps: [{ title: 'T', what: 'W' }] })
    assert.deepEqual((await list(PR)).map(handback => handback.actionTitle), ['Review'])
    const posted = w.posts.length
    await done()
    assert.deepEqual(walked, [{ id: `ws-1:${WALK_DIR}`, status: 'ready' }])
    assert.equal(w.posts.slice(posted).filter(post => post.event === 'actions.handbackChanged' && (post.payload as ActionTarget).kind === 'pullRequest').length, 1, 'only the review posts')
  }))
