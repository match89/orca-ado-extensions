import { MAX_DIFF_BYTES, type DiffText } from '../../src/shared/diff'
import { cutText } from '../ado/cut-text'
import { byteLength } from '../budget'
import { DIFF_NO_TEXT_CHANGES, DIFF_TOO_LARGE, DIFF_TOO_MANY, diffCut, diffWindow } from '../messages'

export const CONTEXT_LINES = 3
export const MAX_EDITS = 2_000
export const MAX_SIDE_LINES = 50_000
export const MAX_DIFF_LINE_CHARS = 1_000
export const MAX_DIFF_WORK = 20_000_000
/** Headroom for the `@@` header each kept hunk adds when a window is cut around a focus. */
const HEADER_RESERVE_BYTES = 64

/** A line to keep in view when the diff is cut: the hunk the reader expanded. */
export interface DiffFocus {
  side: 'old' | 'new'
  line: number
}

export interface DiffOptions {
  /** Unchanged lines around each change; 3 by default. */
  context?: number
  focus?: DiffFocus
}

export interface DiffLine {
  kind: ' ' | '-' | '+'
  old: number | null
  new: number | null
  text: string
}

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

interface Change {
  old: number
  new: number
  deleted: number
  inserted: number
}

const JSON_QUOTE_BYTES = byteLength('')

export function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.map(line => (line.endsWith('\r') ? line.slice(0, -1) : line))
}

export function diffLines(
  before: readonly string[],
  after: readonly string[],
  limits: { edits?: number; work?: number; context?: number } = {}
): Hunk[] | 'tooMany' {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let oldEnd = before.length
  let newEnd = after.length
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  const deleted = oldEnd - start
  const inserted = newEnd - start
  if (deleted === 0 && inserted === 0) return []
  const changes =
    deleted === 0 || inserted === 0
      ? [{ old: start, new: start, deleted, inserted }]
      : shortestEdit(before, after, start, oldEnd, newEnd, limits.edits ?? MAX_EDITS, limits.work ?? MAX_DIFF_WORK)
  return changes === 'tooMany' ? changes : hunksOf(before, after, changes, limits.context ?? CONTEXT_LINES)
}

function shortestEdit(
  before: readonly string[],
  after: readonly string[],
  start: number,
  oldEnd: number,
  newEnd: number,
  maxEdits: number,
  maxWork: number
): Change[] | 'tooMany' {
  const ids = new Map<string, number>()
  const encode = (lines: readonly string[], end: number) => {
    const encoded = new Int32Array(end - start)
    for (let i = start; i < end; i += 1) {
      let id = ids.get(lines[i])
      if (id === undefined) ids.set(lines[i], (id = ids.size))
      encoded[i - start] = id
    }
    return encoded
  }
  const a = encode(before, oldEnd)
  const b = encode(after, newEnd)
  const trace: Int32Array[] = []
  let work = 0
  for (let d = 0; d <= maxEdits; d += 1) {
    const prev = trace[d - 1]
    const v = new Int32Array(2 * d + 1)
    for (let k = -d; k <= d; k += 2) {
      let x = d === 0 ? 0 : isDown(prev, d, k) ? prev[k + d] : prev[k + d - 2] + 1
      let y = x - k
      work += 1
      while (x < a.length && y < b.length) {
        work += 1
        if (a[x] !== b[y]) break
        x += 1
        y += 1
      }
      v[k + d] = x
      if (work > maxWork) return 'tooMany'
      if (x >= a.length && y >= b.length) {
        trace.push(v)
        return changesOf(trace, a.length, b.length, start)
      }
    }
    trace.push(v)
  }
  return 'tooMany'
}

function isDown(prev: Int32Array, d: number, k: number): boolean {
  return k === -d || (k !== d && prev[k + d - 2] < prev[k + d])
}

