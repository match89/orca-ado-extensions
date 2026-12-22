import { assert, test } from 'orca/testing'
import { languageOf, tokenize, type Language, type SyntaxState } from './syntax'

/** Tokens as `kind:text`, plain text bare, so a wrong colour shows in the diff. */
function shown(line: string, language: Language, state?: SyntaxState): string[] {
  return tokenize(line, language, state).tokens.map(token => (token.kind === 'plain' ? token.text : `${token.kind}:${token.text}`))
}

/** Lines read one after another, carrying the state, as the diff view does. */
function lines(language: Language, ...texts: string[]): { tokens: string[][]; state: SyntaxState } {
  let state: SyntaxState = 'code'
  const tokens = texts.map(text => {
    const read = tokenize(text, language, state)
    state = read.state
    return read.tokens.map(token => (token.kind === 'plain' ? token.text : `${token.kind}:${token.text}`))
  })
  return { tokens, state }
}

test('languageOf goes by the file extension, with pom.xml as markup and no extension as plain', () => {
  const cases: [string, Language][] = [
    ['/src/App.TSX', 'script'],
    ['/src/main/java/Main.java', 'jvm'],
    ['/build.gradle.kts', 'jvm'],
    ['/Web/Web.csproj', 'markup'],
    ['/pom.xml', 'markup'],
    ['/modules/pom.xml', 'markup'],
    ['/package.json', 'json'],
    ['/azure-pipelines.yml', 'yaml'],
    ['/db/001-init.sql', 'sql'],
    ['/README.md', 'markdown'],
    ['/styles/site.scss', 'css'],
    ['/Makefile', 'plain'],
    ['/.gitignore', 'plain'],
    ['/archive.tar.unknown', 'plain'],
    ['/folder.ts/Dockerfile', 'plain']
  ]
  for (const [path, language] of cases) assert.equal(languageOf(path), language, path)
})

test('script colours keywords, types, strings, numbers and line comments', () => {
  assert.deepEqual(shown('const total: Promise<number> = load("x", 42) // why', 'script'), [
    'keyword:const',
    ' total: ',
    'type:Promise',
    '<number> = load(',
    'string:"x"',
    ', ',
    'number:42',
    ') ',
    'comment:// why'
  ])
  assert.deepEqual(shown('const v2 = a1', 'script'), ['keyword:const', ' v2 = a1'], 'digits inside names are not numbers')
})

test('a block comment carries over to the next lines until it closes', () => {
  const read = lines('script', 'let a = 1 /* starts', 'still inside', 'ends */ return a')
  assert.deepEqual(read.tokens, [['keyword:let', ' a = ', 'number:1', ' ', 'comment:/* starts'], ['comment:still inside'], ['comment:ends */', ' ', 'keyword:return', ' a']])
  assert.equal(read.state, 'code')
  assert.equal(tokenize('/* open', 'jvm').state, 'blockComment')
  assert.equal(tokenize('', 'jvm', 'blockComment').state, 'blockComment', 'an empty line keeps the state')
})

test('jvm colours annotations and its own keywords', () => {
  assert.deepEqual(shown('@Override public void run(String name) {', 'jvm'), [
    'attr:@Override',
    ' ',
    'keyword:public',
    ' ',
    'keyword:void',
    ' run(',
    'type:String',
    ' name) {'
  ])
  assert.deepEqual(shown('val x = when (y) { else -> 0 }', 'jvm').filter(token => token.startsWith('keyword:')), ['keyword:val', 'keyword:when', 'keyword:else'])
})

test('markup keeps a tag open across lines, so Angular attributes on the next line are still attributes', () => {
  const read = lines('markup', '<button type="button" (click)="save()"', '  [disabled]="busy">Save</button>')
  assert.deepEqual(read.tokens, [
    ['tag:<button', ' ', 'attr:type', '=', 'string:"button"', ' ', 'attr:(click)', '=', 'string:"save()"'],
    ['  ', 'attr:[disabled]', '=', 'string:"busy"', 'tag:>', 'Save', 'tag:</button>']
  ])
  assert.equal(read.state, 'code')
  assert.equal(tokenize('<div', 'markup').state, 'tag')
})

test('a markup comment carries over to the next lines until it closes', () => {
  const read = lines('markup', '<p>Hi <!-- note', '<b>still a comment</b>', 'done --> <br/>')
  assert.deepEqual(read.tokens, [['tag:<p>', 'Hi ', 'comment:<!-- note'], ['comment:<b>still a comment</b>'], ['comment:done -->', ' ', 'tag:<br/>']])
  assert.equal(read.state, 'code')
})

test('json tells keys from string values', () => {
  assert.deepEqual(shown('  "name": "orca", "count": 3, "on": true,', 'json'), [
    '  ',
    'attr:"name"',
    ': ',
    'string:"orca"',
    ', ',
    'attr:"count"',
    ': ',
    'number:3',
    ', ',
    'attr:"on"',
    ': ',
    'keyword:true',
    ','
  ])
})

test('yaml colours keys, booleans, numbers, quoted values and comments', () => {
  assert.deepEqual(shown('enabled: true # for now', 'yaml'), ['attr:enabled', ':', 'keyword: true ', 'comment:# for now'])
  assert.deepEqual(shown('  - name: "build"', 'yaml'), ['  - ', 'attr:name', ':', 'string: "build"'])
  assert.deepEqual(shown('timeout: 30', 'yaml'), ['attr:timeout', ':', 'number: 30'])
  assert.deepEqual(shown('url: http://x#y', 'yaml'), ['attr:url', ': http://x#y'], 'a # inside a value is not a comment')
})

test('sql keywords are found in any case, and -- starts a comment', () => {
  assert.deepEqual(shown("SELECT id from Users where name = 'x' -- all", 'sql'), [
    'keyword:SELECT',
    ' id ',
    'keyword:from',
    ' Users ',
    'keyword:where',
    ' name = ',
    "string:'x'",
    ' ',
    'comment:-- all'
  ])
})

test('markdown colours headings, list markers, code spans and links', () => {
  assert.deepEqual(shown('## Signing in', 'markdown'), ['keyword:## Signing in'])
  assert.deepEqual(shown('- See `safeRedirect` in [the docs](./auth.md).', 'markdown'), ['tag:- ', 'See ', 'string:`safeRedirect`', ' in ', 'attr:[the docs](./auth.md)', '.'])
})

test('css colours properties, numbers and comments', () => {
  assert.deepEqual(shown('  margin-top: 4px; /* gap */', 'css'), ['  ', 'attr:margin-top', ': ', 'number:4px', '; ', 'comment:/* gap */'])
})
