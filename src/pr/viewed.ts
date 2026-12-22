import type { ChangedFile } from '../shared/reviews'

/** A tick holds only while the file is at the revision it was ticked at, so a push that changes it unticks it. */
export function isViewed(viewed: Readonly<Record<string, string>>, file: ChangedFile): boolean {
  return file.revision !== undefined && viewed[file.path] === file.revision
}

/** Ticks or unticks a file, dropping ticks for files no longer in the pull request; a tick moves to the end, as the newest. */
export function toggleViewed(viewed: Readonly<Record<string, string>>, file: ChangedFile, files: readonly ChangedFile[]): Record<string, string> {
  const present = new Set(files.map(item => item.path))
  const next: Record<string, string> = {}
  for (const [path, revision] of Object.entries(viewed)) if (present.has(path) && path !== file.path) next[path] = revision
  if (!isViewed(viewed, file) && file.revision !== undefined) next[file.path] = file.revision
  return next
}

export function viewedCount(viewed: Readonly<Record<string, string>>, files: readonly ChangedFile[]): number {
  return files.filter(file => isViewed(viewed, file)).length
}