function changesOf(trace: readonly Int32Array[], n: number, m: number, offset: number): Change[] {
  const moves: { x: number; y: number; down: boolean }[] = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d > 0; d -= 1) {
    const prev = trace[d - 1]
    const k = x - y
    const down = isDown(prev, d, k)
    const from = down ? k + 1 : k - 1
    x = prev[from + d - 1]
    y = x - from
    moves.push({ x, y, down })
  }
  const changes: Change[] = []
  for (const { x, y, down } of moves.reverse()) {
    const last = changes[changes.length - 1]
    if (last && last.old + last.deleted === x + offset && last.new + last.inserted === y + offset) {
      if (down) last.inserted += 1
      else last.deleted += 1
    } else {
      changes.push({ old: x + offset, new: y + offset, deleted: down ? 0 : 1, inserted: down ? 1 : 0 })
    }
  }
  return changes
}

function hunksOf(before: readonly string[], after: readonly string[], changes: readonly Change[], context: number): Hunk[] {
  const hunks: Hunk[] = []
  for (let first = 0; first < changes.length; ) {
    let last = first
    while (last + 1 < changes.length && changes[last + 1].old - (changes[last].old + changes[last].deleted) <= 2 * context) last += 1
    hunks.push(hunkOf(before, after, changes.slice(first, last + 1), context))
    first = last + 1
  }
  return hunks
}

function hunkOf(before: readonly string[], after: readonly string[], group: readonly Change[], context: number): Hunk {
  const lead = Math.min(context, group[0].old)
  const tail = group[group.length - 1]
  const trail = Math.min(context, before.length - (tail.old + tail.deleted))
  const oldFrom = group[0].old - lead
  const newFrom = group[0].new - lead
  const lines: DiffLine[] = []
  let o = oldFrom
  let n = newFrom
  const same = (until: number) => {
    for (; o < until; o += 1, n += 1) lines.push({ kind: ' ', old: o + 1, new: n + 1, text: before[o] })
  }
  for (const change of group) {
    same(change.old)
    for (const end = o + change.deleted; o < end; o += 1) lines.push({ kind: '-', old: o + 1, new: null, text: before[o] })
    for (const end = n + change.inserted; n < end; n += 1) lines.push({ kind: '+', old: null, new: n + 1, text: after[n] })
  }
  same(o + trail)
  const oldLines = o - oldFrom
  const newLines = n - newFrom
  return { oldStart: oldLines ? oldFrom + 1 : oldFrom, oldLines, newStart: newLines ? newFrom + 1 : newFrom, newLines, lines }
}

