const SVG_NS = 'http://www.w3.org/2000/svg'

export type TypeKind = 'epic' | 'feature' | 'story' | 'bug' | 'task' | 'issue' | 'test' | 'other'

const KINDS: readonly [RegExp, TypeKind][] = [
  [/epic/i, 'epic'],
  [/feature/i, 'feature'],
  [/bug/i, 'bug'],
  [/task/i, 'task'],
  [/story|backlog item|requirement/i, 'story'],
  [/issue|impediment|risk/i, 'issue'],
  [/test/i, 'test']
]

const GLYPHS: Record<TypeKind, { color: string; paths: string[] }> = {
  epic: { color: '#e8710a', paths: ['M3.5 11.5 3 5.5l3 2.2L8 4l2 3.7 3-2.2-.5 6z'] },
  feature: { color: '#8a4fb0', paths: ['M5 3.5h6v3.2a3 3 0 0 1-6 0z', 'M8 9.7v2.3', 'M5.8 12.5h4.4'] },
  story: { color: '#0a8fc4', paths: ['M4 3.5h6.5a1.5 1.5 0 0 1 1.5 1.5v7.5H5.5A1.5 1.5 0 0 1 4 11z', 'M4 11a1.5 1.5 0 0 1 1.5-1.5H12'] },
  bug: { color: '#cc293d', paths: ['M6.2 6.8a1.8 1.8 0 0 1 3.6 0v3.4a1.8 1.8 0 0 1-3.6 0z', 'M4 7.5l2.2.8M12 7.5l-2.2.8M4 11l2.2-.8M12 11l-2.2-.8M6.6 5l-.8-1.3M9.4 5l.8-1.3'] },
  task: { color: '#c79a00', paths: ['M4.5 8.3 7 10.8l4.5-5'] },
  issue: { color: '#b4009e', paths: ['M8 4.2v5', 'M8 11.6v.4'] },
  test: { color: '#2e8b57', paths: ['M6.5 3.5h3', 'M7 3.5v3.2L4.5 11.5a.8.8 0 0 0 .7 1.2h5.6a.8.8 0 0 0 .7-1.2L9 6.7V3.5'] },
  other: { color: '#6b7280', paths: ['M5.2 5.2h5.6v5.6H5.2z'] }
}

export function typeKind(type: string): TypeKind {
  return KINDS.find(([pattern]) => pattern.test(type))?.[1] ?? 'other'
}

export function typeIcon(type: string): SVGSVGElement {
  const { color, paths } = GLYPHS[typeKind(type)]
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('class', 'type-icon')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', type)
  const title = document.createElementNS(SVG_NS, 'title')
  title.textContent = type
  const box = document.createElementNS(SVG_NS, 'rect')
  box.setAttribute('width', '16')
  box.setAttribute('height', '16')
  box.setAttribute('rx', '3')
  box.setAttribute('fill', color)
  svg.append(title, box)
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', '#fff')
    path.setAttribute('stroke-width', '1.4')
    path.setAttribute('stroke-linecap', 'round')
    path.setAttribute('stroke-linejoin', 'round')
    svg.append(path)
  }
  return svg
}
