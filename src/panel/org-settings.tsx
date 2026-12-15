import { atom, Badge, Button, Callout, plugin, read, Row, Select, Separator, set, Spinner, Stack, Text, type OrcaNode } from 'orca'
import { SubviewHeader } from './subview'
import type { Link, LinkedOrcaProject } from '../shared/links'
import type { OrgStatus } from '../shared/types'
import { link, LinkError, unlink } from './link'
import { STATE_LABEL, STATE_TONE } from './org-state'
import { SuggestMoves, followRulesTeam, resetRules } from './nudge-rules'
import { actionError, busy, linkOf, linkState, LONG_WAIT, messageOf, view, type Busy } from './state'

type Named = { id: string; name: string }

const MAX_LISTED = 500
const WORKING: Record<Exclude<Busy, null>, string> = {
  'sign-out': 'Signing out…',
  remove: 'Removing…',
  cancel: 'Cancelling…'
}

const teams = atom<Named[] | null>(null)
const loadedFor = atom<string | null>(null)
const saving = atom(false)
const confirmingRemove = atom(false)
const confirmingUnlink = atom(false)

let generation = 0

async function loadTeams(org: string, projectId: string, current: number): Promise<void> {
  set(loadedFor, `${org}/${projectId}`)
  try {
    const list = await plugin.request('ado.teams', { org, projectId })
    if (current === generation) set(teams, list)
  } catch (error) {
    if (current === generation) set(actionError, messageOf(error))
  }
}

export function openSettings(org: OrgStatus): void {
  generation += 1
  set(actionError, null)
  set(teams, null)
  set(loadedFor, null)
  set(saving, false)
  set(confirmingRemove, false)
  set(confirmingUnlink, false)
  resetRules(org.boards?.teamId ?? null)
  set(view, 'settings')
}

// Suggest moves belongs to the linked team, so a new team closes it.
export function syncSettings(): void {
  if (read(view) === 'settings') followRulesTeam(linkOf(read(linkState))?.teamId ?? null)
}

function leaveSettings(): void {
  generation += 1
  set(actionError, null)
  set(confirmingRemove, false)
  set(confirmingUnlink, false)
  set(view, 'hub')
}

async function pickTeam(project: LinkedOrcaProject, current: Link, teamId: string): Promise<void> {
  set(saving, true)
  set(actionError, null)
  try {
    await link({ orcaProjectId: project.id, org: current.org, projectId: current.projectId, teamId })
    syncSettings()
  } finally {
    set(saving, false)
  }
}

async function leaveAfter(kind: Exclude<Busy, null>, run: () => Promise<unknown>): Promise<void> {
  set(busy, kind)
  set(actionError, null)
  try {
    await run()
    generation += 1
    set(view, 'hub')
  } catch (error) {
    set(actionError, messageOf(error))
  } finally {
    set(busy, null)
    set(confirmingRemove, false)
  }
}

export const signOut = (org: string): Promise<void> =>
  leaveAfter('sign-out', () => plugin.request('orgs.signOut', { org }, LONG_WAIT))

export const cancelSignIn = (org: string): Promise<void> =>
  leaveAfter('cancel', () => plugin.request('orgs.cancel', { org }, LONG_WAIT))

const removeOrg = (org: string): Promise<void> => leaveAfter('remove', () => plugin.request('orgs.remove', { org }, LONG_WAIT))

function LinkSection({ project, current, org }: { project: LinkedOrcaProject; current: Link; org: OrgStatus }): OrcaNode {
  const key = `${current.org}/${current.projectId}`
  if (org.state === 'connected' && read(loadedFor) !== key) {
    const at = generation
    void Promise.resolve().then(() => {
      if (at === generation && read(loadedFor) !== key) void loadTeams(current.org, current.projectId, at)
    })
  }
  const list = read(teams)
  const frozen = read(saving)
  return (
    <Stack gap="sm">
      <Text size="sm">{`${project.name} is linked to ${current.org} / ${current.projectName}.`}</Text>
      {list ? (
        <Select
          label="Team"
          value={current.teamId}
          options={[
            ...(list.some(team => team.id === current.teamId) ? [] : [{ value: current.teamId, label: current.teamName }]),
            ...list.map(team => ({ value: team.id, label: team.name }))
          ].slice(0, MAX_LISTED)}
          disabled={frozen}
          onChange={teamId => void pickTeam(project, current, teamId)}
        />
      ) : (
        <Text muted size="sm">{`Team: ${current.teamName}`}</Text>
      )}
      {frozen ? <Spinner label="Saving…" /> : null}
      <Text muted size="xs">
        The team picks the board and sprints. Pull requests and pipelines cover the whole project.
      </Text>
      {read(confirmingUnlink) ? (
        <Row gap="sm">
          <Button
            tone="danger"
            onPress={() => {
              leaveSettings()
              void unlink(project.id)
            }}
          >
            Confirm unlink
          </Button>
          <Button variant="ghost" onPress={() => set(confirmingUnlink, false)}>
            Cancel
          </Button>
        </Row>
      ) : (
        <Row gap="sm">
          <Button variant="outline" onPress={() => set(confirmingUnlink, true)}>
            Unlink
          </Button>
        </Row>
      )}
    </Stack>
  )
}

export function OrgSettings({ org, project, current }: { org: OrgStatus; project: LinkedOrcaProject; current: Link }): OrcaNode {
  const working = read(busy)
  const error = read(actionError)
  const confirming = read(confirmingRemove)
  return (
    <Stack gap="md">
      <SubviewHeader title="Azure DevOps settings" onBack={leaveSettings} />
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <LinkError />
      <LinkSection project={project} current={current} org={org} />
      {org.state === 'connected' ? <SuggestMoves org={org} /> : null}
      <Separator />
      <Row justify="between" align="center" gap="sm">
        <Text weight="semibold" truncate>{`Organization ${org.org}`}</Text>
        <Badge tone={STATE_TONE[org.state]}>{STATE_LABEL[org.state]}</Badge>
      </Row>
      {org.account ? (
        <Text muted size="sm" truncate>
          {org.state === 'connected' ? `Signed in as ${org.account.uniqueName}` : `Pinned to ${org.account.uniqueName}`}
        </Text>
      ) : null}
      <Text muted size="sm">
        {org.tokenStore.kind === 'az-profile' ? `Tokens: ${org.tokenStore.path}` : "Tokens: Orca's encrypted secrets"}
      </Text>
      {working ? <Spinner label={WORKING[working]} /> : null}
      <Row gap="sm" wrap>
        <Button tone="danger" disabled={working !== null} onPress={() => signOut(org.org)}>
          Sign out
        </Button>
        {confirming ? (
          <Row gap="sm">
            <Button tone="danger" disabled={working !== null} onPress={() => removeOrg(org.org)}>
              Confirm remove
            </Button>
            <Button variant="ghost" disabled={working !== null} onPress={() => set(confirmingRemove, false)}>
              Cancel
            </Button>
          </Row>
        ) : (
          <Button variant="outline" disabled={working !== null} onPress={() => set(confirmingRemove, true)}>
            Remove organization
          </Button>
        )}
      </Row>
    </Stack>
  )
}
