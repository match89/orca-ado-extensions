import { atom, Button, Callout, EmptyState, Heading, plugin, read, Select, set, Skeleton, Spinner, Stack, Text, type OrcaNode } from 'orca'
import type { LinkedOrcaProject, LinkInput, LinkState, LinkSuggestion } from '../shared/links'
import type { OrgStatus } from '../shared/types'
import { openSetup, reconnect } from './setup'
import { linkState, messageOf } from './state'

type Named = { id: string; name: string }

const MAX_LISTED = 500
// Orca's Select refuses an empty option value, so the default team needs a stand-in no team id takes.
const DEFAULT_TEAM = '@default'

const pickedOrg = atom<string | null>(null)
const projects = atom<Named[] | null>(null)
const teams = atom<Named[] | null>(null)
const pickedProject = atom<string | null>(null)
const pickedTeam = atom(DEFAULT_TEAM)
const linking = atom(false)
const linkError = atom<string | null>(null)

let generation = 0

export function resetLinkPicker(): void {
  generation += 1
  set(pickedOrg, null)
  set(projects, null)
  set(teams, null)
  set(pickedProject, null)
  set(pickedTeam, DEFAULT_TEAM)
  set(linkError, null)
}

export async function loadLinkState(): Promise<void> {
  try {
    set(linkState, await plugin.request('links.state', {}))
  } catch (error) {
    set(linkError, messageOf(error))
    set(linkState, { status: 'noWorkspace' })
  }
}

export function acceptLinkState(next: LinkState): void {
  const before = read(linkState)
  const project = (state: LinkState | null) => (state && state.status !== 'noWorkspace' ? state.project.id : null)
  if (project(before) !== project(next)) resetLinkPicker()
  set(linkState, next)
}

export async function link(input: LinkInput): Promise<boolean> {
  if (read(linking)) return false
  set(linking, true)
  set(linkError, null)
  try {
    set(linkState, await plugin.request('links.set', input))
    resetLinkPicker()
    return true
  } catch (error) {
    set(linkError, messageOf(error))
    return false
  } finally {
    set(linking, false)
  }
}

export async function unlink(orcaProjectId: string): Promise<void> {
  set(linkError, null)
  try {
    set(linkState, await plugin.request('links.remove', { orcaProjectId }))
  } catch (error) {
    set(linkError, messageOf(error))
  }
}

async function chooseOrg(org: string): Promise<void> {
  generation += 1
  const current = generation
  set(pickedOrg, org)
  set(projects, null)
  set(teams, null)
  set(pickedProject, null)
  set(pickedTeam, DEFAULT_TEAM)
  set(linkError, null)
  try {
    const list = await plugin.request('ado.projects', { org })
    if (current === generation) set(projects, list)
  } catch (error) {
    if (current === generation) set(linkError, messageOf(error))
  }
}

async function chooseProject(org: string, projectId: string): Promise<void> {
  generation += 1
  const current = generation
  set(pickedProject, projectId)
  set(teams, null)
  set(pickedTeam, DEFAULT_TEAM)
  try {
    const list = await plugin.request('ado.teams', { org, projectId })
    if (current === generation) set(teams, list)
  } catch (error) {
    if (current === generation) set(linkError, messageOf(error))
  }
}

const options = (list: readonly Named[]) => list.slice(0, MAX_LISTED).map(item => ({ value: item.id, label: item.name }))

function signInTo(org: string, all: readonly OrgStatus[]): void {
  const known = all.find(each => each.org === org.toLowerCase())
  if (known) reconnect(known)
  else openSetup(`https://dev.azure.com/${org}`)
}

function Suggested({ project, suggestion, all }: { project: LinkedOrcaProject; suggestion: LinkSuggestion; all: readonly OrgStatus[] }): OrcaNode {
  const connected = all.some(each => each.org === suggestion.org.toLowerCase() && each.state === 'connected')
  const target = `${suggestion.org} / ${suggestion.projectName}`
  return (
    <Stack gap="sm">
      <Text size="sm">{`This repository's remote is in ${target}.`}</Text>
      {connected ? (
        <Button
          disabled={read(linking)}
          onPress={() => void link({ orcaProjectId: project.id, org: suggestion.org, projectName: suggestion.projectName })}
        >
          {`Link to ${target}`}
        </Button>
      ) : (
        <Button onPress={() => signInTo(suggestion.org, all)}>{`Sign in to ${suggestion.org}`}</Button>
      )}
    </Stack>
  )
}

