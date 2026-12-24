let modelViewerPromise: Promise<void> | null = null

/** 仅在实际需要 3D 预览时加载并注册 <model-viewer>。 */
export function ensureModelViewer(): Promise<void> {
  if (typeof customElements !== 'undefined' && customElements.get('model-viewer')) return Promise.resolve()
  if (!modelViewerPromise) {
    modelViewerPromise = import('@google/model-viewer')
      .then(({ ModelViewerElement }) => {
        const dracoLocation = '/assets/model-viewer/draco/'
        const basisLocation = '/assets/model-viewer/basis/'
        const lottieLocation = '/model-viewer/lottie-loader.js'
        ModelViewerElement.dracoDecoderLocation = dracoLocation
        ModelViewerElement.ktx2TranscoderLocation = basisLocation
        ModelViewerElement.lottieLoaderLocation = lottieLocation
        ModelViewerElement.mapURLs(url => {
          if (/gstatic\.com\/draco/.test(url)) return dracoLocation
          if (/gstatic\.com\/basis-universal/.test(url)) return basisLocation
          if (/cdn\.jsdelivr\.net\/.*LottieLoader\.js/.test(url)) return lottieLocation
          return url
        })
        return customElements.whenDefined('model-viewer')
      })
      .then(() => undefined)
      .catch((error) => {
        modelViewerPromise = null
        throw error
      })
  }
  return modelViewerPromise
}
