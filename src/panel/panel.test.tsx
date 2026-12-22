import { afterEach, assert, hostError, test, type MockRequests, type TestPanel } from 'orca/testing'
import { settings } from 'orca'
import type { LinkState } from '../shared/links'
import { OPEN_LINK_UNAVAILABLE } from '../shared/messages'
import type { OrgStatus } from '../shared/types'
import {
  closeCleanly,
  LINKED_TARGET,
  linkedState,
  mountPanel,
  optionValuesOf,
  ORCA_PROJECT,
  org,
  PROJECTS,
  requestsTo,
  OPEN_SPRINT,
  SETTINGS,
  switchOrg,
  UNLINKED
} from './test-support'

const PAT = 'secret'

const TEAMS: Record<string, { id: string; name: string }[]> = {
  'proj-boards': [{ id: 'team-ops', name: 'Ops' }, { id: 'team-alpha', name: 'Alpha' }],
  'proj-web': [{ id: 'team-web', name: 'Web Team' }, { id: 'team-qa', name: 'QA' }]
}

const SIGN_IN_TO_AN_ORG = { type: 'Button', text: 'Sign in to an organization' }

let panel: TestPanel

afterEach(() => closeCleanly(panel))

async function open(list: OrgStatus[], requests: MockRequests = {}, persisted?: { plugin?: Record<string, unknown> }) {
  const mounted = await mountPanel(list, requests, { persisted })
  panel = mounted.panel
  return mounted.host
}

// No org yet: the link screen's only way forward is setup.
async function openSetupFresh(requests: MockRequests = {}) {
  const host = await open([], requests)
  await panel.press(SIGN_IN_TO_AN_ORG)
  return host
}

const optionValues = (label: string) => optionValuesOf(panel, label)

const summaryText = () => panel.summary().join('\n')

const settingsRequests: MockRequests = {
  'ado.projects': PROJECTS,
  'ado.teams': ({ projectId }) => TEAMS[projectId] ?? []
}

const unlinkedWith = (suggestion: Extract<LinkState, { status: 'unlinked' }>['suggestion']): LinkState => ({ status: 'unlinked', project: ORCA_PROJECT, suggestion })

test('an unlinked Orca project with no orgs offers to sign in, and setup has a way back', async () => {
  await open([])
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
  assert.equal(panel.find({ type: 'Tabs' }), null)
  assert.equal(panel.find({ type: 'Select', label: 'Organization' }), null)

  await panel.press(SIGN_IN_TO_AN_ORG)
  assert.ok(summaryText().includes('Connect Azure DevOps'))
  assert.equal(panel.find({ label: 'Organization' })?.props?.placeholder, 'https://dev.azure.com/your-org')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'azure-cli')
  assert.equal(panel.find({ label: 'Personal access token' }), null)
  assert.ok(panel.find({ text: 'Connect' }))

  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
})

test('connect sends the typed org and method, then offers that org to link', async () => {
  const sent: unknown[] = []
  const host = await openSetupFresh({
    ...settingsRequests,
    'orgs.connect': input => {
      sent.push(input)
      return org('contoso', { method: 'pat' })
    }
  })
  await panel.type({ label: 'Organization' }, 'https://dev.azure.com/contoso')
  await panel.select({ label: 'Sign in with' }, 'pat')
  await panel.type({ label: 'Personal access token' }, PAT)
  assert.equal(JSON.stringify(panel.tree()).includes(PAT), false)
  assert.equal(summaryText().includes(PAT), false)

  await panel.press({ text: 'Connect' })
  assert.deepEqual(sent, [{ orgInput: 'https://dev.azure.com/contoso', method: 'pat', pat: PAT }])
  assert.equal(requestsTo(host, 'orgs.connect')[0]?.timeoutMs, 90000)
  assert.equal(JSON.stringify(panel.tree()).includes(PAT), false)

  await panel.post('orgs.changed', { orgs: [org('contoso', { method: 'pat', tokenStore: { kind: 'orca-secrets' } })] })
  await panel.settled()
  assert.equal(panel.valueOf({ type: 'Select', label: 'Organization' }), 'contoso')
  assert.deepEqual(optionValues('Project'), ['proj-web', 'proj-boards'])
  assert.equal(JSON.stringify([panel.tree(), panel.persisted]).includes(PAT), false)
  assert.deepEqual(host.data(), { storage: {}, settings: {}, secrets: {} })
})

test('connect with the Azure CLI sends no token', async () => {
  const sent: unknown[] = []
  const host = await openSetupFresh({
    'orgs.connect': input => {
      sent.push(input)
      return org('contoso', { state: 'signing-in', account: null })
    }
  })
  await panel.type({ label: 'Organization' }, 'contoso')
  await panel.press({ text: 'Connect' })
  assert.deepEqual(sent, [{ orgInput: 'contoso', method: 'azure-cli' }])
  assert.equal(requestsTo(host, 'orgs.connect')[0]?.timeoutMs, 90000)
})

test('switching away from the token method discards a typed token', async () => {
  const sent: unknown[] = []
  await openSetupFresh({
    'orgs.connect': input => {
      sent.push(input)
      return org('contoso', { state: 'signing-in', account: null })
    }
  })
  await panel.select({ label: 'Sign in with' }, 'pat')
  await panel.type({ label: 'Personal access token' }, PAT)
  await panel.select({ label: 'Sign in with' }, 'azure-cli')
  await panel.select({ label: 'Sign in with' }, 'pat')
  assert.equal(panel.valueOf({ label: 'Personal access token' }), '')
  await panel.type({ label: 'Organization' }, 'contoso')
  await panel.press({ text: 'Connect' })
  assert.deepEqual(sent, [{ orgInput: 'contoso', method: 'pat', pat: '' }])
})

