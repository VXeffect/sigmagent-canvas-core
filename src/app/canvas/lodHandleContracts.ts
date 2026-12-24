type LODOutputHandle = {
  id?: string
  label?: string
  color?: string
  top?: string
}

export function resolveLodOutputHandles<T extends LODOutputHandle>(lodOutputHandles?: T[], assetOnlyOutputHandles?: T[], outputHandles?: T[]): T[] | undefined {
  return lodOutputHandles ?? assetOnlyOutputHandles ?? outputHandles
}

type TimelineLodTrack = {
  kind: 'video' | 'audio' | 'subtitle'
  id: string
}

export function getPdfToolsInputCount(mode: string, rawCount: unknown): number {
  if (mode !== 'merge' && mode !== 'img2pdf') return 0
  const minInputs = mode === 'img2pdf' ? 1 : 2
  const maxInputs = mode === 'merge' ? 20 : 10
  const parsed = Number(rawCount)
  const count = Number.isFinite(parsed) ? Math.floor(parsed) : minInputs
  return Math.max(minInputs, Math.min(maxInputs, count))
}

export function getPdfToolsInputHandles(mode: string, rawCount: unknown): string[] | [undefined] {
  if (mode !== 'merge' && mode !== 'img2pdf') return [undefined]
  const count = rawCount === undefined ? (mode === 'merge' ? 3 : 1) : getPdfToolsInputCount(mode, rawCount)
  return Array.from({ length: count }, (_, index) => `in-${index}`)
}

export function getVideoEditLodInputHandles(mode: string, rawInputCount: unknown, tracks: ReadonlyArray<TimelineLodTrack>): Array<string | undefined> | undefined {
  if (mode === 'trim') return tracks.map(track => `track-${track.kind}-${track.id}`)
  if (mode === 'merge' || mode === 'composite') {
    const parsed = Number(rawInputCount)
    const count = Number.isFinite(parsed) ? Math.floor(parsed) : 2
    return Array.from({ length: Math.max(2, count) }, (_, index) => `in-${index}`)
  }
  return undefined
}

const REF_IMAGE_TOOLS = new Set(['sigmagent_tripo_image_to_3d_model', 'sigmagent_tripo_texture_paint'])

export function getSigmAgent3DLodInputHandles(tool: string): string[] {
  return REF_IMAGE_TOOLS.has(tool) ? Array.from({ length: 4 }, (_, index) => `ref-image-${index}`) : []
}

export function usesSigmAgent3DReferenceImages(tool: string): boolean {
  return REF_IMAGE_TOOLS.has(tool)
}
