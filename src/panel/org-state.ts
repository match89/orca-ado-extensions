import type { OrgState } from '../shared/types'

export const STATE_TONE = {
  connected: 'success',
  expired: 'warning',
  mismatch: 'danger',
  error: 'danger',
  'signing-in': 'neutral',
  disconnected: 'neutral'
} as const

export const STATE_LABEL: Record<OrgState, string> = {
  connected: 'Connected',
  expired: 'Expired',
  mismatch: 'Mismatch',
  error: 'Error',
  'signing-in': 'Signing in',
  disconnected: 'Signed out'
}
