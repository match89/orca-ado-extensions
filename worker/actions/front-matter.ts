export type Yaml = string | boolean | null | Yaml[] | { [key: string]: Yaml }

export type YamlMap = { [key: string]: Yaml }

export type FrontMatter = { data: YamlMap; body: string } | { error: string }

interface Line { number: number; indent: number; text: string }

class YamlError extends Error {}

const FENCE = /^---[ \t]*$/
const KEY = /^([A-Za-z_][A-Za-z0-9_]*)[ \t]*:(?:[ \t]+(.*))?$/
const ITEM = /^-(?:[ \t]+(.*))?$/
// A quote only opens a quoted value where a value starts, so "don't" in plain text is just text.
const VALUE_START = /(?:^|[:\-[,])\s*$/

export function splitFrontMatter(text: string): FrontMatter {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  if (!FENCE.test(lines[0] ?? '')) return { error: 'The file must start with a --- line that opens the front matter.' }
  const end = lines.findIndex((line, index) => index > 0 && FENCE.test(line))
  if (end < 0) return { error: 'The front matter has no closing --- line.' }
  try {
    return { data: parseYaml(lines.slice(1, end), 2), body: lines.slice(end + 1).join('\n').trim() }
  } catch (error) {
    if (error instanceof YamlError) return { error: error.message }
    throw error
  }
}

// A YAML subset: nested maps, block or [flow] lists of scalars, quoted strings, true/false and # comments.
function parseYaml(raw: string[], firstNumber: number): YamlMap {
  const lines: Line[] = []
  raw.forEach((text, index) => {
    const number = index + firstNumber
    if (/^[ \t]*\t/.test(text)) throw new YamlError(`Line ${number}: indent with spaces, not tabs.`)
    const content = withoutComment(text)
    if (content.trim() === '') return
    lines.push({ number, indent: content.length - content.trimStart().length, text: content.trim() })
  })
  if (lines.length === 0) return {}
  if (lines[0].indent !== 0) throw new YamlError(`Line ${lines[0].number}: the first key must not be indented.`)
  const [value, next] = parseMap(lines, 0, 0)
  if (next < lines.length) throw new YamlError(`Line ${lines[next].number}: unexpected indentation.`)
  return value
}

function parseMap(lines: Line[], start: number, indent: number): [YamlMap, number] {
  const map: YamlMap = {}
  let at = start
  while (at < lines.length && lines[at].indent === indent) {
    const line = lines[at]
    const match = KEY.exec(line.text)
    if (!match) throw new YamlError(`Line ${line.number}: expected "key: value".`)
    const [, key, rest] = match
    if (Object.hasOwn(map, key)) throw new YamlError(`Line ${line.number}: "${key}" is set twice.`)
    at += 1
    if (rest !== undefined && rest !== '') {
      map[key] = scalarOrFlow(rest, line.number)
      continue
    }
    const child = lines[at]
    if (child && child.indent > indent) {
      ;[map[key], at] = ITEM.test(child.text) ? parseList(lines, at, child.indent) : parseMap(lines, at, child.indent)
    } else if (child && child.indent === indent && ITEM.test(child.text)) {
      ;[map[key], at] = parseList(lines, at, indent)
    } else {
      map[key] = null
    }
  }
  return [map, at]
}

function parseList(lines: Line[], start: number, indent: number): [Yaml[], number] {
  const list: Yaml[] = []
  let at = start
  while (at < lines.length && lines[at].indent === indent) {
    const line = lines[at]
    const match = ITEM.exec(line.text)
    if (!match) break
    if (match[1] === undefined || match[1] === '') throw new YamlError(`Line ${line.number}: a list item needs a value.`)
    list.push(scalar(match[1], line.number))
    at += 1
  }
  if (at < lines.length && lines[at].indent > indent) throw new YamlError(`Line ${lines[at].number}: list items can only hold plain values.`)
  return [list, at]
}

function scalarOrFlow(text: string, number: number): Yaml {
  if (!text.startsWith('[')) return scalar(text, number)
  if (!text.endsWith(']')) throw new YamlError(`Line ${number}: a [list] must close on the same line.`)
  const inner = text.slice(1, -1).trim()
  return inner === '' ? [] : splitOutsideQuotes(inner).map(part => scalar(part.trim(), number))
}

function scalar(text: string, number: number): Yaml {
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) throw new YamlError(`Line ${number}: a "quoted" value must close on the same line.`)
    try {
      return JSON.parse(text) as string
    } catch {
      throw new YamlError(`Line ${number}: the "quoted" value has a bad escape.`)
    }
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) throw new YamlError(`Line ${number}: a 'quoted' value must close on the same line.`)
    return text.slice(1, -1).replace(/''/g, "'")
  }
  if (/^[[\]{}&*!|>%@`]/.test(text)) throw new YamlError(`Line ${number}: quote a value that starts with ${text[0]}.`)
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  return text
}

function withoutComment(text: string): string {
  let quote: string | null = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\' && quote === '"') index += 1
      else if (char === "'" && quote === "'" && text[index + 1] === "'") index += 1
      else if (char === quote) quote = null
    } else if ((char === '"' || char === "'") && VALUE_START.test(text.slice(0, index))) {
      quote = char
    } else if (char === '#' && (index === 0 || /\s/.test(text[index - 1]))) {
      return text.slice(0, index).trimEnd()
    }
  }
  return text.trimEnd()
}

function splitOutsideQuotes(text: string): string[] {
  const parts: string[] = []
  let quote: string | null = null
  let from = 0
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\' && quote === '"') index += 1
      else if (char === "'" && quote === "'" && text[index + 1] === "'") index += 1
      else if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === ',') {
      parts.push(text.slice(from, index))
      from = index + 1
    }
  }
  parts.push(text.slice(from))
  return parts
}
