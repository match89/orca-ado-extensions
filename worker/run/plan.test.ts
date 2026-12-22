import { assert, test } from 'orca/testing'
import type { RunPlan } from '../../src/shared/run'
import { detectPlan, normalFolder, parseRunFile, planFor, repoFilesAt, type RepoFiles } from './plan'

const RUN_LINE = 'A Run line reads - Name in folder: `command`, or - Name: `command` for the repository root.'
const INSTALL_LINE = 'An Install line reads - folder: `command`.'

/** A repository of `files` (path → text) and the folders they sit in, plus `folders` with nothing in them. */
function repo(files: Record<string, string>, folders: string[] = []): RepoFiles {
  const dirs = new Set(['.', ...folders])
  for (const file of Object.keys(files)) {
    const parts = file.split('/')
    for (let at = 1; at < parts.length; at++) dirs.add(parts.slice(0, at).join('/'))
  }
  return {
    text: async file => files[file] ?? null,
    isFile: async file => file in files,
    isFolder: async folder => dirs.has(folder),
    folders: async folder => [...dirs].filter(dir => dir !== '.' && (folder === '.' ? !dir.includes('/') : dir.startsWith(`${folder}/`) && !dir.slice(folder.length + 1).includes('/'))).map(dir => dir.split('/').pop()!)
  }
}

const SAMPLE = [
  '# How to run',
  'Notes are fine here.',
  '## Install',
  '- frontend: `npm ci`',
  '- backend: `mvn -q install -DskipTests`',
  '## Run',
  '- Backend in backend: `mycli deploy --profile dev`',
  '- Frontend in frontend: `npm start`',
  '- Docs: `npm run docs`',
  '- a note without a command',
  '## Links',
  '- Wiki: `not a step`'
].join('\n')

test('run.md gives Install steps by folder and Run steps by name and folder, ignoring notes and other sections', () => {
  const { plan, folders } = parseRunFile(SAMPLE)
  assert.deepEqual(plan, {
    source: 'file',
    install: [
      { folder: 'frontend', command: 'npm ci' },
      { folder: 'backend', command: 'mvn -q install -DskipTests' }
    ],
    run: [
      { name: 'Backend', folder: 'backend', command: 'mycli deploy --profile dev' },
      { name: 'Frontend', folder: 'frontend', command: 'npm start' },
      { name: 'Docs', folder: '.', command: 'npm run docs' }
    ],
    problems: []
  })
  assert.deepEqual(folders, [{ folder: 'frontend', line: 4 }, { folder: 'backend', line: 5 }, { folder: '.', line: 9 }])
})

test('headings of any level and case start a section, and fenced code is skipped', () => {
  const text = ['### INSTALL ###', '* root: `make deps`', '```', '## Run', '- Fake: `nope`', '```', '# run', '+ Log in page in web/app/: ``echo `date` ``'].join('\n')
  const { plan } = parseRunFile(text)
  assert.deepEqual(plan.install, [{ folder: '.', command: 'make deps' }])
  assert.deepEqual(plan.run, [{ name: 'Log in page', folder: 'web/app', command: 'echo `date`' }])
  assert.deepEqual(plan.problems, [])
})

test('folders must stay inside the repository, and broken lines are problems with their line numbers', () => {
  const text = ['## Install', '- /etc: `x`', '- ../up: `x`', '- npm ci', '- `npm ci`', '## Run', '- Api in a/../../b: `x`', '- : `x`', '- Web in ~/web: `x`', '- Bad line `x`'].join('\n')
  const { plan } = parseRunFile(text)
  assert.deepEqual(plan.problems, [
    { line: 2, message: '/etc is an absolute path. Name a folder inside the repository.' },
    { line: 3, message: '../up leaves the repository. Name a folder inside it.' },
    { line: 5, message: INSTALL_LINE },
    { line: 7, message: 'a/../../b leaves the repository. Name a folder inside it.' },
    { line: 8, message: 'Give this Run line a name before the colon.' },
    { line: 9, message: '~/web is an absolute path. Name a folder inside the repository.' },
    { line: 10, message: RUN_LINE },
    { line: 6, message: 'The Run section has no commands.' }
  ].sort((a, b) => a.line - b.line))
  assert.deepEqual(parseRunFile('## Install\n- .: `npm ci`').plan.problems, [{ message: 'Add a Run section with at least one command.' }])
})

