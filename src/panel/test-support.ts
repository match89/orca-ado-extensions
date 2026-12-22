import { assert, mockHost, mount, type MockRequests, type TestPanel, type TreeSnapshot } from 'orca/testing'
import type { JsonValue } from 'orca'
import { APPROVAL_TEMPLATE } from '../shared/share/approval-items'
import { PR_TEMPLATE } from '../shared/share/template'
import type { Link, LinkState } from '../shared/links'
import type { BoardsTarget, OrgStatus } from '../shared/types'
import { NO_FAMILIES } from '../shared/work'
import * as panelModule from './panel'
import { runsSnapshotOf } from './pipelines/fixtures'
import { snapshotOf } from './prs/fixtures'
import { reviewOf } from '../pr/fixtures'

export const SETTINGS = { label: 'Azure DevOps settings' }
export const OPEN_SPRINT = { label: 'Open sprint' }

export const PROJECTS = [
  { id: 'proj-web', name: 'Web' },
  { id: 'proj-boards', name: 'Boards' }
]

export const ORCA_PROJECT = { id: 'orca-web', name: 'web', path: '/repos/web' }
export const LINKED_TARGET: BoardsTarget = { projectId: 'proj-web', projectName: 'Fabrikam Web', teamId: 'team-web', teamName: 'Web Team' }

export function linkTo(orgName: string, target: BoardsTarget = LINKED_TARGET): Link {
  return { org: orgName, ...target }
}

export function linkedState(orgName: string, target?: BoardsTarget): LinkState {
  return { status: 'linked', project: ORCA_PROJECT, link: linkTo(orgName, target) }
}

export const UNLINKED: LinkState = { status: 'unlinked', project: ORCA_PROJECT, suggestion: null }

// The focused Orca project is linked to the first org, at its boards target when it has one.
export function defaultLinkState(orgs: readonly OrgStatus[]): LinkState {
  const first = orgs[0]
  return first ? linkedState(first.org, first.boards ?? undefined) : UNLINKED
}

// The focused workspace moves to an Orca project linked to another org.
export function switchOrg(panel: TestPanel, orgName: string, target?: BoardsTarget): Promise<void> {
  return panel.post('links.changed', linkedState(orgName, target))
}

export type TestHost = ReturnType<typeof mockHost>

export interface MountOptions {
  visible?: boolean
  persisted?: { plugin?: Record<string, unknown>; workspace?: Record<string, unknown> }
  module?: Parameters<typeof mount>[0]
  settings?: Record<string, JsonValue>
}

export function org(name: string, over: Partial<OrgStatus> = {}): OrgStatus {
  return {
    org: name,
    url: `https://dev.azure.com/${name}`,
    method: 'azure-cli',
    state: 'connected',
    account: { adoId: `u-${name}`, uniqueName: `ada@${name}.com`, displayName: 'Ada Lovelace', tenantId: null, objectId: null },
    tokenStore: { kind: 'az-profile', path: `/Users/ada/.orca-azure-devops/az/${name}` },
    boards: null,
    codeProjects: 'all',
    ...over
  }
}

export async function mountPanel(orgs: OrgStatus[], requests: MockRequests = {}, options: MountOptions = {}) {
  const host = mockHost({
    settings: options.settings,
    requests: {
      'orgs.list': orgs,
      'links.state': defaultLinkState(orgs),
      'ui.visibility': { ok: true },
      'work.snapshot': input => ({ org: input.org, board: null, mine: [], other: [], nudges: [], families: NO_FAMILIES, updatedAt: 0, stale: false }),
      'work.itemWorkspace': { workspace: null },
      'prs.snapshot': input => snapshotOf({ org: input.org, updatedAt: 0 }),
      'reviews.open': input => reviewOf({ key: input }),
      'runs.snapshot': input => runsSnapshotOf({ org: input.org, updatedAt: 0 }),
      'wiki.list': [],
      'wiki.drafts': [],
      'wiki.openInTab': { opened: true, message: '' },
      'share.prefs': input => ({
        template: input.kind === 'approval' ? APPROVAL_TEMPLATE : PR_TEMPLATE,
        channels: [],
        prefs: { destinations: [{ kind: 'copy' }] },
        tenantId: null
      }),
      ...requests
    }
  })
  const panel = await mount(options.module ?? panelModule, { host, visible: options.visible, persisted: options.persisted })
  return { host, panel }
}

export async function closeCleanly(panel: TestPanel): Promise<void> {
  const issues = { errors: panel.errors, warnings: panel.warnings, refusals: panel.refusals }
  await panel.unmount()
  assert.deepEqual(issues, { errors: [], warnings: [], refusals: [] })
}

export async function reloadPanel(
  previous: TestPanel,
  orgs: OrgStatus[],
  requests: MockRequests = {},
  options: Pick<MountOptions, 'module' | 'visible'> = {}
): Promise<{ host: TestHost; panel: TestPanel }> {
  const persisted = { plugin: { ...previous.persisted.plugin }, workspace: { ...previous.persisted.workspace } }
  await closeCleanly(previous)
  return mountPanel(orgs, requests, { ...options, persisted })
}

export const requestsTo = (host: TestHost, name: string) =>
  (host.callsOf('plugin.request') as { name: string; input: unknown; timeoutMs?: number }[]).filter(call => call.name === name)

export const optionValuesOf = (panel: TestPanel, label: string) =>
  ((panel.find({ label })?.props as { options: { value: string }[] }).options ?? []).map(option => option.value)

export const countNodes = (node: TreeSnapshot | string | null): number =>
  node === null ? 0 : typeof node === 'string' ? 1 : 1 + (node.children ?? []).reduce((total, child) => total + countNodes(child), 0)

/** Presses Open on the pull request card with this title (card › title row › box › title). */
export function openCardTitled(panel: TestPanel, title: string): Promise<void> {
  const text = panel.find({ type: 'Text', text: title })
  assert.ok(text, `a card titled ${title} is drawn`)
  const row = text.path.replace(/\/[^/]+\/[^/]+$/, '')
  const open = panel.findAll({ type: 'Button', text: 'Open' }).find(button => button.path.startsWith(`${row}/`))
  assert.ok(open, `the card titled ${title} has Open`)
  return panel.press(open)
}
