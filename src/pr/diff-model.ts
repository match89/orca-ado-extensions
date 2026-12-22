export type RowKind = 'hunk' | 'context' | 'add' | 'del'

export interface DiffRow {
  kind: RowKind
  old: number | null
  new: number | null
  text: string
}

const SEPARATOR = ' │ '
const HUNK = /^@@ .* @@$/

function numberOf(text: string): number | null {
  const trimmed = text.trim()
  return trimmed === '' ? null : Number(trimmed)
}

/** Reads the worker's diff text: `@@` headers, then `<kind><old> <new> │ <text>` rows with padded numbers. */
export function parseDiff(text: string): DiffRow[] {
  const rows: DiffRow[] = []
  for (const line of text.split('\n')) {
    if (HUNK.test(line)) {
      rows.push({ kind: 'hunk', old: null, new: null, text: line })
      continue
    }
    const at = line.indexOf(SEPARATOR)
    const kind = line[0]
    if (at < 0 || (kind !== ' ' && kind !== '+' && kind !== '-')) continue
    const width = (at - 2) / 2
    if (!Number.isInteger(width) || width < 1) continue
    rows.push({
      kind: kind === '+' ? 'add' : kind === '-' ? 'del' : 'context',
      old: numberOf(line.slice(1, 1 + width)),
      new: numberOf(line.slice(2 + width, at)),
      text: line.slice(at + SEPARATOR.length)
    })
  }
  return rows
}

/** The index of each row that starts a run of added or deleted lines; n and p jump between them. */
export function changeStarts(rows: readonly DiffRow[]): number[] {
  const starts: number[] = []
  rows.forEach((row, index) => {
    const changed = row.kind === 'add' || row.kind === 'del'
    const before = rows[index - 1]
    if (changed && !(before && (before.kind === 'add' || before.kind === 'del'))) starts.push(index)
  })
  return starts
}

/** The next (or previous) change start after the row at `from`, or null at the end. */
export function nextChange(starts: readonly number[], from: number | null, direction: 1 | -1): number | null {
  if (starts.length === 0) return null
  if (from === null) return direction === 1 ? starts[0] : starts[starts.length - 1]
  if (direction === 1) return starts.find(start => start > from) ?? null
  return [...starts].reverse().find(start => start < from) ?? null
}
