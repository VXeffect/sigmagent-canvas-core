export const EDGE_FLOW_COLOR = 'var(--edge-flow)'

const LEGACY_FLOW_STROKES = new Set([
  '#14b8a6',
  'rgb(20, 184, 166)',
  'rgba(20, 184, 166, 1)',
])

function normalizeStroke(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function resolveEdgeStroke(selected: boolean, explicitStroke?: string): string {
  if (selected) return 'var(--accent)'
  if (!explicitStroke || LEGACY_FLOW_STROKES.has(normalizeStroke(explicitStroke))) return EDGE_FLOW_COLOR
  return explicitStroke
}
