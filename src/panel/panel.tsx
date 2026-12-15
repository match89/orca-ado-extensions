import { forgetAsked } from './actions/actions-section'
import { ActionsTab } from './actions/actions-tab'
import { forgetHandbacks, reloadHandbacks } from './actions/handback-section'
import { changeCount, forgetSetup } from './actions/setup-state'
import {
  Badge,
  Box,
  Button,
  Callout,
  IconButton,
  plugin,
  read,
  Row,
  set,
  Skeleton,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  type OrcaNode,
  type PanelContext
} from 'orca'
import { setupTabLabel } from '../shared/action-flow'
import type { Link } from '../shared/links'
import type { OrgState, OrgStatus } from '../shared/types'
import { acceptArm } from './arm'
import { OrgSettings, cancelSignIn, openSettings, signOut, syncSettings } from './org-settings'
import { acceptLinkState, LinkError, LinkScreen, loadLinkState, unlink } from './link'
import { Setup, connecting, openSetup, openSignIn, reconnect, showConnectFailure, signInNotice, syncSignIn } from './setup'
import { TABS, actionError, busy, currentOrg, isTab, linkOf, linkState, listing, messageOf, orgs, tab, view } from './state'
import { PipelinesTab } from './pipelines/pipelines-tab'
import { acceptRuns, hidePipelines, syncPipelines } from './pipelines/state'
import { PrsTab } from './prs/prs-tab'
import { syncReview } from './prs/review/state'
import { acceptPrs, hidePrs, syncPrs } from './prs/state'
import { syncShare } from './share/state'
import { watchVisibility } from './visibility'
import { syncWiki } from './wiki/state'
import { SprintTab } from './sprint/sprint-tab'
import { syncSprint } from './sprint/state'
import { WikiTab } from './wiki/wiki-tab'
import { acceptAgentWorking, acceptWorkspaceReady } from './work/item-start'
import { acceptChange, hideWork, syncWork } from './work/state'
import { ItemDetails, showsItemDetails } from './work/item-details'
import { WorkTab } from './work/work-tab'

type ProblemState = Exclude<OrgState, 'connected' | 'signing-in'>

const ENTRA_SIGN_IN_GUIDE =
  "Press Open sign-in page and pick the account you use for Azure DevOps. Orca asks before it opens login.microsoftonline.com. Tokens stay in Orca's encrypted secrets. Sign out deletes them. If Microsoft shows an error instead of the account picker, note its AADSTS code, press Cancel and see the README's troubleshooting."

const STATE_TONE = {
  connected: 'success',
  expired: 'warning',
  mismatch: 'danger',
  error: 'danger',
  'signing-in': 'neutral',
  disconnected: 'neutral'
} as const

const STATE_LABEL: Record<OrgState, string> = {
  connected: 'Connected',
  expired: 'Expired',
  mismatch: 'Mismatch',
  error: 'Error',
  'signing-in': 'Signing in',
  disconnected: 'Signed out'
}

const PROBLEMS: Record<ProblemState, { tone: 'danger' | 'warning' | 'neutral'; retry: string; signOut: boolean }> = {
  mismatch: { tone: 'danger', retry: 'Try again', signOut: true },
  expired: { tone: 'warning', retry: 'Reconnect', signOut: false },
  error: { tone: 'danger', retry: 'Reconnect', signOut: true },
  disconnected: { tone: 'neutral', retry: 'Reconnect', signOut: false }
}

async function loadOrgs(): Promise<void> {
  set(listing, { status: 'loading' })
  try {
    const list = await plugin.request('orgs.list', {})
    if (read(listing).status !== 'loading') return
    set(orgs, list)
    set(listing, { status: 'ready' })
  } catch (error) {
    if (read(listing).status === 'loading') set(listing, { status: 'failed', message: messageOf(error) })
  }
}

