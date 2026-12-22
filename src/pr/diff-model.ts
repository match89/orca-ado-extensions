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

export type SplitRow = { kind: 'hunk'; text: string; at: number } | { kind: 'pair'; left: DiffRow | null; right: DiffRow | null; at: number }

/**
 * Side-by-side rows: unchanged lines on both sides, and each run of removed lines paired line by line
 * with the added lines right after it. `at` is the unified row the split row starts from.
 */
export function splitRows(rows: readonly DiffRow[]): SplitRow[] {
  const out: SplitRow[] = []
  for (let index = 0; index < rows.length; ) {
    const row = rows[index]
    if (row.kind === 'hunk') {
      out.push({ kind: 'hunk', text: row.text, at: index })
      index += 1
      continue
    }
    if (row.kind === 'context') {
      out.push({ kind: 'pair', left: row, right: row, at: index })
      index += 1
      continue
    }
    const start = index
    const dels: DiffRow[] = []
    const adds: DiffRow[] = []
    while (index < rows.length && rows[index].kind === 'del') dels.push(rows[index++])
    while (index < rows.length && rows[index].kind === 'add') adds.push(rows[index++])
    for (let pair = 0; pair < Math.max(dels.length, adds.length); pair += 1) out.push({ kind: 'pair', left: dels[pair] ?? null, right: adds[pair] ?? null, at: start + pair })
  }
  return out
}

/** For each removed line, the added line it is paired with, and back; word highlights compare these two. */
export function partners(rows: readonly DiffRow[]): Map<number, number> {
  const out = new Map<number, number>()
  for (let index = 0; index < rows.length; ) {
    if (rows[index].kind !== 'del') {
      index += 1
      continue
    }
    const delStart = index
    while (index < rows.length && rows[index].kind === 'del') index += 1
    const addStart = index
    while (index < rows.length && rows[index].kind === 'add') index += 1
    const pairs = Math.min(addStart - delStart, index - addStart)
    for (let pair = 0; pair < pairs; pair += 1) {
      out.set(delStart + pair, addStart + pair)
      out.set(addStart + pair, delStart + pair)
    }
  }
  return out
}

/** A changed stretch of a line, as `[start, end)` character offsets. */
export type Range = readonly [number, number]

export const MAX_WORD_DIFF_CHARS = 500
const MAX_WORD_TOKENS = 400

const tokensOf = (text: string): string[] => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? []

/**
 * The words that differ between a removed line and the added line paired with it, by the longest
 * common run of tokens. Null when either line is too long to compare, or nothing is shared.
 */
export function wordDiff(before: string, after: string): { old: Range[]; new: Range[] } | null {
  if (before.length > MAX_WORD_DIFF_CHARS || after.length > MAX_WORD_DIFF_CHARS) return null
  const a = tokensOf(before)
  const b = tokensOf(after)
  if (a.length > MAX_WORD_TOKENS || b.length > MAX_WORD_TOKENS) return null
  const width = b.length + 1
  const table = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
  const shared = table[0]
  if (shared === 0 || a.every(token => /^\s+$/.test(token))) return null
  const keptA = new Array<boolean>(a.length).fill(false)
  const keptB = new Array<boolean>(b.length).fill(false)
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      keptA[i++] = true
      keptB[j++] = true
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1
    else j += 1
  }
  return { old: rangesOf(a, keptA), new: rangesOf(b, keptB) }
}

function rangesOf(tokens: readonly string[], kept: readonly boolean[]): Range[] {
  const ranges: [number, number][] = []
  let offset = 0
  tokens.forEach((token, index) => {
    const end = offset + token.length
    if (!kept[index]) {
      const last = ranges[ranges.length - 1]
      if (last && last[1] === offset) last[1] = end
      else ranges.push([offset, end])
    }
    offset = end
  })
  return ranges
}
