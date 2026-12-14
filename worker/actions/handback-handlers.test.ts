import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mountWorker, test } from 'orca/testing'
import type { ActionTarget } from '../../src/shared/actions'
import type { Handback, PrDraft } from '../../src/shared/handback'
import type { ReviewResult } from '../../src/shared/reviews'
import type { AdoHttp, AdoRequest } from '../ado/http'
import type { RawPullRequest } from '../ado/pullrequests'
import { HANDBACK_CHANGED, NOTHING_CHOSEN, prCreated, pushFirst, reviewPartly, reviewPublished } from '../messages'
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
  await fs.mkdir(path.join(workspace.path, REVIEW_DIR), { recursive: true })
  await fs.mkdir(path.join(workspace.path, IMPLEMENT_DIR), { recursive: true })
  const handbacks = await createHandbacks(memoryStore().store, () => T0)
  const base = { workspaceId: workspace.id, workspaceName: workspace.name, workspacePath: workspace.path, startedAt: T0 }
  const review: NewHandback = { ...base, target: PR, actionTitle: 'Review', output: 'reviewComments', contextDir: REVIEW_DIR }
  const draft: NewHandback = { ...base, target: { ...ITEM, repo: 'contoso/fabrikam web/web-app' }, actionTitle: 'Implement', output: 'pullRequestDraft', contextDir: IMPLEMENT_DIR }
  await handbacks.record(review)
  await handbacks.record(draft)

  const comments: { input: Record<string, unknown>; orGeneral?: boolean }[] = []
  const notes: { title: string; body: string }[] = []
  const requests: AdoRequest[] = []
  const pushed = new Set(['main'])
  const http: AdoHttp = {
    json: async <T>(req: AdoRequest) => {
      requests.push(req)
      const answer = (data: unknown) => ({ data: data as T, headers: new Headers() })
      if (req.path === '/_apis/git/repositories/web-app') return answer({ id: 'repo-1', project: { id: 'proj-1' }, defaultBranch: 'refs/heads/main' })
      if (req.path === '/_apis/git/repositories/repo-1/refs') {
        const names = [...pushed].map(name => `refs/heads/${name}`).filter(name => name.startsWith(`refs/${req.query?.filter}`))
        return answer({ value: [...names, `refs/${req.query?.filter}-old`].map(name => ({ name })) })
      }
      if (req.method === 'POST' && req.path === '/_apis/git/repositories/repo-1/pullrequests') return answer(rawPr({}))
      throw new Error(`unexpected ${req.method ?? 'GET'} ${req.path}`)
    }
  }
  const deps: HandbackDeps = {
    handbacks,
    fs,
    call: async method => {
      if (method === 'workspace.list') return { workspaces: [workspace] }
      throw new Error(`unexpected ${method}`)
    },
    http,
    comment: async (input, options) => {
      comments.push({ input: { ...input }, orGeneral: options.orGeneral })
      if (input.text === 'boom') return { ok: false, message: 'Azure DevOps said no.' } satisfies ReviewResult
      return input.path === '/gone.ts' ? { ok: true, message: 'general', warn: true } : { ok: true, message: 'posted' }
    },
    remoteSets: async () => ({ ado: [{ remote: 'origin', org: 'contoso', project: 'Fabrikam Web', repo: 'web-app' }], other: null }),
    notify: async note => void notes.push(note),
    log: () => {}
  }
  const w = await mountWorker({ default: orca => registerHandbackHandlers(orca, deps) })
  const write = (folder: string, data: unknown) => fs.writeFile(path.join(workspace.path, folder, 'output.json'), typeof data === 'string' ? data : JSON.stringify(data))
  const files = (folder: string) => fs.readdir(path.join(workspace.path, folder)).then(names => names.sort())
  const list = (target: ActionTarget): Promise<Handback[]> => w.request('actions.handbacks', { target })
  const done = () => w.emit('agent.status.changed', { workspaceId: workspace.id, paneKey: 'p', state: 'done', receivedAt: T0 })
  return { w, write, files, list, done, comments, notes, requests, pushed }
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
    assert.equal(handback.defaultTarget, 'main', "the repository's default branch when the draft names none")
    const draft = handback.state.draft as PrDraft
    const create = () => w.request('actions.createPr', {
      target: ITEM,
      id: handback.id,
      hash: handback.state.status === 'ready' ? handback.state.hash : '',
      title: draft.title,
      description: draft.description,
      targetBranch: 'main',
      draft: true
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
