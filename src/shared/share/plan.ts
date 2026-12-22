import { mailtoUrl } from './email'
import { MAX_SHARE_PEOPLE } from './limits'
import { toPlain } from './message'
import { teamsChatUrl } from './teams'
import type { Channel, Person, ShareDestination, ShareMessage, SharePrefsView } from './types'
import type { Identity } from '../types'

/** What a share composer has ticked. */
export interface Choices {
  copy: boolean
  channels: string[]
  chat: boolean
  chatPeople: Person[]
  email: boolean
  emailPeople: Person[]
  reviewers: boolean
  reviewerPeople: Person[]
}

/** Which destinations a composer offers beyond copy, channels and Teams chat. */
export interface Offers {
  email: boolean
  reviewers: boolean
}

export type LinkKind = 'chat' | 'email'

export const LINK_KINDS: readonly LinkKind[] = ['chat', 'email']

export const LINK_TEXTS: Record<LinkKind, { opened: string; notOpened: string; tooLong: string }> = {
  chat: { opened: 'Opened a Teams chat.', notOpened: "Teams chat wasn't opened.", tooLong: 'Too long for a Teams chat link. Use Copy instead.' },
  email: { opened: 'Opened an email draft.', notOpened: "The email draft wasn't opened.", tooLong: 'Too long for an email link. Use Copy instead.' }
}

export const NO_CHOICES: Choices = { copy: false, channels: [], chat: false, chatPeople: [], email: false, emailPeople: [], reviewers: false, reviewerPeople: [] }

export const identityOf = ({ id, displayName, uniqueName, kind }: Identity): Identity => ({ id, displayName, uniqueName, kind })

/** The choices saved from the last share, kept to what this composer offers. */
export function rememberedChoices(stored: SharePrefsView, offers: Offers): Choices {
  const next: Choices = { ...NO_CHOICES }
  for (const destination of stored.prefs.destinations) {
    switch (destination.kind) {
      case 'copy':
        next.copy = true
        break
      case 'channel':
        if (stored.channels.some(channel => channel.id === destination.id)) next.channels = [...next.channels, destination.id]
        break
      case 'chat':
        next.chat = true
        next.chatPeople = destination.people.slice(0, MAX_SHARE_PEOPLE).map(person => ({ ...identityOf(person), required: false }))
        break
      case 'email':
        if (!offers.email) break
        next.email = true
        next.emailPeople = destination.people.slice(0, MAX_SHARE_PEOPLE).map(person => ({ ...identityOf(person), required: false }))
        break
      case 'reviewers':
        if (!offers.reviewers) break
        next.reviewers = true
        next.reviewerPeople = destination.people.slice(0, MAX_SHARE_PEOPLE).map(person => ({ ...identityOf(person), required: person.required }))
        break
      default:
        destination satisfies never
    }
  }
  return next
}

export function destinationsOf(chosen: Choices, channels: readonly Channel[], offers: Offers): ShareDestination[] {
  return [
    ...(chosen.copy ? [{ kind: 'copy' as const }] : []),
    ...channels.filter(channel => chosen.channels.includes(channel.id)).map(channel => ({ kind: 'channel' as const, id: channel.id })),
    ...(chosen.chat ? [{ kind: 'chat' as const, people: chosen.chatPeople.map(identityOf) }] : []),
    ...(offers.email && chosen.email ? [{ kind: 'email' as const, people: chosen.emailPeople.map(identityOf) }] : []),
    ...(offers.reviewers && chosen.reviewers ? [{ kind: 'reviewers' as const, people: chosen.reviewerPeople }] : [])
  ]
}

/** True when every destination that needs people has some. */
export const everyoneChosen = (destinations: readonly ShareDestination[]): boolean =>
  destinations.every(destination => destination.kind === 'copy' || destination.kind === 'channel' || destination.people.length > 0)

const uniqueNames = (people: readonly Identity[]): string[] => people.map(person => person.uniqueName).filter(name => name !== '')

/** Links the client opens itself; null when the message is too long for one. */
export function linkUrls(destinations: readonly ShareDestination[], message: ShareMessage, subject: string, tenantId: string | null): Partial<Record<LinkKind, string | null>> {
  const body = toPlain(message)
  const urls: Partial<Record<LinkKind, string | null>> = {}
  for (const destination of destinations) {
    if (destination.kind === 'chat') urls.chat = teamsChatUrl({ users: uniqueNames(destination.people), text: body, tenantId })
    if (destination.kind === 'email') urls.email = mailtoUrl({ to: uniqueNames(destination.people), subject, body })
  }
  return urls
}
