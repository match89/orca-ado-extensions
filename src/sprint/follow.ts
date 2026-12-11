import type { EditorDocument, EditorDocumentApi } from 'orca/frame'
import { remember } from '../board/document'
import { parseSprintRef, type SprintRef } from './ref'

export { remember }

export interface SprintScreen {
  sprint(ref: SprintRef): void
  invalid(): void
  picker(): void
}

export async function followDocument(doc: EditorDocumentApi, screen: SprintScreen): Promise<void> {
  const show = (document: EditorDocument): void => {
    const text = document.content.kind === 'text' ? document.content.text : ''
    const ref = parseSprintRef(text)
    if (ref) screen.sprint(ref)
    else if (text.trim() === '') screen.picker()
    else screen.invalid()
  }
  const first = await doc.get().catch(() => null)
  if (first) show(first)
  else screen.invalid()
  doc.onDidChange(show)
}
