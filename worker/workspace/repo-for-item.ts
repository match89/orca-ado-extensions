import type { StorePort } from '../connections'
import type { WorkspaceEntry } from './focused'

export const REPO_CHOICES_KEY = 'workspaceRepos'
export const REPO_SETS_KEY = 'workspaceRepoSets'

const CHOICES_CAP = 100
const SET_CAP = 10
const WORKITEMS_SEGMENT = '_workitems'

export interface ChoiceScope { org: string; teamId: string | null; project: string | null }

export interface RepoChoices {
  chosen(scope: ChoiceScope): string[]
  choose(scope: ChoiceScope, repoKey: string): Promise<void>
  /** The repositories last started together with `repoKey`, in this team or project. */
  together(scope: ChoiceScope, repoKey: string): string[]
  chooseTogether(scope: ChoiceScope, repoKey: string, also: readonly string[]): Promise<void>
}

export function projectOf(itemUrl: string): string | null {
  try {
    const segments = new URL(itemUrl).pathname.split('/')
    const at = segments.indexOf(WORKITEMS_SEGMENT)
    return at > 0 && segments[at - 1] ? decodeURIComponent(segments[at - 1]) : null
  } catch {
    return null
  }
}

export function runIn(repo: { workspaces: WorkspaceEntry[] }, focusedId: string | null): WorkspaceEntry {
  return repo.workspaces.find(entry => entry.id === focusedId) ?? [...repo.workspaces].sort((a, b) => a.name.localeCompare(b.name))[0]
}

export async function createRepoChoices(store: StorePort): Promise<RepoChoices> {
  const stored = await store.get<unknown>(REPO_CHOICES_KEY)
  const entries = stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.entries(stored) : []
  const choices = new Map(entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  const storedSets = await store.get<unknown>(REPO_SETS_KEY)
  const setEntries = storedSets && typeof storedSets === 'object' && !Array.isArray(storedSets) ? Object.entries(storedSets) : []
  const sets = new Map(setEntries.filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every(key => typeof key === 'string')))
  let writes: Promise<void> = Promise.resolve()
  let setWrites: Promise<void> = Promise.resolve()
  const setKey = (scope: ChoiceScope, repoKey: string) => {
    const key = teamKey(scope) ?? projectKey(scope)
    return key === null ? null : `${key}|${repoKey.toLowerCase()}`
  }

  return {
    chosen: scope => [teamKey(scope), projectKey(scope)].flatMap(key => (key === null ? [] : (choices.get(key) ?? []))),
    choose(scope, repoKey) {
      const key = teamKey(scope) ?? projectKey(scope)
      if (key === null) return writes
      choices.delete(key)
      choices.set(key, repoKey)
      if (choices.size > CHOICES_CAP) choices.delete(choices.keys().next().value as string)
      const saved = Object.fromEntries(choices)
      writes = writes.catch(() => {}).then(() => store.set(REPO_CHOICES_KEY, saved))
      return writes
    },
    together(scope, repoKey) {
      const key = setKey(scope, repoKey)
      return key === null ? [] : (sets.get(key) ?? [])
    },
    chooseTogether(scope, repoKey, also) {
      const key = setKey(scope, repoKey)
      if (key === null) return setWrites
      sets.delete(key)
      if (also.length > 0) sets.set(key, [...new Set(also)].slice(0, SET_CAP))
      if (sets.size > CHOICES_CAP) sets.delete(sets.keys().next().value as string)
      const saved = Object.fromEntries(sets)
      setWrites = setWrites.catch(() => {}).then(() => store.set(REPO_SETS_KEY, saved))
      return setWrites
    }
  }
}

function teamKey({ org, teamId }: ChoiceScope): string | null {
  return teamId === null ? null : `${org}/team:${teamId}`.toLowerCase()
}

function projectKey({ org, project }: ChoiceScope): string | null {
  return project === null ? null : `${org}/${project}`.toLowerCase()
}