test('Connect stays disabled while a connection request is in flight', async () => {
  let release: (status: OrgStatus) => void = () => {}
  await openSetupFresh({ 'orgs.connect': () => new Promise<OrgStatus>(resolve => (release = resolve)) })
  await panel.type({ label: 'Organization' }, 'contoso')
  const pressing = panel.press({ text: 'Connect' })
  for (let turn = 0; turn < 20 && panel.find({ text: 'Connect' })?.disabled !== true; turn++) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  assert.equal(panel.find({ text: 'Connect' })?.disabled, true)
  assert.ok(panel.find({ type: 'Spinner' }))
  release(org('contoso', { state: 'error', account: null, message: 'Try again.' }))
  await pressing
  assert.equal(panel.find({ text: 'Connect' })?.disabled, false)
})

test('a rejected connect shows the message and discards the token', async () => {
  await openSetupFresh({
    'orgs.connect': () => {
      throw hostError('action_failed', 'Azure DevOps is unreachable.')
    }
  })
  await panel.type({ label: 'Organization' }, 'contoso')
  await panel.select({ label: 'Sign in with' }, 'pat')
  await panel.type({ label: 'Personal access token' }, PAT)
  await panel.press({ text: 'Connect' })
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'danger')
  assert.equal(callout?.text, 'Azure DevOps is unreachable.')
  assert.equal(panel.valueOf({ label: 'Personal access token' }), '')
  assert.equal(panel.find({ text: 'Connect' })?.disabled, false)
  assert.equal(JSON.stringify(panel.tree()).includes(PAT), false)
})

test('a connect that answers with an error status shows its message in setup', async () => {
  await openSetupFresh({ 'orgs.connect': () => org('contoso', { state: 'error', account: null, message: 'Paste a personal access token.' }) })
  await panel.type({ label: 'Organization' }, 'contoso')
  await panel.press({ text: 'Connect' })
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Paste a personal access token.')
  assert.ok(panel.find({ label: 'Organization' }))
  await panel.press({ text: 'Connect' })
  assert.equal(panel.findAll({ type: 'Callout' }).length, 1)
})

test('a first connect the worker gave up on shows its reason in setup, ready to try again', async () => {
  await open([org('contoso', { state: 'signing-in', account: null })])
  await panel.post('orgs.changed', { orgs: [] })
  await panel.post('orgs.connectFailed', {
    org: 'contoso',
    url: 'https://dev.azure.com/contoso',
    method: 'azure-cli',
    message: "Azure DevOps didn't accept that sign-in."
  })
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'danger')
  assert.equal(callout?.text, "Azure DevOps didn't accept that sign-in.")
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/contoso')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'azure-cli')
})

test('a failed first connect shows setup even while other orgs remain', async () => {
  await open([org('contoso'), org('fabrikam', { state: 'signing-in', account: null })], { 'links.state': linkedState('fabrikam') })
  await panel.post('orgs.changed', { orgs: [org('contoso')] })
  await panel.post('orgs.connectFailed', {
    org: 'fabrikam',
    url: 'https://dev.azure.com/fabrikam',
    method: 'pat',
    message: 'Azure DevOps rejected the credentials.'
  })
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Azure DevOps rejected the credentials.')
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/fabrikam')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'pat')
  assert.ok(panel.find({ type: 'Button', text: '‹ Back' }))
})

test('a sign-in under way shows above the link screen with the browser hint and token location', async () => {
  await open([])
  await panel.post('orgs.changed', { orgs: [org('contoso', { state: 'signing-in', account: null })] })
  assert.ok(panel.find({ text: 'Signing in to contoso' }))
  assert.ok(summaryText().includes('Spinner "Finish signing in in your browser…"'))
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'neutral')
  assert.equal(
    callout?.text,
    'Pick the account you use for Azure DevOps. Tokens stay in a private Azure CLI folder: /Users/ada/.orca-azure-devops/az/contoso. Sign out deletes it.'
  )
  assert.ok(panel.find({ text: 'Cancel' }))
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
  assert.equal(panel.find({ type: 'Tabs' }), null)

  await panel.post('orgs.changed', { orgs: [org('contoso')] })
  assert.equal(panel.find({ text: 'Signing in to contoso' }), null)
})

test('a linked org signing in shows the browser hint in the hub', async () => {
  await open([org('contoso', { state: 'signing-in', account: null })])
  assert.ok(summaryText().includes('Spinner "Finish signing in in your browser…"'))
  assert.equal(panel.find({ type: 'Tabs' }), null)
})

test('signing in offers Cancel, which cancels the sign-in with a long timeout and keeps the pin', async () => {
  const host = await open([org('contoso', { state: 'signing-in' })], {
    'orgs.cancel': () => org('contoso', { state: 'disconnected', message: 'Sign-in was cancelled.' })
  })
  await panel.press({ text: 'Cancel' })
  assert.deepEqual(requestsTo(host, 'orgs.cancel'), [{ name: 'orgs.cancel', input: { org: 'contoso' }, timeoutMs: 90000 }])
  assert.deepEqual(requestsTo(host, 'orgs.signOut'), [])
})

test('a failed cancel shows the message', async () => {
  await open([org('contoso', { state: 'signing-in' })], {
    'orgs.cancel': () => {
      throw hostError('action_failed', "Couldn't delete this org's saved sign-in. Sign out to try again.")
    }
  })
  await panel.press({ text: 'Cancel' })
  assert.ok(panel.find({ text: "Couldn't delete this org's saved sign-in. Sign out to try again." }))
  assert.equal(panel.find({ text: 'Cancel' })?.disabled, false)
})

test('mismatch shows a danger callout with both accounts and signs out', async () => {
  const message = 'Signed in as grace@contoso.com, but this org is pinned to ada@contoso.com.'
  const host = await open([org('contoso', { state: 'mismatch', message })], {
    'orgs.signOut': () => org('contoso', { state: 'disconnected', account: null })
  })
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'danger')
  assert.equal(callout?.text, message)
  assert.equal(panel.find({ type: 'Badge' })?.props?.tone, 'danger')
  assert.equal(panel.find({ text: /signed in as/ }), null)
  assert.equal(panel.find({ type: 'Tabs' }), null)

  await panel.press({ text: 'Sign out' })
  const [call] = requestsTo(host, 'orgs.signOut')
  assert.deepEqual(call, { name: 'orgs.signOut', input: { org: 'contoso' }, timeoutMs: 90000 })

  await panel.post('orgs.changed', { orgs: [org('contoso', { state: 'disconnected', account: null, message: 'Signed out.' })] })
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Signed out.')
  assert.ok(panel.find({ text: 'Reconnect' }))
})