export function setup(ctx: PanelContext): () => void {
  watchVisibility(ctx.visible)
  ctx.subscriptions.push(
    plugin.on('orgs.changed', payload => {
      set(orgs, payload.orgs)
      set(listing, { status: 'ready' })
      syncSettings()
      syncSignIn(payload.orgs)
    }),
    plugin.on('orgs.connectFailed', showConnectFailure),
    plugin.on('links.changed', state => {
      acceptLinkState(state)
      syncSettings()
    }),
    plugin.on('work.changed', acceptChange),
    plugin.on('prs.changed', acceptPrs),
    plugin.on('runs.changed', acceptRuns),
    plugin.on('workspace.armChanged', acceptArm),
    plugin.on('work.workspaceReady', acceptWorkspaceReady),
    plugin.on('work.agentWorking', acceptAgentWorking),
    plugin.on('actions.handbackChanged', reloadHandbacks)
  )
  void loadOrgs()
  void loadLinkState()
  return () => {
    hideWork()
    hidePrs()
    hidePipelines()
    forgetAsked()
    forgetHandbacks()
    forgetSetup()
  }
}

export function TabBody(props: { tab: string }): OrcaNode {
  if (read(tab) !== props.tab) return null
  const org = currentOrg(read(orgs), read(linkState))
  if (org && props.tab === 'work') return <WorkTab org={org} />
  if (org && props.tab === 'sprint') return <SprintTab org={org} />
  if (org && props.tab === 'pipelines') return <PipelinesTab org={org} />
  if (org && props.tab === 'prs') return <PrsTab org={org} />
  const state = read(linkState)
  if (org && props.tab === 'actions' && state?.status === 'linked') return <ActionsTab org={org.org} project={state.project} />
  return null
}

function actionsLabel(): string {
  const state = read(linkState)
  return setupTabLabel(state?.status === 'linked' ? changeCount(state.link.org, state.project.id) : 0)
}

function Workspace(): OrcaNode {
  return (
    <Tabs
      label="Azure DevOps"
      value={read(tab)}
      onChange={value => {
        if (isTab(value)) set(tab, value)
      }}
    >
      {TABS.map(item => (
        <Tab key={item.id} value={item.id} label={item.id === 'actions' ? actionsLabel() : item.label}>
          <TabBody tab={item.id} />
        </Tab>
      ))}
    </Tabs>
  )
}

function SigningIn({ org }: { org: OrgStatus }): OrcaNode {
  const notice = read(signInNotice)
  const { signInUrl } = org
  return (
    <Stack gap="sm">
      <Spinner label="Finish signing in in your browser…" />
      {org.tokenStore.kind === 'az-profile' ? (
        <Callout tone="neutral">
          {`Pick the account you use for Azure DevOps. Tokens stay in a private Azure CLI folder: ${org.tokenStore.path}. Sign out deletes it.`}
        </Callout>
      ) : null}
      {org.method === 'entra' ? <Callout tone="neutral">{ENTRA_SIGN_IN_GUIDE}</Callout> : null}
      {org.method === 'entra' && notice ? <Callout tone="warning">{notice}</Callout> : null}
      <Row gap="sm">
        {org.method === 'entra' && signInUrl ? (
          <Button disabled={read(busy) !== null} onPress={() => openSignIn(signInUrl)}>
            Open sign-in page
          </Button>
        ) : null}
        <Button variant="outline" disabled={read(busy) !== null} onPress={() => cancelSignIn(org.org)}>
          Cancel
        </Button>
      </Row>
    </Stack>
  )
}

function Problem({ org, state }: { org: OrgStatus; state: ProblemState }): OrcaNode {
  const { tone, retry, signOut: offersSignOut } = PROBLEMS[state]
  const idle = read(busy) === null && !read(connecting)
  return (
    <Stack gap="sm">
      <Callout tone={tone}>{org.message ?? STATE_LABEL[state]}</Callout>
      <Row gap="sm" wrap>
        <Button disabled={!idle} onPress={() => reconnect(org)}>
          {retry}
        </Button>
        {offersSignOut ? (
          <Button tone="danger" disabled={!idle} onPress={() => signOut(org.org)}>
            Sign out
          </Button>
        ) : null}
      </Row>
    </Stack>
  )
}

function HubBody({ org }: { org: OrgStatus }): OrcaNode {
  switch (org.state) {
    case 'connected':
      return <Workspace />
    case 'signing-in':
      return <SigningIn org={org} />
    default:
      return <Problem org={org} state={org.state} />
  }
}

