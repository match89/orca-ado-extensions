import { assert, test } from 'orca/testing'
import type { ChangedFile } from '../shared/reviews'
import { buildTree, filesInOrder, foldersOf, matchingFiles, type TreeNode } from './tree'

const fileAt = (path: string): ChangedFile => ({ path, originalPath: null, kind: 'edited' })

function shape(nodes: readonly TreeNode[]): unknown[] {
  return nodes.map(node => (node.kind === 'file' ? node.name : { [`${node.name} (${node.path})`]: shape(node.children) }))
}

test('the tree puts folders first, sorts numerically ignoring case, and joins single-folder chains', () => {
  const files = ['/src/app/b.ts', '/src/app/A.ts', '/src/app/file10.ts', '/src/app/file9.ts', '/src/app/lib/x.ts', '/README.md', '/docs/a.md', '/Zeta.ts'].map(fileAt)
  assert.deepEqual(shape(buildTree(files)), [
    { 'docs (docs)': ['a.md'] },
    { 'src/app (src/app)': [{ 'lib (src/app/lib)': ['x.ts'] }, 'A.ts', 'b.ts', 'file9.ts', 'file10.ts'] },
    'README.md',
    'Zeta.ts'
  ])
})

test('a folder holding a file and a folder is not joined, and paths with or without a leading slash land together', () => {
  assert.deepEqual(shape(buildTree(['/src/a.ts', 'src/lib/deep/b.ts'].map(fileAt))), [{ 'src (src)': [{ 'lib/deep (src/lib/deep)': ['b.ts'] }, 'a.ts'] }])
})

test('filesInOrder follows the tree, so j and k walk folders before loose files', () => {
  const files = ['/z.ts', '/b/y.ts', '/a/x.ts', '/a/sub/w.ts'].map(fileAt)
  assert.deepEqual(filesInOrder(buildTree(files)).map(file => file.path), ['/a/sub/w.ts', '/a/x.ts', '/b/y.ts', '/z.ts'])
})

test('matchingFiles matches the trimmed filter anywhere in the path, ignoring case', () => {
  const files = ['/src/Auth/redirect.ts', '/docs/auth.md', '/assets/lock.png'].map(fileAt)
  assert.deepEqual(matchingFiles(files, '  AUTH ').map(file => file.path), ['/src/Auth/redirect.ts', '/docs/auth.md'])
  assert.equal(matchingFiles(files, '   ').length, 3)
  assert.deepEqual(matchingFiles(files, 'nothing'), [])
})

test('foldersOf lists every folder above a file, outermost first', () => {
  assert.deepEqual(foldersOf('/src/app/lib/x.ts'), ['src', 'src/app', 'src/app/lib'])
  assert.deepEqual(foldersOf('/README.md'), [])
})