test('mismatch Try again reconnects with the same method and never signs out', async () => {
  const message = 'Signed in as grace@contoso.com, but this org is pinned to ada@contoso.com.'
  const host = await open([org('contoso', { state: 'mismatch', message })], {
    'orgs.connect': () => org('contoso', { state: 'signing-in' })
  })
  await panel.press({ text: 'Try again' })
  assert.deepEqual(requestsTo(host, 'orgs.connect').map(call => call.input), [{ orgInput: 'https://dev.azure.com/contoso', method: 'azure-cli' }])
  assert.deepEqual(requestsTo(host, 'orgs.signOut'), [])
})

test('mismatch Try again on a token org asks for a token again and never signs out', async () => {
  const message = 'Signed in as grace@contoso.com, but this org is pinned to ada@contoso.com.'
  const host = await open([org('contoso', { method: 'pat', state: 'mismatch', message, tokenStore: { kind: 'orca-secrets' } })])
  await panel.press({ text: 'Try again' })
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/contoso')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'pat')
  assert.deepEqual(requestsTo(host, 'orgs.signOut'), [])
})

test('expired shows a warning callout and reconnects the Azure CLI org', async () => {
  const sent: unknown[] = []
  await open([org('contoso', { state: 'expired', message: 'Your sign-in expired. Reconnect to continue.' })], {
    'orgs.connect': input => {
      sent.push(input)
      return org('contoso', { state: 'signing-in', account: null })
    }
  })
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'warning')
  assert.equal(callout?.text, 'Your sign-in expired. Reconnect to continue.')
  assert.equal(panel.find({ type: 'Badge' })?.props?.tone, 'warning')

  await panel.press({ text: 'Reconnect' })
  assert.deepEqual(sent, [{ orgInput: 'https://dev.azure.com/contoso', method: 'azure-cli' }])
})

test('reconnecting a token org opens setup with the org filled in', async () => {
  const host = await open([org('contoso', { method: 'pat', state: 'expired', tokenStore: { kind: 'orca-secrets' }, message: 'Your sign-in expired. Reconnect to continue.' })])
  await panel.press({ text: 'Reconnect' })
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/contoso')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'pat')
  assert.equal(panel.valueOf({ label: 'Personal access token' }), '')
  assert.deepEqual(requestsTo(host, 'orgs.connect'), [])
})

test('an error state offers to reconnect or sign out', async () => {
  await open([org('contoso', { state: 'error', message: "Azure DevOps didn't accept that sign-in." })])
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'danger')
  assert.equal(callout?.text, "Azure DevOps didn't accept that sign-in.")
  assert.ok(panel.find({ text: 'Reconnect' }))
  assert.ok(panel.find({ text: 'Sign out' }))
})

test('connected shows the linked project on one row with the sprint and settings icons, and the tabs', async () => {
  await open([org('contoso')])
  assert.ok(panel.find({ text: 'contoso / Fabrikam Web' }))
  assert.ok(panel.find(OPEN_SPRINT))
  assert.equal(panel.find({ text: /signed in as/i }), null)
  assert.equal(panel.find({ type: 'Badge' }), null)
  assert.equal(panel.find({ type: 'Select', label: 'Organization' }), null)
  assert.ok(panel.find(SETTINGS))
  assert.equal(panel.find({ label: 'Add organization' }), null)
  assert.ok(summaryText().includes('Tabs "Azure DevOps": "Pipelines" selected'))
  const tabs = panel.find({ type: 'Tabs' })
  assert.deepEqual(
    panel.findAll({ type: 'Tab' }).map(tab => tab.props?.label),
    ['Pipelines', 'Releases', 'PRs', 'Wiki', 'Actions']
  )
  assert.equal(tabs?.props?.value, 'pipelines')
  await panel.select({ type: 'Tabs' }, 'wiki')
  assert.equal(summaryText().includes('Coming in a later update'), false)
  assert.ok(summaryText().includes('EmptyState "No wikis"'))
})

test('the calendar icon opens the linked team\'s sprint in a full tab, or says why not', async () => {
  const host = await open([org('contoso')], { 'sprint.open': { opened: false, message: 'This team has no sprint.' } })
  assert.equal(panel.find({ text: 'Open board' }), null)
  await panel.press(OPEN_SPRINT)
  assert.deepEqual(requestsTo(host, 'sprint.open').map(call => call.input), [{ org: 'contoso', projectId: LINKED_TARGET.projectId, teamId: LINKED_TARGET.teamId }])
  assert.ok(panel.find({ type: 'Callout', text: 'This team has no sprint.' }))
})

test('the sprint can\'t be opened while signed out, and the header says so', async () => {
  await open([org('contoso', { state: 'disconnected', message: 'Signed out.' })])
  assert.equal(panel.find(OPEN_SPRINT), null)
  assert.equal(panel.find({ type: 'Badge' })?.text, 'Signed out')
})

test('a tab saved before Work and Sprint went away shows Pipelines', async () => {
  const mounted = await mountPanel([org('contoso')], {}, { persisted: { workspace: { tab: 'sprint' } } })
  panel = mounted.panel
  assert.equal(panel.find({ type: 'Tabs' })?.props?.value, 'pipelines')
})

test('settings name the pinned account when the org is expired, mismatched or signed out', async () => {
  const states: Partial<OrgStatus>[] = [
    { state: 'expired', message: 'Your sign-in expired. Reconnect to continue.' },
    { state: 'mismatch', message: 'Signed in as grace@contoso.com, but this org is pinned to ada@contoso.com.' },
    { state: 'disconnected', message: 'Signed out.' }
  ]
  for (const over of states) {
    await open([org('contoso', over)])
    await panel.press(SETTINGS)
    assert.ok(panel.find({ text: 'Pinned to ada@contoso.com' }), over.state)
    assert.equal(panel.find({ text: /^Signed in as/ }), null, over.state)
    await closeCleanly(panel)
  }
  await open([org('contoso', { state: 'disconnected', account: null })])
  await panel.press(SETTINGS)
  assert.equal(panel.find({ text: /^Pinned to/ }), null, 'nothing pinned, nothing named')
})

