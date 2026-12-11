import { atom, plugin, read, set } from 'orca'
import { messageOf } from '../../shared/messages'
import type { Sprint, SprintItems, SprintTarget } from '../../shared/sprints'
import type { OrgStatus } from '../../shared/types'
import { tab } from '../state'
import { defaultSprint } from './plan'

type Named = { id: string; name: string }
export type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }

// The remembered team for each organization; absent until the user picks one, when the organization's board team applies.
export const sprintTargets = atom<Record<string, SprintTarget>>('sprintTargets', {}, { persist: 'plugin', version: 1 })
export const projects = atom<Named[]>([])
export const teams = atom<Named[]>([])
export const sprints = atom<Sprint[]>([])
export const chosenSprint = atom<string | null>(null)
export const items = atom<SprintItems | null>(null)
export const sprintsLoad = atom<Load>({ status: 'idle' })
export const itemsLoad = atom<Load>({ status: 'idle' })
export const notice = atom<string | null>(null)
const loadedKey = atom<string | null>(null)
const projectsOrg = atom<string | null>(null)
const teamsKey = atom<string | null>(null)

let epoch = 0

export function targetOf(org: OrgStatus): SprintTarget | null {
  const saved = read(sprintTargets)[org.org]
  if (saved && typeof saved.projectId === 'string' && typeof saved.teamId === 'string') return saved
  return org.boards ? { projectId: org.boards.projectId, teamId: org.boards.teamId } : null
}

export function currentSprint(): Sprint | null {
  const list = read(sprints)
  const chosen = read(chosenSprint)
  return list.find(sprint => sprint.id === chosen) ?? defaultSprint(list)
}

async function loadItems(org: string, target: SprintTarget, sprint: Sprint, current: number): Promise<void> {
  set(itemsLoad, { status: 'loading' })
  set(items, null)
  try {
    const next = await plugin.request('sprint.items', { org, ...target, sprintId: sprint.id })
    if (current !== epoch) return
    set(items, next)
    set(itemsLoad, { status: 'ready' })
  } catch (error) {
    if (current === epoch) set(itemsLoad, { status: 'failed', message: messageOf(error) })
  }
}

async function loadSprints(org: string, target: SprintTarget, current: number): Promise<void> {
  set(sprintsLoad, { status: 'loading' })
  set(sprints, [])
  set(items, null)
  set(itemsLoad, { status: 'idle' })
  try {
    const list = await plugin.request('sprint.list', { org, ...target })
    if (current !== epoch) return
    set(sprints, list)
    set(sprintsLoad, { status: 'ready' })
    const sprint = currentSprint()
    if (sprint) await loadItems(org, target, sprint, current)
  } catch (error) {
    if (current === epoch) set(sprintsLoad, { status: 'failed', message: messageOf(error) })
  }
}

function start(org: string, target: SprintTarget, keepSprint = false): void {
  epoch += 1
  set(loadedKey, `${org}/${target.projectId}/${target.teamId}`)
  if (!keepSprint) set(chosenSprint, null)
  void loadSprints(org, target, epoch)
}

async function loadProjects(org: string): Promise<void> {
  set(projectsOrg, org)
  try {
    const list = await plugin.request('ado.projects', { org })
    if (read(projectsOrg) === org) set(projects, list)
  } catch {
    if (read(projectsOrg) === org) set(projectsOrg, null)
  }
}

async function loadTeams(org: string, projectId: string): Promise<Named[]> {
  const key = `${org}/${projectId}`
  set(teamsKey, key)
  try {
    const list = await plugin.request('ado.teams', { org, projectId })
    if (read(teamsKey) === key) set(teams, list)
    return list
  } catch {
    if (read(teamsKey) === key) set(teamsKey, null)
    return []
  }
}

// Panel calls this while rendering; the work runs after the render.
export function syncSprint(org: OrgStatus | null, onScreen: boolean): void {
  void Promise.resolve().then(() => {
    if (!org || org.state !== 'connected' || !onScreen || read(tab) !== 'sprint') return
    const target = targetOf(org)
    if (!target) return
    if (read(projectsOrg) !== org.org) {
      set(projects, [])
      void loadProjects(org.org)
    }
    if (read(teamsKey) !== `${org.org}/${target.projectId}`) {
      set(teams, [])
      void loadTeams(org.org, target.projectId)
    }
    if (read(loadedKey) !== `${org.org}/${target.projectId}/${target.teamId}`) start(org.org, target)
  })
}

function remember(org: OrgStatus, target: SprintTarget): void {
  set(sprintTargets, { ...read(sprintTargets), [org.org]: target })
}

export function chooseTeam(org: OrgStatus, teamId: string): void {
  const target = targetOf(org)
  if (target) remember(org, { projectId: target.projectId, teamId })
}

export async function chooseProject(org: OrgStatus, projectId: string): Promise<void> {
  const list = await loadTeams(org.org, projectId)
  if (list.length > 0) remember(org, { projectId, teamId: list[0].id })
}

export function resetTarget(org: OrgStatus): void {
  const { [org.org]: _dropped, ...rest } = read(sprintTargets)
  set(sprintTargets, rest)
}

export function chooseSprint(org: OrgStatus, sprintId: string): void {
  const target = targetOf(org)
  const sprint = read(sprints).find(candidate => candidate.id === sprintId)
  if (!target || !sprint) return
  epoch += 1
  set(chosenSprint, sprintId)
  void loadItems(org.org, target, sprint, epoch)
}

export function refreshSprint(org: OrgStatus): void {
  const target = targetOf(org)
  if (target) start(org.org, target, true)
}

export async function openSprintBoard(org: OrgStatus): Promise<void> {
  const target = targetOf(org)
  if (!target) return
  set(notice, null)
  try {
    const result = await plugin.request('sprint.open', { org: org.org, ...target })
    if (!result.opened && result.message) set(notice, result.message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}
