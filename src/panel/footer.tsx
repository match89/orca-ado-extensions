import { atom, Link, read, Row, set, settings, type Disposable, type OrcaNode } from 'orca'

export const AI_CREDITS_SETTING = 'aiCreditsUrl'
export const AI_CREDITS_DEFAULT = 'https://hts.siemens-healthineers.com:444/myaicredits/'

const aiCreditsUrl = atom<string | null>(null)

export function creditsUrlOf(value: unknown): string | null {
  if (value === undefined || value === null) return AI_CREDITS_DEFAULT
  if (typeof value !== 'string') return null
  const text = value.trim()
  return /^https?:\/\/\S+$/i.test(text) ? text : null
}

async function loadCreditsUrl(): Promise<void> {
  try {
    set(aiCreditsUrl, creditsUrlOf(await settings.get(AI_CREDITS_SETTING)))
  } catch {
    set(aiCreditsUrl, null)
  }
}

export function watchCreditsUrl(): Disposable {
  void loadCreditsUrl()
  return settings.onDidChange(change => {
    if (change.key === AI_CREDITS_SETTING) void loadCreditsUrl()
  })
}

export function Footer(): OrcaNode {
  const url = read(aiCreditsUrl)
  if (!url) return null
  return (
    <Row justify="end">
      <Link href={url}>AI credits</Link>
    </Row>
  )
}