test('the chosen tab persists per workspace', async () => {
  await open([org('contoso')])
  await panel.select({ label: 'Azure DevOps' }, 'prs')
  assert.equal(panel.valueOf({ label: 'Azure DevOps' }), 'prs')
  assert.equal(panel.persisted.workspace.tab, 'prs')
})

test('the hub follows the link of the focused workspace and remembers no org of its own', async () => {
  await open([org('contoso'), org('fabrikam')])
  assert.ok(panel.find({ text: 'contoso / Fabrikam Web' }))

  await switchOrg(panel, 'fabrikam', { projectId: 'proj-boards', projectName: 'Boards', teamId: 'team-ops', teamName: 'Ops' })
  assert.ok(panel.find({ text: 'fabrikam / Boards' }))
  await panel.press(SETTINGS)
  assert.ok(panel.find({ text: 'Signed in as ada@fabrikam.com' }))
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.equal(panel.persisted.plugin.activeOrg, undefined)

  await panel.post('links.changed', UNLINKED)
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
  assert.equal(panel.find({ type: 'Tabs' }), null)
})

test('with no focused workspace the panel asks for one', async () => {
  await open([org('contoso')], { 'links.state': { status: 'noWorkspace' } })
  assert.ok(panel.find({ type: 'EmptyState', label: 'Open a workspace' }))
  assert.equal(panel.find({ type: 'Tabs' }), null)
})

test('a link state that cannot load says why and asks for a workspace', async () => {
  await open([org('contoso')], {
    'links.state': () => {
      throw hostError('action_failed', "Couldn't read the focused workspace.")
    }
  })
  assert.ok(panel.find({ type: 'EmptyState', label: 'Open a workspace' }))
})

test('the link picker lists the connected orgs, then projects and teams, and links with the default team', async () => {
  const sent: unknown[] = []
  const host = await open([org('contoso'), org('fabrikam', { state: 'expired' })], {
    ...settingsRequests,
    'links.state': UNLINKED,
    'links.set': input => {
      sent.push(input)
      return linkedState('contoso')
    }
  })
  await panel.settled()
  assert.deepEqual(optionValues('Organization'), ['contoso'])
  assert.equal(panel.valueOf({ type: 'Select', label: 'Organization' }), 'contoso', 'the only connected org is chosen')
  assert.deepEqual(requestsTo(host, 'ado.projects').map(call => call.input), [{ org: 'contoso' }])
  assert.deepEqual(optionValues('Project'), ['proj-web', 'proj-boards'])
  assert.equal(panel.find({ label: 'Team' }), null)
  assert.equal(panel.find({ type: 'Button', text: 'Link' })?.disabled, true)

  await panel.select({ label: 'Project' }, 'proj-web')
  await panel.settled()
  assert.deepEqual(requestsTo(host, 'ado.teams').map(call => call.input), [{ org: 'contoso', projectId: 'proj-web' }])
  assert.deepEqual(optionValues('Team'), ['@default', 'team-web', 'team-qa'])
  assert.equal(panel.valueOf({ label: 'Team' }), '@default')

  await panel.press({ type: 'Button', text: 'Link' })
  assert.deepEqual(sent, [{ orcaProjectId: ORCA_PROJECT.id, org: 'contoso', projectId: 'proj-web' }])
  assert.ok(panel.find({ type: 'Tabs' }))
  assert.ok(panel.find({ text: 'contoso / Fabrikam Web' }))
})

test('the link picker sends a chosen team, and a refused link shows why and keeps the picks', async () => {
  const sent: unknown[] = []
  await open([org('contoso')], {
    ...settingsRequests,
    'links.state': UNLINKED,
    'links.set': input => {
      sent.push(input)
      throw hostError('bad_request', 'That team is not in the project.')
    }
  })
  await panel.settled()
  await panel.select({ label: 'Project' }, 'proj-boards')
  await panel.settled()
  await panel.select({ label: 'Team' }, 'team-alpha')
  await panel.press({ type: 'Button', text: 'Link' })
  assert.deepEqual(sent, [{ orcaProjectId: ORCA_PROJECT.id, org: 'contoso', projectId: 'proj-boards', teamId: 'team-alpha' }])
  assert.equal(panel.find({ type: 'Callout' })?.text, 'That team is not in the project.')
  assert.equal(panel.valueOf({ label: 'Project' }), 'proj-boards')
  assert.equal(panel.valueOf({ label: 'Team' }), 'team-alpha')
  assert.equal(panel.find({ type: 'Tabs' }), null)
})

test('projects that cannot load show the message in the link screen', async () => {
  await open([org('contoso')], {
    'links.state': UNLINKED,
    'ado.projects': () => {
      throw hostError('action_failed', "Your account can't access this in Azure DevOps.")
    }
  })
  assert.equal(panel.find({ type: 'Callout' })?.text, "Your account can't access this in Azure DevOps.")
  assert.equal(panel.find({ label: 'Project' }), null)
})

test('long project and team lists stop at 500 entries', async () => {
  const many = Array.from({ length: 501 }, (_, index) => ({ id: `item-${index}`, name: `Item ${index}` }))
  await open([org('contoso')], { 'links.state': UNLINKED, 'ado.projects': many, 'ado.teams': many })
  await panel.settled()
  assert.equal(optionValues('Project').length, 500)
  await panel.select({ label: 'Project' }, 'item-0')
  await panel.settled()
  assert.equal(optionValues('Team').length, 500, "the project's default team and the first 499 teams")
})

test('the remote suggests a link in one press', async () => {
  const sent: unknown[] = []
  await open([org('contoso')], {
    ...settingsRequests,
    'links.state': unlinkedWith({ org: 'contoso', projectName: 'Fabrikam Web', repo: 'web' }),
    'links.set': input => {
      sent.push(input)
      return linkedState('contoso')
    }
  })
  assert.ok(panel.find({ text: "This repository's remote is in contoso / Fabrikam Web." }))
  assert.ok(panel.find({ text: 'Or pick another project:' }))
  await panel.press({ type: 'Button', text: 'Link to contoso / Fabrikam Web' })
  assert.deepEqual(sent, [{ orcaProjectId: ORCA_PROJECT.id, org: 'contoso', projectName: 'Fabrikam Web' }])
  assert.ok(panel.find({ type: 'Tabs' }))
})