function Header({ org, current }: { org: OrgStatus; current: Link }): OrcaNode {
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="sm">
        <Text weight="semibold" truncate>
          {`${current.org} / ${current.projectName}`}
        </Text>
        <IconButton icon="settings" label="Azure DevOps settings" variant="ghost" size="sm" onPress={() => openSettings(org)} />
      </Row>
      <Row gap="sm" align="center" wrap>
        <Text muted size="sm" truncate>
          {current.teamName}
        </Text>
        {org.account ? (
          <Text muted size="sm" truncate>
            {org.state === 'connected' ? `signed in as ${org.account.uniqueName}` : `pinned to ${org.account.uniqueName}`}
          </Text>
        ) : null}
        <Badge tone={STATE_TONE[org.state]}>{STATE_LABEL[org.state]}</Badge>
      </Row>
    </Stack>
  )
}

function Hub({ org, current }: { org: OrgStatus; current: Link }): OrcaNode {
  const error = read(actionError)
  const tabNow = read(tab)
  const details = org.state === 'connected' && showsItemDetails(org, tabNow)
  if (details || (org.state === 'connected' && tabNow === 'wiki')) {
    // Outside Tabs and as tall as the panel, so only their body scrolls, under their header.
    return (
      <Box height="100%" gap="md">
        <Header org={org} current={current} />
        {error ? <Callout tone="danger">{error}</Callout> : null}
        <Workspace />
        {details ? <ItemDetails org={org.org} /> : <WikiTab org={org} />}
      </Box>
    )
  }
  return (
    <Stack gap="md">
      <Header org={org} current={current} />
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <HubBody org={org} />
    </Stack>
  )
}

// Linked to an organization this Orca isn't signed in to, for example after Remove organization.
function SignInToLinked({ current, projectId }: { current: Link; projectId: string }): OrcaNode {
  const error = read(actionError)
  return (
    <Stack gap="md">
      <Text weight="semibold">{`${current.org} / ${current.projectName}`}</Text>
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <LinkError />
      <Callout tone="neutral">{`Sign in to ${current.org} to work with ${current.projectName}.`}</Callout>
      <Row gap="sm" wrap>
        <Button onPress={() => openSetup(`https://dev.azure.com/${current.org}`)}>{`Sign in to ${current.org}`}</Button>
        <Button variant="outline" onPress={() => void unlink(projectId)}>
          Unlink
        </Button>
      </Row>
    </Stack>
  )
}

export default function Panel(): OrcaNode {
  const loaded = read(listing)
  const all = read(orgs)
  const state = read(linkState)
  const current = linkOf(state)
  const org = currentOrg(all, state)
  const shown = read(view)
  const editing = shown === 'settings' && org !== null
  const onScreen = loaded.status === 'ready' && shown !== 'setup' && !editing
  syncWork(org, onScreen)
  syncSprint(org, onScreen)
  syncPrs(org, onScreen)
  syncPipelines(org, onScreen)
  syncShare(org?.org ?? null)
  syncReview(loaded.status === 'ready' && org?.state === 'connected' ? org.org : null)
  syncWiki(loaded.status === 'ready' && org?.state === 'connected' ? org.org : null, current?.projectId ?? null)
  if (loaded.status === 'loading' || state === null) return <Skeleton lines={3} label="Loading Azure DevOps" />
  if (loaded.status === 'failed') {
    return (
      <Stack gap="md">
        <Callout tone="danger">{loaded.message}</Callout>
        <Button onPress={loadOrgs}>Try again</Button>
      </Stack>
    )
  }
  if (shown === 'setup') return <Setup />
  if (state.status !== 'linked' || !current) {
    // The link picker lists connected orgs only, so a sign-in under way shows here until it finishes.
    const signingIn = all.find(each => each.state === 'signing-in')
    const failed = read(actionError)
    return (
      <Stack gap="md">
        {failed ? <Callout tone="danger">{failed}</Callout> : null}
        {signingIn ? (
          <Stack gap="sm">
            <Text weight="semibold">{`Signing in to ${signingIn.org}`}</Text>
            <SigningIn org={signingIn} />
          </Stack>
        ) : null}
        <LinkScreen state={state} all={all} />
      </Stack>
    )
  }
  if (!org) return <SignInToLinked current={current} projectId={state.project.id} />
  if (editing) return <OrgSettings org={org} project={state.project} current={current} />
  return <Hub org={org} current={current} />
}
