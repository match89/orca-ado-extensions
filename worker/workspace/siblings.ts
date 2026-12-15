import { branchName } from '../ado/pr-links'
import { isLocalWorkspace, type WorkspaceEntry } from './focused'
import type { ItemRef, LinkStore } from './links'
import { localRepos } from './repo-candidates'
import type { RemoteSets } from './remotes'

/** A workspace holding an item's work in another repository, next to the item's own workspace. */
export interface Sibling { workspace: WorkspaceEntry; repo: string; key: string }

/** A repository whose worktree a typed command is still adding. */
export interface Adding { repo: string; branch: string; folder: string }

export interface SiblingDeps {
  links: Pick<LinkStore, 'siblings'>
  remoteSets: RemoteSets
  log: (message: string) => void
}

const CONTROL = /[\p{Cc}\p{Cf}]/gu

export async function siblingsOf(deps: SiblingDeps, listed: WorkspaceEntry[], { org, itemId }: ItemRef): Promise<Sibling[]> {
  const entries = deps.links.siblings(org, itemId).flatMap(id => listed.find(entry => entry.id === id && isLocalWorkspace(entry)) ?? [])
  if (entries.length === 0) return []
  const repos = await localRepos(deps, entries)
  return entries.flatMap(workspace => {
    const repo = repos.find(each => each.workspaces.includes(workspace))
    return repo ? [{ workspace, repo: repo.name, key: repo.key }] : []
  })
}

/**
 * The prompt section that tells the agent where the item's other repositories are. Empty
 * when the work is in one repository.
 */
export function reposSection(here: string, siblings: readonly Sibling[], adding: readonly Adding[] = []): string {
  if (siblings.length === 0 && adding.length === 0) return ''
  const lines = [
    `- ${plain(here)}: this workspace`,
    ...siblings.map(({ repo, workspace }) => `- ${plain(repo)}: \`${plain(workspace.path)}\`, on branch \`${plain(branchName(workspace.branch ?? ''))}\``),
    ...adding.map(
      ({ repo, branch, folder }) =>
        `- ${plain(repo)}: being added to Orca now, on branch \`${plain(branch)}\`. Find its folder with \`git -C '${plain(folder).replace(/'/g, `'\\''`)}' worktree list\`.`
    )
  ]
  return [
    '## Repositories',
    'This work spans more than one repository, each in its own Orca worktree:',
    lines.join('\n'),
    'Make each change in its own repository\'s worktree, and commit and push each repository on its own.'
  ].join('\n\n')
}

export function withRepos(prompt: string, section: string): string {
  return section === '' ? prompt : `${prompt}\n\n${section}`
}

function plain(text: string): string {
  return text.replace(CONTROL, '').replace(/`/g, "'")
}