test('a suggestion in an org Orca is not signed in to offers to sign in there', async () => {
  const host = await open([], { 'links.state': unlinkedWith({ org: 'Fabrikam', projectName: 'Mobile', repo: 'app' }) })
  assert.equal(panel.find({ type: 'Button', text: 'Link to Fabrikam / Mobile' }), null)
  await panel.press({ type: 'Button', text: 'Sign in to Fabrikam' })
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/Fabrikam')
  assert.deepEqual(requestsTo(host, 'orgs.connect'), [])
})

test('a suggestion in an org that needs reconnecting reconnects it', async () => {
  const host = await open([org('fabrikam', { state: 'expired' })], {
    'links.state': unlinkedWith({ org: 'Fabrikam', projectName: 'Mobile', repo: 'app' }),
    'orgs.connect': () => org('fabrikam', { state: 'signing-in', account: null })
  })
  await panel.press({ type: 'Button', text: 'Sign in to Fabrikam' })
  assert.deepEqual(requestsTo(host, 'orgs.connect').map(call => call.input), [{ orgInput: 'https://dev.azure.com/fabrikam', method: 'azure-cli' }])
})

test('Sign in to another organization opens setup and Back returns to the link screen', async () => {
  await open([org('contoso')], { ...settingsRequests, 'links.state': UNLINKED })
  await panel.press({ type: 'Button', text: 'Sign in to another organization' })
  assert.equal(panel.valueOf({ label: 'Organization' }), '')
  assert.ok(summaryText().includes('Connect Azure DevOps'))
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
})

test('focusing another Orca project clears the half-made picks', async () => {
  await open([org('contoso'), org('fabrikam')], { ...settingsRequests, 'links.state': UNLINKED })
  await panel.select({ label: 'Organization' }, 'fabrikam')
  await panel.settled()
  await panel.select({ label: 'Project' }, 'proj-boards')
  await panel.settled()
  await panel.post('links.changed', { status: 'unlinked', project: { id: 'orca-api', name: 'api', path: '/repos/api' }, suggestion: null })
  assert.ok(panel.find({ type: 'Heading', text: 'Link api to Azure DevOps' }))
  assert.equal(panel.valueOf({ type: 'Select', label: 'Organization' }), '')
  assert.equal(panel.find({ label: 'Project' }), null)
})

test('a link to an org Orca is no longer signed in to offers to sign in there or unlink', async () => {
  const host = await open([org('contoso')], { 'links.remove': () => UNLINKED })
  await panel.post('orgs.changed', { orgs: [] })
  assert.equal(panel.find({ type: 'Tabs' }), null)
  assert.equal(panel.find({ type: 'Callout' })?.text, 'Sign in to contoso to work with Fabrikam Web.')

  await panel.press({ type: 'Button', text: 'Unlink' })
  assert.deepEqual(requestsTo(host, 'links.remove').map(call => call.input), [{ orcaProjectId: ORCA_PROJECT.id }])
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
})

test('Sign in to the linked org opens setup with it filled in', async () => {
  await open([org('contoso')])
  await panel.post('orgs.changed', { orgs: [] })
  await panel.press({ type: 'Button', text: 'Sign in to contoso' })
  assert.equal(panel.valueOf({ label: 'Organization' }), 'https://dev.azure.com/contoso')
})

test('a failed first load shows the message and can be retried', async () => {
  let attempts = 0
  await open([], {
    'links.state': linkedState('contoso'),
    'orgs.list': () => {
      attempts += 1
      if (attempts === 1) throw hostError('unavailable', 'The Azure DevOps worker is not running.')
      return [org('contoso')]
    }
  })
  assert.equal(panel.find({ type: 'Callout' })?.text, 'The Azure DevOps worker is not running.')
  await panel.press({ text: 'Try again' })
  assert.ok(panel.find({ type: 'Tabs' }))
})

test('org settings show where the tokens live', async () => {
  await open([org('contoso')], settingsRequests)
  await panel.press(SETTINGS)
  assert.ok(panel.find({ text: 'Organization contoso' }))
  assert.ok(panel.find({ text: 'Tokens: /Users/ada/.orca-azure-devops/az/contoso' }))
  await closeCleanly(panel)

  await open([org('contoso', { method: 'pat', tokenStore: { kind: 'orca-secrets' } })], settingsRequests)
  await panel.press(SETTINGS)
  assert.ok(panel.find({ text: "Tokens: Orca's encrypted secrets" }))
})

test('settings show the link and save another team', async () => {
  const sent: unknown[] = []
  const qa = { ...LINKED_TARGET, teamId: 'team-qa', teamName: 'QA' }
  const host = await open([org('contoso')], {
    ...settingsRequests,
    'links.set': input => {
      sent.push(input)
      return linkedState('contoso', qa)
    }
  })
  await panel.press(SETTINGS)
  assert.ok(panel.find({ type: 'Heading', text: 'Azure DevOps settings' }))
  assert.ok(panel.find({ text: 'web is linked to contoso / Fabrikam Web.' }))
  assert.deepEqual(requestsTo(host, 'ado.teams').map(call => call.input), [{ org: 'contoso', projectId: 'proj-web' }])
  assert.deepEqual(optionValues('Team'), ['team-web', 'team-qa'])
  assert.equal(panel.valueOf({ label: 'Team' }), 'team-web')

  await panel.select({ label: 'Team' }, 'team-qa')
  assert.deepEqual(sent, [{ orcaProjectId: ORCA_PROJECT.id, org: 'contoso', projectId: 'proj-web', teamId: 'team-qa' }])
  assert.equal(panel.valueOf({ label: 'Team' }), 'team-qa')
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.ok(panel.find(OPEN_SPRINT))
})