test('a folder is normalized: the root by . or root, no ./ or doubled slashes', () => {
  assert.deepEqual(['.', './', 'Root', '`root`', 'a//b/', './a/./b', 'a\\b'].map(normalFolder), [
    { folder: '.' }, { folder: '.' }, { folder: '.' }, { folder: '.' }, { folder: 'a/b' }, { folder: 'a/b' }, { folder: 'a/b' }
  ])
  assert.deepEqual(normalFolder('C:\\code'), { problem: 'C:\\code is an absolute path. Name a folder inside the repository.' })
  assert.deepEqual(normalFolder('a\tb'), { problem: "A folder can't hold a control character." })
})

test('planFor reads run.md and reports folders that are not in the repository', async () => {
  const plan = await planFor(repo({ '.orca/run.md': SAMPLE, 'frontend/package.json': '{}' }))
  assert.equal(plan.source, 'file')
  assert.deepEqual(plan.problems, [{ line: 5, message: "There's no folder backend in the repository." }])
})

test('without run.md, npm start scripts and Maven projects at the root and one level down are detected', async () => {
  const files = repo({
    'package.json': JSON.stringify({ scripts: { start: 'ng serve' } }),
    'package-lock.json': '{}',
    'web/package.json': JSON.stringify({ scripts: { start: 'vite' } }),
    'lib/package.json': JSON.stringify({ scripts: { build: 'tsc' } }),
    'broken/package.json': '{',
    'api/pom.xml': '<project/>',
    'svc/pom.xml': '<project/>',
    'svc/mvnw': '',
    'node_modules/x/package.json': JSON.stringify({ scripts: { start: 'x' } }),
    '.hidden/package.json': JSON.stringify({ scripts: { start: 'x' } }),
    'target/pom.xml': '',
    'deep/er/package.json': JSON.stringify({ scripts: { start: 'x' } })
  })
  const plan = await detectPlan(files)
  assert.deepEqual(plan, {
    source: 'detected',
    install: [
      { folder: '.', command: 'npm ci' },
      { folder: 'api', command: 'mvn -q install -DskipTests' },
      { folder: 'svc', command: './mvnw -q install -DskipTests' },
      { folder: 'web', command: 'npm install' }
    ],
    run: [
      { name: 'root (npm start)', folder: '.', command: 'npm start' },
      { name: 'api (mvn spring-boot:run)', folder: 'api', command: 'mvn spring-boot:run' },
      { name: 'svc (./mvnw spring-boot:run)', folder: 'svc', command: './mvnw spring-boot:run' },
      { name: 'web (npm start)', folder: 'web', command: 'npm start' }
    ],
    problems: []
  } satisfies RunPlan)
})

test("a subfolder's Maven project uses the root's wrapper, and a repository with nothing found has a none plan", async () => {
  const plan = await detectPlan(repo({ mvnw: '', 'api/pom.xml': '' }))
  assert.deepEqual(plan.run, [{ name: 'api (../mvnw spring-boot:run)', folder: 'api', command: '../mvnw spring-boot:run' }])
  assert.deepEqual(await planFor(repo({ 'README.md': '' })), {
    source: 'none',
    install: [],
    run: [],
    problems: [],
    note: 'Nothing to run was found. Add .orca/run.md to choose the commands.'
  })
})

test('repoFilesAt refuses a folder that links out of the repository, and reads nothing it cannot', async () => {
  const real: Record<string, string> = { '/repo': '/repo', '/repo/web': '/repo/web', '/repo/out': '/elsewhere' }
  const missing = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  const fs = {
    realpath: async (file: string) => real[file] ?? Promise.reject(missing()),
    stat: async (file: string) => {
      if (file === '/repo/web' || file === '/elsewhere') return { isFile: () => false, isDirectory: () => true, size: 0 }
      if (file === '/repo/big.json') return { isFile: () => true, isDirectory: () => false, size: 2 * 1024 * 1024 }
      throw missing()
    },
    readFile: async () => '',
    readdir: async () => [{ name: 'web', isDirectory: () => true }, { name: 'a.txt', isDirectory: () => false }]
  }
  const files = repoFilesAt(fs as never, '/repo')
  assert.deepEqual(await Promise.all([files.isFolder('web'), files.isFolder('out'), files.isFolder('gone')]), [true, false, false])
  assert.deepEqual(await Promise.all([files.text('big.json'), files.text('gone'), files.isFile('gone')]), [null, null, false])
  assert.deepEqual(await files.folders('.'), ['web'])
})
