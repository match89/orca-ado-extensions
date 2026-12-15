import path from 'node:path'
import type { DiskCheckout } from './repo-candidates'

export const MAX_FOLDER_ENTRIES = 500

export interface CheckoutFs {
  fs: Pick<typeof import('node:fs/promises'), 'readdir' | 'lstat'>
}

// Git checkouts one level inside each folder: `.git` as a folder is a main checkout, as a file a
// linked worktree. Bare repositories and hidden folders are skipped.
export async function checkoutsIn({ fs }: CheckoutFs, folders: readonly string[]): Promise<DiskCheckout[]> {
  const found = await Promise.all(folders.map(folder => checkoutsOf(fs, folder)))
  return found.flat()
}

async function checkoutsOf(fs: CheckoutFs['fs'], folder: string): Promise<DiskCheckout[]> {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
  const names = entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_FOLDER_ENTRIES)
  const checkouts = await Promise.all(
    names.map(async name => {
      const checkout = path.join(folder, name)
      const git = await fs.lstat(path.join(checkout, '.git')).catch(() => null)
      if (git?.isDirectory()) return { path: checkout, main: true }
      return git?.isFile() ? { path: checkout, main: false } : null
    })
  )
  return checkouts.filter(checkout => checkout !== null)
}