test('a linked team missing from the list still shows as chosen', async () => {
  await open([org('contoso')], { ...settingsRequests, 'ado.teams': [{ id: 'team-qa', name: 'QA' }] })
  await panel.press(SETTINGS)
  assert.deepEqual(optionValues('Team'), ['team-web', 'team-qa'])
  assert.equal(panel.valueOf({ label: 'Team' }), 'team-web')
})

test('a failed team save shows the worker message', async () => {
  await open([org('contoso')], {
    ...settingsRequests,
    'links.set': () => {
      throw hostError('action_failed', 'That project or team no longer exists.')
    }
  })
  await panel.press(SETTINGS)
  await panel.select({ label: 'Team' }, 'team-qa')
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'danger')
  assert.equal(callout?.text, 'That project or team no longer exists.')
})

test('Unlink asks for a second press, then unlinks and shows the link screen', async () => {
  const host = await open([org('contoso')], { ...settingsRequests, 'links.remove': () => UNLINKED })
  await panel.press(SETTINGS)
  await panel.press({ type: 'Button', text: 'Unlink' })
  assert.deepEqual(requestsTo(host, 'links.remove'), [])
  await panel.press({ type: 'Button', text: 'Cancel' })
  assert.ok(panel.find({ type: 'Button', text: 'Unlink' }))

  await panel.press({ type: 'Button', text: 'Unlink' })
  await panel.press({ type: 'Button', text: 'Confirm unlink' })
  assert.deepEqual(requestsTo(host, 'links.remove').map(call => call.input), [{ orcaProjectId: ORCA_PROJECT.id }])
  assert.ok(panel.find({ type: 'Heading', text: 'Link web to Azure DevOps' }))
})

test('settings shows why the teams could not load and still offers sign out', async () => {
  await open([org('contoso')], {
    'ado.teams': () => {
      throw hostError('action_failed', "Your account can't access this in Azure DevOps.")
    }
  })
  await panel.press(SETTINGS)
  assert.equal(panel.find({ type: 'Callout' })?.text, "Your account can't access this in Azure DevOps.")
  assert.ok(panel.find({ text: 'Team: Web Team' }))
  assert.ok(panel.find({ text: 'Sign out' }))
})

test('settings for an org that is not connected skips the team list', async () => {
  const host = await open([org('contoso', { state: 'signing-in', account: null })], settingsRequests)
  await panel.press(SETTINGS)
  assert.deepEqual(requestsTo(host, 'ado.teams'), [])
  assert.equal(panel.find({ label: 'Team' }), null)
  assert.ok(panel.find({ text: 'Team: Web Team' }))
  assert.ok(panel.find({ text: 'Sign out' }))
  assert.ok(panel.find({ text: 'Remove organization' }))
})

test('settings opened while signing in load the teams once the org connects', async () => {
  const host = await open([org('contoso', { state: 'signing-in', account: null })], settingsRequests)
  await panel.press(SETTINGS)
  assert.deepEqual(requestsTo(host, 'ado.teams'), [])

  await panel.post('orgs.changed', { orgs: [org('contoso')] })
  assert.equal(requestsTo(host, 'ado.teams').length, 1)
  assert.deepEqual(optionValues('Team'), ['team-web', 'team-qa'])

  await panel.post('orgs.changed', { orgs: [org('contoso')] })
  assert.equal(requestsTo(host, 'ado.teams').length, 1)
})

test('settings signs out with a long timeout and returns to the hub', async () => {
  const host = await open([org('contoso')], {
    ...settingsRequests,
    'orgs.signOut': () => org('contoso', { state: 'disconnected', account: null })
  })
  await panel.press(SETTINGS)
  await panel.press({ text: 'Sign out' })
  const [call] = requestsTo(host, 'orgs.signOut')
  assert.deepEqual(call, { name: 'orgs.signOut', input: { org: 'contoso' }, timeoutMs: 90000 })
  assert.equal(panel.find({ type: 'Heading', text: 'Azure DevOps settings' }), null)
  assert.ok(panel.find(SETTINGS))
})

test('settings removes the org with a long timeout, and the link then asks to sign in again', async () => {
  const host = await open([org('contoso'), org('fabrikam')], {
    ...settingsRequests,
    'orgs.remove': () => ({ ok: true as const })
  })
  await panel.press(SETTINGS)
  await panel.press({ text: 'Remove organization' })
  await panel.press({ text: 'Confirm remove' })
  const [call] = requestsTo(host, 'orgs.remove')
  assert.deepEqual(call, { name: 'orgs.remove', input: { org: 'contoso' }, timeoutMs: 90000 })

  await panel.post('orgs.changed', { orgs: [org('fabrikam')] })
  assert.equal(panel.find({ type: 'Heading', text: 'Azure DevOps settings' }), null)
  assert.ok(panel.find({ type: 'Button', text: 'Sign in to contoso' }))
})

test('a failed sign out shows the message and keeps the buttons', async () => {
  await open([org('contoso')], {
    ...settingsRequests,
    'orgs.signOut': () => {
      throw hostError('action_failed', "Couldn't delete this org's saved sign-in. Sign out to try again.")
    }
  })
  await panel.press(SETTINGS)
  await panel.press({ text: 'Sign out' })
  assert.equal(panel.find({ type: 'Callout' })?.text, "Couldn't delete this org's saved sign-in. Sign out to try again.")
  assert.equal(panel.find({ text: 'Sign out' })?.disabled, false)
})

test('a failed remove of the last org still shows why once the org is gone', async () => {
  const reason = "Couldn't delete this org's saved sign-in. It will be retried the next time Orca starts the plugin."
  await open([org('contoso')], {
    ...settingsRequests,
    'orgs.remove': () => {
      throw hostError('action_failed', reason)
    }
  })
  await panel.press(SETTINGS)
  await panel.press({ text: 'Remove organization' })
  await panel.press({ text: 'Confirm remove' })
  await panel.post('orgs.changed', { orgs: [] })
  assert.ok(panel.find({ type: 'Button', text: 'Sign in to contoso' }))
  const callout = panel.findAll({ type: 'Callout' }).find(each => each.props?.tone === 'danger')
  assert.equal(callout?.text, reason)
})

