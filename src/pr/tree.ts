import type { ChangedFile } from '../shared/reviews'

export interface FolderNode {
  kind: 'folder'
  /** The folder's full path, the key it folds by. */
  path: string
  /** Its name, with single-child folders joined, as `src/app`. */
  name: string
  children: TreeNode[]
}

export interface FileNode {
  kind: 'file'
  name: string
  file: ChangedFile
}

export type TreeNode = FolderNode | FileNode

const segmentsOf = (path: string): string[] => path.split('/').filter(Boolean)

export function matchingFiles(files: readonly ChangedFile[], filter: string): ChangedFile[] {
  const needle = filter.trim().toLowerCase()
  return needle === '' ? [...files] : files.filter(file => file.path.toLowerCase().includes(needle))
}

/** Folders first, then files, each by name; a folder with only one folder in it is joined with it. */
export function buildTree(files: readonly ChangedFile[]): TreeNode[] {
  const root: FolderNode = { kind: 'folder', path: '', name: '', children: [] }
  for (const file of files) {
    const parts = segmentsOf(file.path)
    let folder = root
    for (const part of parts.slice(0, -1)) {
      const path = folder.path === '' ? part : `${folder.path}/${part}`
      let next = folder.children.find((child): child is FolderNode => child.kind === 'folder' && child.path === path)
      if (!next) {
        next = { kind: 'folder', path, name: part, children: [] }
        folder.children.push(next)
      }
      folder = next
    }
    folder.children.push({ kind: 'file', name: parts.at(-1) ?? file.path, file })
  }
  return root.children.map(joined).sort(byKindThenName)
}

function joined(node: TreeNode): TreeNode {
  if (node.kind === 'file') return node
  let folder = node
  while (folder.children.length === 1 && folder.children[0].kind === 'folder') {
    const only = folder.children[0]
    folder = { kind: 'folder', path: only.path, name: `${folder.name}/${only.name}`, children: only.children }
  }
  return { ...folder, children: folder.children.map(joined).sort(byKindThenName) }
}

function byKindThenName(a: TreeNode, b: TreeNode): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
}

/** The files in the order the tree shows them, which j and k follow. */
export function filesInOrder(nodes: readonly TreeNode[]): ChangedFile[] {
  const out: ChangedFile[] = []
  const walk = (list: readonly TreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'file') out.push(node.file)
      else walk(node.children)
    }
  }
  walk(nodes)
  return out
}

/** The folders that hold a file, so selecting it can unfold them. */
export function foldersOf(path: string): string[] {
  const parts = segmentsOf(path).slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}
