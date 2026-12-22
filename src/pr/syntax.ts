/** Good enough to colour a diff, not to parse: a wrong colour is harmless. */

export type Language = 'script' | 'jvm' | 'markup' | 'json' | 'yaml' | 'sql' | 'markdown' | 'css' | 'plain'
export type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'tag' | 'attr' | 'type'

export interface Token {
  kind: TokenKind
  text: string
}

/** What carries over from one line to the next: an open block comment, or being inside a tag. */
export type SyntaxState = 'code' | 'blockComment' | 'markupComment' | 'tag'

export const START: SyntaxState = 'code'

const EXTENSIONS: Record<string, Language> = {
  ts: 'script',
  tsx: 'script',
  js: 'script',
  jsx: 'script',
  mjs: 'script',
  cjs: 'script',
  mts: 'script',
  cts: 'script',
  java: 'jvm',
  kt: 'jvm',
  kts: 'jvm',
  groovy: 'jvm',
  gradle: 'jvm',
  scala: 'jvm',
  cs: 'jvm',
  html: 'markup',
  htm: 'markup',
  xml: 'markup',
  xsd: 'markup',
  xsl: 'markup',
  svg: 'markup',
  csproj: 'markup',
  props: 'markup',
  targets: 'markup',
  config: 'markup',
  vue: 'markup',
  json: 'json',
  jsonc: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  md: 'markdown',
  markdown: 'markdown',
  css: 'css',
  scss: 'css',
  less: 'css'
}

export function languageOf(path: string): Language {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (name === 'pom.xml') return 'markup'
  const dot = name.lastIndexOf('.')
  return dot < 0 ? 'plain' : EXTENSIONS[name.slice(dot + 1)] ?? 'plain'
}

const words = (text: string) => new Set(text.split(' '))

const SCRIPT_WORDS = words(
  'abstract as async await break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let namespace new null of override private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield'
)
const JVM_WORDS = words(
  'abstract assert boolean break byte case catch char class companion const continue data default do double else enum extends false final finally float for fun if implements import in init inline instanceof int interface internal is lateinit long native new null object open operator override package private protected public record return sealed short static super suspend switch synchronized this throw throws transient true try val var void volatile when while yield using namespace string bool decimal readonly async await get set'
)
const SQL_WORDS = words(
  'add all alter and as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end exec exists foreign from full go group having if in index inner insert into is join key left like limit merge not null on or order outer primary procedure references return right rollback select set table then top transaction trigger truncate union unique update values view when where with'
)
const CSS_WORDS = words('important media import supports keyframes font-face from to and not only screen')
const JSON_WORDS = words('true false null')
const YAML_WORDS = words('true false null yes no on off ~')