test('settings has a way back', async () => {
  await open([org('contoso')], settingsRequests)
  await panel.press(SETTINGS)
  await panel.press({ type: 'Button', text: '‹ Back' })
  assert.ok(panel.find({ type: 'Tabs' }))
})

test('Remove organization asks for a second press before it removes anything', async () => {
  const host = await open([org('contoso')], { ...settingsRequests, 'orgs.remove': () => ({ ok: true as const }) })
  await panel.press(SETTINGS)
  await panel.press({ text: 'Remove organization' })
  assert.deepEqual(requestsTo(host, 'orgs.remove'), [])
  assert.equal(panel.find({ text: 'Remove organization' }), null)
  assert.ok(panel.find({ text: 'Confirm remove' }))

  await panel.press({ text: 'Cancel' })
  assert.deepEqual(requestsTo(host, 'orgs.remove'), [])
  assert.ok(panel.find({ text: 'Remove organization' }))
  assert.equal(panel.find({ text: 'Confirm remove' }), null)

  await panel.press({ text: 'Remove organization' })
  await panel.press({ type: 'Button', text: '‹ Back' })
  await panel.press(SETTINGS)
  assert.ok(panel.find({ text: 'Remove organization' }))
})

const SIGN_IN_URL =
  'https://login.microsoftonline.com/0f0e0d0c-0b0a-4908-8706-050403020100/oauth2/v2.0/authorize?client_id=6a1d3b5c-7e9f-4b2d-8c4a-1f3e5d7b9a20&code_challenge=Zm9vYmFy&code_challenge_method=S256&state=st-1'
const CLIENT_ID = '6a1d3b5c-7e9f-4b2d-8c4a-1f3e5d7b9a20'
const APP_ID_HINT = 'Uses the app (client) ID in Settings → Azure DevOps. An admin registers the app once; the README explains how.'
const SIGN_IN_GUIDE =
  "Press Open sign-in page and pick the account you use for Azure DevOps. Orca asks before it opens login.microsoftonline.com. Tokens stay in Orca's encrypted secrets. Sign out deletes them. If Microsoft shows an error instead of the account picker, note its AADSTS code, press Cancel and see the README's troubleshooting."
const NOT_OPENED = "The sign-in page wasn't opened. Press Open sign-in page to try again."
const OPEN_SIGN_IN = { type: 'Button', text: 'Open sign-in page' }

const microsoft = (over: Partial<OrgStatus> = {}) => org('contoso', { method: 'entra', tokenStore: { kind: 'orca-secrets' }, ...over })
const startingSignIn = () => microsoft({ state: 'signing-in', account: null })
const waitingOnBrowser = () => ({ ...startingSignIn(), signInUrl: SIGN_IN_URL })

const warnings = () => panel.findAll({ type: 'Callout' }).filter(callout => callout.props?.tone === 'warning')

function assertNoSignInAddress(): void {
  for (const shown of [JSON.stringify(panel.tree()), JSON.stringify(panel.persisted), summaryText()]) {
    assert.equal(shown.includes('login.microsoftonline.com/'), false)
    assert.equal(shown.includes(CLIENT_ID), false)
    assert.equal(shown.includes('code_challenge'), false)
  }
}

test('the Microsoft option sends method entra and shows where the app ID comes from', async () => {
  const sent: unknown[] = []
  await openSetupFresh({
    'orgs.connect': input => {
      sent.push(input)
      return startingSignIn()
    }
  })
  assert.deepEqual(optionValues('Sign in with'), ['azure-cli', 'entra', 'pat'])
  assert.equal(panel.find({ text: APP_ID_HINT }), null)

  await panel.select({ label: 'Sign in with' }, 'entra')
  assert.equal(panel.valueOf({ label: 'Sign in with' }), 'entra')
  const hint = panel.find({ type: 'Text', text: APP_ID_HINT })
  assert.equal(hint?.props?.muted, true)
  assert.equal(hint?.props?.size, 'sm')
  assert.equal(panel.find({ label: 'Personal access token' }), null)

  await panel.select({ label: 'Sign in with' }, 'pat')
  assert.equal(panel.find({ text: APP_ID_HINT }), null)
  await panel.select({ label: 'Sign in with' }, 'entra')

  await panel.type({ label: 'Organization' }, 'https://dev.azure.com/contoso')
  await panel.press({ text: 'Connect' })
  assert.deepEqual(sent, [{ orgInput: 'https://dev.azure.com/contoso', method: 'entra' }])
})

test('signing in with Microsoft opens the sign-in page from a press and never shows its address', async () => {
  const host = await open([waitingOnBrowser()])
  host.respond('shell.openExternal', { opened: true })
  assert.ok(summaryText().includes('Spinner "Finish signing in in your browser…"'))
  const callout = panel.find({ type: 'Callout' })
  assert.equal(callout?.props?.tone, 'neutral')
  assert.equal(callout?.text, SIGN_IN_GUIDE)
  assert.ok(callout?.text?.includes('note its AADSTS code'))
  assert.ok(panel.find({ text: 'Cancel' }))
  assert.equal(panel.find({ type: 'Tabs' }), null)
  assertNoSignInAddress()
  assert.deepEqual(host.callsOf('shell.openExternal'), [])

  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: SIGN_IN_URL }])
  assert.deepEqual(warnings(), [])
  assertNoSignInAddress()
})

test('a Microsoft sign-in with no page to open yet offers only Cancel', async () => {
  await open([startingSignIn()])
  assert.equal(panel.find({ type: 'Callout' })?.text, SIGN_IN_GUIDE)
  assert.equal(panel.find(OPEN_SIGN_IN), null)
  assert.ok(panel.find({ text: 'Cancel' }))

  await panel.post('orgs.changed', { orgs: [waitingOnBrowser()] })
  assert.ok(panel.find(OPEN_SIGN_IN))
  await panel.post('orgs.changed', { orgs: [startingSignIn()] })
  assert.equal(panel.find(OPEN_SIGN_IN), null)
})

test('an Azure CLI sign-in keeps its own callout and offers no sign-in page', async () => {
  await open([org('contoso', { state: 'signing-in', account: null })])
  assert.equal(panel.find(OPEN_SIGN_IN), null)
  assert.ok(panel.find({ type: 'Callout' })?.text?.startsWith('Pick the account you use for Azure DevOps.'))
})

