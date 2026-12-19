/** Browser-side probe; the provider is replaced before any agent can send a request. */
export function frameProbe(clip: string, path: string): string {
  return String.raw`(async () => {
    const T = window.__abeleTest
    const registry = T.AgentRegistry.getInstance()
    const methods = ['defaultAgent', 'resolveModel', 'buildSystemPrompt', 'filterTools']
    const descriptors = methods.map(key => Object.getOwnPropertyDescriptor(registry, key))
    const stream = T.OpenAIClient.prototype.stream
    const source = Uint8Array.from(atob(${JSON.stringify(clip)}), c => c.charCodeAt(0))
    const path = ${JSON.stringify(path)}
    const file = await app.vault.createBinary(path, source.buffer)
    const before = app.vault.getFiles().map(f => f.path).sort().join('\n')
    let received = []
    let refusal = false
    try {
      registry.defaultAgent = () => ({ id: 'sample-frame-agent', name: 'Sample viewer', scope: [], fullVaultAccess: false })
      registry.resolveModel = () => ({ id: 'sample-vision', name: 'Sample vision', baseUrl: 'https://model.example',
        apiKey: '', maxTokens: 32, contextWindow: 8192, supportsReasoning: false })
      registry.buildSystemPrompt = async () => 'Sample system'
      registry.filterTools = () => []
      T.OpenAIClient.prototype.stream = async function* (_model, _system, messages) {
        received = messages[0].content
        if (refusal) { yield { type: 'error', error: 'Model does not support image input' }; return }
        yield { type: 'done', message: { role: 'assistant', content: [{ type: 'text', text: 'Frames received' }],
          model: 'sample-vision', stopReason: 'stop', timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 } } }
      }
      const ctx = T.networkSecurity.buildScriptContext({ params: {}, logs: [], signal: new AbortController().signal })
      const frames = await ctx.extractVideoFrames(path, { count: 3, maxWidth: 32, format: 'jpeg' })
      const pixels = []
      const pixelStats = []
      for (const [index, frame] of frames.entries()) {
        const image = new Image()
        await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = frame.dataUrl })
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data
        pixels.push(new Set(data).size)
        let min = 255, max = 0, opaquePixels = 0, nonBlackPixels = 0
        for (let i = 0; i < data.length; i += 4) {
          min = Math.min(min, data[i], data[i + 1], data[i + 2])
          max = Math.max(max, data[i], data[i + 1], data[i + 2])
          if (data[i + 3] === 255) opaquePixels++
          if (data[i] || data[i + 1] || data[i + 2]) nonBlackPixels++
        }
        pixelStats.push({ index, timestamp: frame.timestamp, width: canvas.width, height: canvas.height,
          uniqueValues: pixels[index], min, max, opaquePixels, nonBlackPixels })
        canvas.width = 0; canvas.height = 0
      }
      const reply = await ctx.agent('Describe the sample', { images: frames })
      const imageUrls = received.filter(part => part.type === 'image_url').map(part => part.image_url.url)
      refusal = true
      let error = ''
      try { await ctx.agent('Describe the sample', { images: frames }) } catch (e) { error = String(e.message || e) }
      const png = await ctx.extractVideoFrames(path, { count: 1, format: 'png' })
      return { reply, error, count: frames.length, timestamps: frames.map(f => f.timestamp),
        sizes: frames.map(f => [f.width, f.height]), pixels, pixelStats,
        distinct: new Set(frames.map(f => f.dataUrl)).size,
        imagesMatch: imageUrls.length === frames.length && imageUrls.every((url, i) => url === frames[i].dataUrl),
        png: png[0].dataUrl.startsWith('data:image/png;base64,'),
        unchanged: before === app.vault.getFiles().map(f => f.path).sort().join('\n') }
    } finally {
      T.OpenAIClient.prototype.stream = stream
      methods.forEach((key, i) => { if (descriptors[i]) Object.defineProperty(registry, key, descriptors[i]); else delete registry[key] })
      await app.vault.delete(file, true)
    }
  })()`
}