const NUMBER = /^(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[a-zA-Z]*/
const WORD = /^[\p{L}_$][\p{L}\p{N}_$]*/u
const STRING = /^(?:"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/

interface Scan {
  tokens: Token[]
  push(kind: TokenKind, text: string): void
}

function scanOf(): Scan {
  const tokens: Token[] = []
  return {
    tokens,
    push(kind, text) {
      if (text === '') return
      const last = tokens[tokens.length - 1]
      if (last && last.kind === kind) last.text += text
      else tokens.push({ kind, text })
    }
  }
}

/** Reads up to and including `end`; the state stays open when the line ends first. */
function until(line: string, at: number, end: string): { text: string; closed: boolean } {
  const found = line.indexOf(end, at)
  return found < 0 ? { text: line.slice(at), closed: false } : { text: line.slice(at, found + end.length), closed: true }
}

function codeLine(line: string, state: SyntaxState, language: 'script' | 'jvm' | 'sql' | 'css' | 'json'): { tokens: Token[]; state: SyntaxState } {
  const scan = scanOf()
  const keywords = language === 'script' ? SCRIPT_WORDS : language === 'jvm' ? JVM_WORDS : language === 'sql' ? SQL_WORDS : language === 'css' ? CSS_WORDS : JSON_WORDS
  const lineComment = language === 'sql' ? '--' : language === 'json' || language === 'css' ? null : '//'
  let at = 0
  if (state === 'blockComment') {
    const comment = until(line, 0, '*/')
    scan.push('comment', comment.text)
    if (!comment.closed) return { tokens: scan.tokens, state }
    at = comment.text.length
    state = 'code'
  }
  while (at < line.length) {
    const rest = line.slice(at)
    if (rest.startsWith('/*') && language !== 'json') {
      const comment = until(line, at + 2, '*/')
      scan.push('comment', `/*${comment.text}`)
      at += 2 + comment.text.length
      if (!comment.closed) return { tokens: scan.tokens, state: 'blockComment' }
      continue
    }
    if (lineComment && rest.startsWith(lineComment)) {
      scan.push('comment', rest)
      break
    }
    const quote = STRING.exec(rest)
    if (quote && (language !== 'sql' || quote[0][0] !== '`')) {
      const isKey = language === 'json' && /^\s*:/.test(rest.slice(quote[0].length))
      scan.push(isKey ? 'attr' : 'string', quote[0])
      at += quote[0].length
      continue
    }
    const number = NUMBER.exec(rest)
    if (number && !/[\p{L}\p{N}_$]/u.test(line[at - 1] ?? '')) {
      scan.push('number', number[0])
      at += number[0].length
      continue
    }
    if ((language === 'jvm' || language === 'script') && rest[0] === '@') {
      const annotation = /^@[\p{L}_][\p{L}\p{N}_.]*/u.exec(rest)
      if (annotation) {
        scan.push('attr', annotation[0])
        at += annotation[0].length
        continue
      }
    }
    const word = (language === 'css' ? /^-?[\p{L}_][\p{L}\p{N}_-]*/u : WORD).exec(rest)
    if (word) {
      const text = word[0]
      const lower = text.toLowerCase()
      const kind: TokenKind =
        (language === 'sql' ? keywords.has(lower) : keywords.has(text)) ? 'keyword'
        : (language === 'script' || language === 'jvm') && /^[A-Z][a-z]/.test(text) ? 'type'
        : language === 'css' && /^\s*:/.test(line.slice(at + text.length)) ? 'attr'
        : 'plain'
      scan.push(kind, text)
      at += text.length
      continue
    }
    scan.push('plain', line[at])
    at += 1
  }
  return { tokens: scan.tokens, state }
}

const TAG_NAME = /^<\/?[\p{L}_][\p{L}\p{N}_:.-]*/u
const ATTRIBUTE = /^[^\s"'<>\/=]+/

function markupLine(line: string, state: SyntaxState): { tokens: Token[]; state: SyntaxState } {
  const scan = scanOf()
  let at = 0
  while (at < line.length) {
    if (state === 'markupComment') {
      const comment = until(line, at, '-->')
      scan.push('comment', comment.text)
      at += comment.text.length
      if (!comment.closed) break
      state = 'code'
      continue
    }
    const rest = line.slice(at)
    if (state === 'tag') {
      const space = /^\s+/.exec(rest)
      if (space) {
        scan.push('plain', space[0])
        at += space[0].length
        continue
      }
      const close = /^\/?>|^\?>/.exec(rest)
      if (close) {
        scan.push('tag', close[0])
        at += close[0].length
        state = 'code'
        continue
      }
      const quote = /^(?:"[^"]*"?|'[^']*'?)/.exec(rest)
      if (quote) {
        scan.push('string', quote[0])
        at += quote[0].length
        continue
      }
      const name = ATTRIBUTE.exec(rest)
      if (name) {
        scan.push('attr', name[0])
        at += name[0].length
        continue
      }
      scan.push('plain', line[at])
      at += 1
      continue
    }
    if (rest.startsWith('<!--')) {
      state = 'markupComment'
      continue
    }
    const tag = TAG_NAME.exec(rest) ?? /^<[?!][\p{L}]*/u.exec(rest)
    if (tag) {
      scan.push('tag', tag[0])
      at += tag[0].length
      state = 'tag'
      continue
    }
    const next = line.indexOf('<', at + 1)
    const text = next < 0 ? rest : line.slice(at, next)
    scan.push('plain', text)
    at += text.length
  }
  return { tokens: scan.tokens, state }
}

function yamlLine(line: string): Token[] {
  const scan = scanOf()
  const comment = /(^|\s)#/.exec(line)
  const body = comment ? line.slice(0, comment.index + comment[1].length) : line
  const key = /^(\s*(?:-\s+)?)([^\s:#'"][^:#]*?|"[^"]*"|'[^']*')(\s*:)(?=\s|$)/.exec(body)
  let at = 0
  if (key) {
    scan.push('plain', key[1])
    scan.push('attr', key[2])
    scan.push('plain', key[3])
    at = key[0].length
  }
  const value = body.slice(at)
  const trimmed = value.trim()
  if (/^["']/.test(trimmed)) scan.push('string', value)
  else if (YAML_WORDS.has(trimmed.toLowerCase())) scan.push('keyword', value)
  else if (NUMBER.test(trimmed) && NUMBER.exec(trimmed)?.[0] === trimmed) scan.push('number', value)
  else scan.push('plain', value)
  if (comment) scan.push('comment', line.slice(body.length))
  return scan.tokens
}

function markdownLine(line: string): Token[] {
  const scan = scanOf()
  if (/^\s{0,3}#{1,6}\s/.test(line)) {
    scan.push('keyword', line)
    return scan.tokens
  }
  const marker = /^\s*(?:[-*+]|\d+[.)])\s/.exec(line)
  let at = 0
  if (marker) {
    scan.push('tag', marker[0])
    at = marker[0].length
  }
  for (const part of line.slice(at).split(/(`[^`]*`|\[[^\]]*\]\([^)]*\))/)) {
    if (part.startsWith('`')) scan.push('string', part)
    else if (part.startsWith('[')) scan.push('attr', part)
    else scan.push('plain', part)
  }
  return scan.tokens
}

/** Splits one line into coloured tokens, carrying open comments and tags to the next line. */
export function tokenize(line: string, language: Language, state: SyntaxState = START): { tokens: Token[]; state: SyntaxState } {
  if (line === '') return { tokens: [], state }
  switch (language) {
    case 'script':
    case 'jvm':
    case 'sql':
    case 'css':
    case 'json':
      return codeLine(line, state, language)
    case 'markup':
      return markupLine(line, state)
    case 'yaml':
      return { tokens: yamlLine(line), state }
    case 'markdown':
      return { tokens: markdownLine(line), state }
    default:
      return { tokens: [{ kind: 'plain', text: line }], state }
  }
}