test("a sign-in page Orca didn't open says so and the button stays", async () => {
  const host = await open([waitingOnBrowser()])
  host.respond('shell.openExternal', { opened: false, reason: 'cancelled' })
  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(warnings().map(callout => callout.text), [NOT_OPENED])
  assert.equal(panel.find(OPEN_SIGN_IN)?.disabled, false)

  host.respond('shell.openExternal', { opened: false, reason: 'consent-unavailable' })
  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(warnings().map(callout => callout.text), [OPEN_LINK_UNAVAILABLE])
  assert.equal(panel.find(OPEN_SIGN_IN)?.disabled, false)

  host.respond('shell.openExternal', { opened: true })
  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(warnings(), [])
  assert.equal(host.callsOf('shell.openExternal').length, 3)

  host.respond('shell.openExternal', { opened: false, reason: 'cancelled' })
  await panel.press(OPEN_SIGN_IN)
  assert.equal(warnings().length, 1)
  await panel.post('orgs.changed', { orgs: [microsoft()] })
  await panel.post('orgs.changed', { orgs: [waitingOnBrowser()] })
  assert.deepEqual(warnings(), [], 'the next attempt starts without the old notice')
})

test('a sign-in page Orca refuses to open shows the error message', async () => {
  const host = await open([waitingOnBrowser()])
  host.respond('shell.openExternal', () => {
    throw hostError('action_failed', 'Orca could not open the link.')
  })
  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(warnings().map(callout => callout.text), ['Orca could not open the link.'])
  assert.equal(panel.find(OPEN_SIGN_IN)?.disabled, false)
  assertNoSignInAddress()
})

test('an answer about the sign-in page that arrives after the attempt ended shows nothing', async () => {
  const host = await open([waitingOnBrowser()])
  let answer: (result: { opened: false; reason: 'cancelled' }) => void = () => {}
  let asked = false
  host.respond(
    'shell.openExternal',
    () =>
      new Promise(resolve => {
        asked = true
        answer = resolve
      })
  )
  const pressing = panel.press(OPEN_SIGN_IN)
  for (let turn = 0; turn < 20 && !asked; turn++) await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(asked, true)
  const ending = panel.post('orgs.changed', { orgs: [microsoft({ state: 'disconnected', account: null, message: 'Sign-in was cancelled.' })] })
  answer({ opened: false, reason: 'cancelled' })
  await Promise.all([pressing, ending])
  await panel.post('orgs.changed', { orgs: [waitingOnBrowser()] })
  assert.deepEqual(warnings(), [])
})

test('Open sign-in page is disabled while Cancel is working', async () => {
  let release: (status: OrgStatus) => void = () => {}
  await open([waitingOnBrowser()], { 'orgs.cancel': () => new Promise<OrgStatus>(resolve => (release = resolve)) })
  const cancelling = panel.press({ text: 'Cancel' })
  for (let turn = 0; turn < 20 && panel.find(OPEN_SIGN_IN)?.disabled !== true; turn++) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  assert.equal(panel.find(OPEN_SIGN_IN)?.disabled, true)
  release(microsoft({ state: 'disconnected', message: 'Sign-in was cancelled.' }))
  await cancelling
})

test("a connected Microsoft org shows signed in as its account and its tokens in Orca's secrets", async () => {
  await open([microsoft()], settingsRequests)
  assert.equal(panel.find(OPEN_SIGN_IN), null)
  await panel.press(SETTINGS)
  assert.ok(panel.find({ text: 'Signed in as ada@contoso.com' }))
  assert.equal(panel.find({ type: 'Badge' })?.text, 'Connected')
  assert.ok(panel.find({ text: "Tokens: Orca's encrypted secrets" }))
})

test('Reconnect on an expired Microsoft org connects again without the setup form', async () => {
  const host = await open([microsoft({ state: 'expired', message: 'Your sign-in expired. Reconnect to continue.' })], {
    'orgs.connect': () => startingSignIn()
  })
  assert.equal(panel.find({ type: 'Callout' })?.props?.tone, 'warning')
  await panel.press({ text: 'Reconnect' })
  assert.deepEqual(
    requestsTo(host, 'orgs.connect').map(call => call.input),
    [{ orgInput: 'https://dev.azure.com/contoso', method: 'entra' }]
  )
  assert.equal(panel.find({ label: 'Organization' }), null)

  host.respond('shell.openExternal', { opened: true })
  await panel.post('orgs.changed', { orgs: [waitingOnBrowser()] })
  await panel.press(OPEN_SIGN_IN)
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: SIGN_IN_URL }])
})

const AI_CREDITS = { type: 'Link', text: 'AI credits' }

test('the hub ends with an AI credits link that opens the default page, on every tab', async () => {
  const mounted = await mountPanel([org('contoso')])
  panel = mounted.panel
  assert.equal(panel.find(AI_CREDITS)?.props?.href, 'https://hts.siemens-healthineers.com:444/myaicredits/')
  await panel.select({ type: 'Tabs' }, 'wiki')
  assert.ok(panel.find(AI_CREDITS))
  await panel.press(AI_CREDITS)
  assert.deepEqual(mounted.host.callsOf('shell.openExternal'), [{ url: 'https://hts.siemens-healthineers.com:444/myaicredits/' }])
})

test('the AI credits link follows its setting, and an empty or non-web value hides it', async () => {
  const custom = await mountPanel([org('contoso')], {}, { settings: { aiCreditsUrl: ' https://example.com/credits ' } })
  panel = custom.panel
  assert.equal(panel.find(AI_CREDITS)?.props?.href, 'https://example.com/credits')
  for (const value of ['', 'javascript:alert(1)', 'example.com']) {
    await settings.set('aiCreditsUrl', value)
    await panel.settled()
    assert.equal(panel.find(AI_CREDITS), null, value)
  }
  await settings.set('aiCreditsUrl', 'https://example.com/again')
  await panel.settled()
  assert.equal(panel.find(AI_CREDITS)?.props?.href, 'https://example.com/again')
})