export function formatHunks(hunks: readonly Hunk[], maxBytes = MAX_DIFF_BYTES): { text: string; shownLines: number; cut: boolean } {
  const width = widthOf(hunks)
  const rows: string[] = []
  let used = JSON_QUOTE_BYTES
  let shownLines = 0
  for (const hunk of hunks) {
    let header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n`
    for (const line of hunk.lines) {
      const row = `${header}${rowOf(line, width)}`
      const cost = byteLength(rows.length ? `\n${row}` : row) - JSON_QUOTE_BYTES
      if (used + cost > maxBytes) return { text: rows.join('\n'), shownLines, cut: true }
      rows.push(row)
      used += cost
      shownLines += 1
      header = ''
    }
  }
  return { text: rows.join('\n'), shownLines, cut: false }
}

function widthOf(hunks: readonly Hunk[]): number {
  return String(hunks.reduce((max, hunk) => Math.max(max, hunk.oldStart + hunk.oldLines - 1, hunk.newStart + hunk.newLines - 1), 1)).length
}

function hunkFrom(lines: DiffLine[]): Hunk {
  const olds = lines.filter(line => line.old !== null)
  const news = lines.filter(line => line.new !== null)
  return { oldStart: olds[0]?.old ?? 0, oldLines: olds.length, newStart: news[0]?.new ?? 0, newLines: news.length, lines }
}

/**
 * The lines around `focus` that fit in `maxBytes`, as hunks again: grows a window outwards from the
 * focused line, so the part the reader expanded stays in view when the whole diff is too large.
 */
export function focusWindow(hunks: readonly Hunk[], focus: DiffFocus, maxBytes = MAX_DIFF_BYTES): Hunk[] {
  const flat = hunks.flatMap((hunk, index) => hunk.lines.map(line => ({ line, index })))
  if (flat.length === 0) return []
  const width = widthOf(hunks)
  const at = (item: (typeof flat)[number]) => item.line[focus.side]
  let target = flat.findIndex(item => (at(item) ?? -1) >= focus.line)
  if (target === -1) target = flat.length - 1
  const cost = (index: number) => byteLength(`${rowOf(flat[index].line, width)}\n`) - JSON_QUOTE_BYTES
  let used = cost(target) + HEADER_RESERVE_BYTES
  let low = target
  let high = target
  for (let grew = true; grew; ) {
    grew = false
    for (const next of [high + 1, low - 1]) {
      if (next < 0 || next >= flat.length) continue
      const extra = cost(next) + (flat[next].index !== flat[next === high + 1 ? high : low].index ? HEADER_RESERVE_BYTES : 0)
      if (used + extra > maxBytes) continue
      used += extra
      if (next > high) high = next
      else low = next
      grew = true
    }
  }
  const kept: Hunk[] = []
  let group: DiffLine[] = []
  for (let index = low; index <= high; index += 1) {
    if (group.length > 0 && flat[index].index !== flat[index - 1].index) {
      kept.push(hunkFrom(group))
      group = []
    }
    group.push(flat[index].line)
  }
  if (group.length > 0) kept.push(hunkFrom(group))
  return kept
}

function rowOf(line: DiffLine, width: number): string {
  const number = (value: number | null) => (value === null ? '' : String(value)).padStart(width)
  return `${line.kind}${number(line.old)} ${number(line.new)} │ ${cutText(line.text, MAX_DIFF_LINE_CHARS)}`
}

/** Context lines asked for, kept between the default and the longer side, so "Whole file" is one hunk. */
export function clampContext(context: number | undefined, lines: { old: number | null; new: number | null }): number {
  if (context === undefined || !Number.isFinite(context)) return CONTEXT_LINES
  const longest = Math.max(lines.old ?? 0, lines.new ?? 0, CONTEXT_LINES)
  return Math.min(Math.max(Math.floor(context), CONTEXT_LINES), longest)
}

export function diffText(
  before: string | null,
  after: string | null,
  options: DiffOptions = {}
): DiffText & { lines: { old: number | null; new: number | null } } {
  const beforeLines = before === null ? null : splitLines(before)
  const afterLines = after === null ? null : splitLines(after)
  const lines = { old: beforeLines?.length ?? null, new: afterLines?.length ?? null }
  if ((lines.old ?? 0) > MAX_SIDE_LINES || (lines.new ?? 0) > MAX_SIDE_LINES) return { text: null, message: DIFF_TOO_LARGE, lines }
  const hunks = diffLines(beforeLines ?? [], afterLines ?? [], { context: clampContext(options.context, lines) })
  if (hunks === 'tooMany') return { text: null, message: DIFF_TOO_MANY, lines }
  if (hunks.length === 0) return { text: null, message: DIFF_NO_TEXT_CHANGES, lines }
  const whole = formatHunks(hunks)
  if (!whole.cut) return { text: whole.text, lines }
  if (!options.focus) return { text: whole.text, message: diffCut(whole.shownLines), lines }
  const around = formatHunks(focusWindow(hunks, options.focus))
  return { text: around.text, message: diffWindow(around.shownLines), lines }
}

/** Added and removed lines of a file, counted from the whole edit script before any cut. */
export function changeCounts(before: string | null, after: string | null): { added: number; removed: number } | null {
  const beforeLines = before === null ? [] : splitLines(before)
  const afterLines = after === null ? [] : splitLines(after)
  if (beforeLines.length > MAX_SIDE_LINES || afterLines.length > MAX_SIDE_LINES) return null
  const hunks = diffLines(beforeLines, afterLines, { context: 0 })
  if (hunks === 'tooMany') return null
  let added = 0
  let removed = 0
  for (const hunk of hunks)
    for (const line of hunk.lines) {
      if (line.kind === '+') added += 1
      else if (line.kind === '-') removed += 1
    }
  return { added, removed }
}
