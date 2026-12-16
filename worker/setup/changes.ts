import type { FoundRef, SetupChange } from '../../src/shared/setup'
import type { LoadedAction } from '../actions/catalog'
import { globMatches } from '../actions/definition'
import { foundChanged, missingAgentText, staleFilterText, untrustedText } from '../messages'
import type { AdoFacts } from './ado-facts'
import { tracked, type Baseline } from './baseline'
import { foundKey, type Found } from './inventory'

export type TrustState = 'trusted' | 'changed' | 'new'

export interface ChangeInput {
  found: readonly Found[]
  baseline: Baseline | null
  actions: readonly LoadedAction[]
  trustOf: (loaded: LoadedAction) => TrustState
  defaultAgent: string
  /** Null when Azure DevOps couldn't be read; filters aren't checked then. */
  facts: AdoFacts | null
}

/** What needs a look since setup last ran: agents and skills, and action files that no longer fit. */
export function changesOf({ found, baseline, actions, trustOf, defaultAgent, facts }: ChangeInput): SetupChange[] {
  const changes: SetupChange[] = []
  if (baseline) {
    const now = new Map(found.filter(tracked).map(each => [foundKey(each), each]))
    for (const [key, each] of now) {
      const before = baseline.found[key]
      if (before === undefined) changes.push({ kind: 'added', found: pick(each), text: foundChanged('added', each) })
      else if (before !== each.hash) changes.push({ kind: 'changed', found: pick(each), text: foundChanged('changed', each) })
    }
    for (const key of Object.keys(baseline.found)) {
      if (now.has(key)) continue
      const gone = fromKey(key)
      if (gone) changes.push({ kind: 'removed', found: gone, text: foundChanged('removed', gone) })
    }
  }
  for (const loaded of actions) {
    const { action, source, file } = loaded
    const cli = action.agent.cli ?? defaultAgent
    const name = action.agent.name
    if (name !== null && (cli === 'copilot' || cli === 'claude') && !found.some(each => each.kind === 'agent' && each.cli === cli && each.name === name)) {
      changes.push({ kind: 'missingAgent', source, file, text: missingAgentText(file, name, cli) })
    }
    for (const stale of facts ? staleFilters(loaded, facts) : []) changes.push({ kind: 'staleFilter', source, file, text: staleFilterText(file, stale) })
    const trust = trustOf(loaded)
    if (trust !== 'trusted') changes.push({ kind: 'untrusted', source, file, text: untrustedText(file, trust) })
  }
  return changes
}

/** The filter values that name nothing in Azure DevOps, as `key: value`. */
export function staleFilters({ action }: LoadedAction, facts: AdoFacts): string[] {
  const stale: string[] = []
  if (action.on === 'workItem') {
    const known = (name: string, names: readonly string[]) => names.some(each => each.toLowerCase() === name.toLowerCase())
    const typeNames = facts.types.map(type => type.name)
    for (const type of action.when.type ?? []) if (!known(type, typeNames)) stale.push(`type: ${type}`)
    const types = action.when.type === null ? facts.types : facts.types.filter(type => known(type.name, action.when.type ?? []))
    const states = types.flatMap(type => type.states)
    for (const state of action.when.state ?? []) if (!known(state, states)) stale.push(`state: ${state}`)
  }
  const names = (list: readonly { name: string }[] | null) => (list ?? []).map(each => each.name)
  const matchesNone = (pattern: string, list: readonly string[]) => !list.some(name => globMatches(pattern, name))
  if (action.on === 'run') {
    for (const pattern of action.when.pipeline ?? []) if (matchesNone(pattern, names(facts.pipelines))) stale.push(`pipeline: ${pattern}`)
  }
  if (action.on === 'release' && facts.releases !== null) {
    for (const pattern of action.when.definition ?? []) if (matchesNone(pattern, names(facts.releases))) stale.push(`definition: ${pattern}`)
  }
  if (action.on === 'test') {
    // A test's pipeline filter names a pipeline or a release definition, depending on its source.
    const runs = action.when.source === null || action.when.source.includes('run')
    const releases = action.when.source === null || action.when.source.includes('release')
    if (!releases || facts.releases !== null) {
      const known = [...(runs ? names(facts.pipelines) : []), ...(releases ? names(facts.releases) : [])]
      for (const pattern of action.when.pipeline ?? []) if (matchesNone(pattern, known)) stale.push(`pipeline: ${pattern}`)
    }
  }
  return stale
}

function pick({ kind, cli, name, where }: Found): FoundRef {
  return { kind, cli, name, where }
}

function fromKey(key: string): FoundRef | null {
  const [kind, cli, where, ...rest] = key.split(':')
  if ((kind !== 'agent' && kind !== 'skill' && kind !== 'prompt') || (cli !== 'copilot' && cli !== 'claude') || (where !== 'project' && where !== 'home')) return null
  return { kind, cli, where, name: rest.join(':') }
}
