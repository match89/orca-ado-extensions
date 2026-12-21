// Commit messages for the "All" filters: one batch read per repository, kept by id since commits never change.
import { firstLine, type CommitSummary } from '../../src/shared/overview'
import type { AdoHttp } from './http'
import { cutText } from './cut-text'
import { isGuid } from './org'

export interface CommitWant {
  repoId: string
  id: string
}

interface RawCommit {
  commitId?: unknown
  comment?: unknown
  author?: { name?: unknown }
}

const IDS_PER_READ = 100
const MAX_KEPT = 2000
const MAX_MESSAGE = 200
const SHA = /^[0-9a-f]{40}$/i

export function commitSummaryOf(raw: RawCommit): CommitSummary | null {
  if (typeof raw.commitId !== 'string' || !SHA.test(raw.commitId)) return null
  return {
    id: raw.commitId.toLowerCase(),
    message: cutText(firstLine(typeof raw.comment === 'string' ? raw.comment : ''), MAX_MESSAGE),
    author: typeof raw.author?.name === 'string' ? raw.author.name : ''
  }
}

export interface CommitLookup {
  /** The commits found, by lowercase id; a read that fails leaves its commits out. */
  read(org: string, wants: readonly CommitWant[]): Promise<Map<string, CommitSummary>>
  clear(): void
}

export function createCommitLookup(http: AdoHttp): CommitLookup {
  // null: Azure DevOps doesn't have it, so it isn't asked for again.
  const kept = new Map<string, CommitSummary | null>()
  const keyOf = (org: string, id: string) => `${org}:${id.toLowerCase()}`

  function keep(key: string, value: CommitSummary | null): void {
    kept.delete(key)
    kept.set(key, value)
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string)
  }

  async function readRepo(org: string, repoId: string, ids: string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += IDS_PER_READ) {
      const chunk = ids.slice(start, start + IDS_PER_READ)
      // The repository's id is enough without its project, and builds may come from another project's repository.
      const { data } = await http.json<{ value?: RawCommit[] }>({
        org,
        path: `/_apis/git/repositories/${encodeURIComponent(repoId)}/commitsbatch`,
        method: 'POST',
        body: { ids: chunk }
      })
      const found = new Map<string, CommitSummary>()
      for (const raw of Array.isArray(data.value) ? data.value : []) {
        const commit = commitSummaryOf(raw)
        if (commit) found.set(commit.id, commit)
      }
      for (const id of chunk) keep(keyOf(org, id), found.get(id.toLowerCase()) ?? null)
    }
  }

  return {
    async read(org, wants) {
      const byRepo = new Map<string, Set<string>>()
      for (const { repoId, id } of wants) {
        if (!isGuid(repoId) || !SHA.test(id) || kept.has(keyOf(org, id))) continue
        byRepo.set(repoId, (byRepo.get(repoId) ?? new Set()).add(id.toLowerCase()))
      }
      // A failed read isn't tried again for the same commits, so a repository the user can't read costs one request per batch of new commits.
      const forget = (ids: Set<string>) => {
        for (const id of ids) if (!kept.has(keyOf(org, id))) keep(keyOf(org, id), null)
      }
      await Promise.all([...byRepo].map(([repoId, ids]) => readRepo(org, repoId, [...ids]).catch(() => forget(ids))))
      const out = new Map<string, CommitSummary>()
      for (const { id } of wants) {
        const commit = kept.get(keyOf(org, id))
        if (commit) out.set(commit.id, commit)
      }
      return out
    },
    clear: () => kept.clear()
  }
}