function Picker({ project, all }: { project: LinkedOrcaProject; all: readonly OrgStatus[] }): OrcaNode {
  const connected = all.filter(each => each.state === 'connected')
  if (connected.length === 0) {
    return (
      <Stack gap="sm">
        <Text muted size="sm">
          Sign in to an organization to pick one of its projects.
        </Text>
        <Button variant="outline" onPress={() => openSetup()}>
          Sign in to an organization
        </Button>
      </Stack>
    )
  }
  const org = read(pickedOrg) ?? (connected.length === 1 ? connected[0].org : null)
  if (org && read(pickedOrg) === null) {
    void Promise.resolve().then(() => {
      if (read(pickedOrg) === null) void chooseOrg(org)
    })
  }
  const projectList = read(projects)
  const teamList = read(teams)
  const projectId = read(pickedProject)
  const busy = read(linking)
  return (
    <Stack gap="sm">
      <Select
        label="Organization"
        placeholder="Choose an organization"
        value={org ?? ''}
        options={connected.map(each => ({ value: each.org, label: each.org }))}
        disabled={busy}
        onChange={value => void chooseOrg(value)}
      />
      {org && projectList === null && !read(linkError) ? <Skeleton lines={1} label="Loading projects" /> : null}
      {org && projectList ? (
        <Select
          label="Project"
          placeholder="Choose a project"
          value={projectId ?? ''}
          options={options(projectList)}
          disabled={busy}
          onChange={value => void chooseProject(org, value)}
        />
      ) : null}
      {projectId && teamList === null && !read(linkError) ? <Spinner label="Loading teams…" /> : null}
      {projectId && teamList ? (
        <Select
          label="Team"
          value={read(pickedTeam)}
          options={[{ value: DEFAULT_TEAM, label: "The project's default team" }, ...options(teamList)].slice(0, MAX_LISTED)}
          disabled={busy}
          onChange={value => set(pickedTeam, value)}
        />
      ) : null}
      <Button
        variant="outline"
        disabled={busy || !org || !projectId}
        onPress={() => {
          if (!org || !projectId) return
          const teamId = read(pickedTeam)
          void link({ orcaProjectId: project.id, org, projectId, ...(teamId === DEFAULT_TEAM ? {} : { teamId }) })
        }}
      >
        Link
      </Button>
      <Button variant="ghost" size="sm" onPress={() => openSetup()}>
        Sign in to another organization
      </Button>
    </Stack>
  )
}

export function LinkScreen({ state, all }: { state: LinkState; all: readonly OrgStatus[] }): OrcaNode {
  if (state.status === 'noWorkspace') {
    return (
      <EmptyState
        title="Open a workspace"
        description="Azure DevOps works with the Orca project of the focused workspace. Focus a workspace to link its project."
      />
    )
  }
  if (state.status === 'linked') return null
  const error = read(linkError)
  return (
    <Stack gap="md">
      <Heading level={3}>{`Link ${state.project.name} to Azure DevOps`}</Heading>
      <Text muted size="sm">
        Each Orca project works with one Azure DevOps project. Boards, sprints, pull requests, pipelines and the wiki show only
        that project.
      </Text>
      {error ? <Callout tone="danger">{error}</Callout> : null}
      {state.suggestion ? <Suggested project={state.project} suggestion={state.suggestion} all={all} /> : null}
      {state.suggestion ? (
        <Text muted size="sm">
          Or pick another project:
        </Text>
      ) : null}
      <Picker project={state.project} all={all} />
      {read(linking) ? <Spinner label="Linking…" /> : null}
    </Stack>
  )
}

export function LinkError(): OrcaNode {
  const error = read(linkError)
  return error ? <Callout tone="danger">{error}</Callout> : null
}
