import { request } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ImageApiType } from '@/ai/types'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'
import { createEditImageTool } from '@/ai/tools/EditImageTool'
import { createDownloadImageTool } from '@/ai/tools/DownloadImageTool'
import { createReadImageTool } from '@/ai/tools/ReadImageTool'
import { createGenerateImageTool } from '@/ai/tools/GenerateImageTool'
import { checkRequestDestinations } from '@/secrets/destinations'
import { setRequestGuard } from '@/helpers/http'
import { useVault } from '../helpers/testEnv'
import { imageServer, picture } from '../helpers/imageServer'

afterEach(() => {
  setRequestGuard(undefined)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function generate(
  apiType: ImageApiType,
  size: number,
  scope = new ScopeResolver(),
  edit = false
) {
  useVault([]).secretStorage.setSecret('sample-key', 'sample-value')
  const app = GlobalStore.getInstance().app
  const server = await imageServer()
  const tracker = ChangeTracker.install(app)
  const recording = tracker.scope({ record: vi.fn() })
  try {
    const config = AbeleConfig.getInstance()
    config.ai = {
      ...DEFAULT_AI_SETTINGS,
      defaultImageModel: 'sample::image',
      imageProviders: [
        {
          id: 'sample',
          name: 'Sample',
          apiType,
          apiKeyId: 'sample-key',
          endpoint: server.origin + '/' + apiType + '/' + size,
          models: [
            {
              id: 'image',
              name: 'Image',
              size: '1024x1024',
              quality: 'medium',
              outputFormat: 'png',
            },
          ],
        },
      ],
    }
    setRequestGuard((params, consent) => checkRequestDestinations(params, config, consent))
    const net = { request: ({ url, ...opts }: { url: string }) => request(url, opts) }
    vi.stubGlobal('require', () => ({ remote: { net } }))
    const ctx = { app: recording.app, scope, interactive: true }
    let source: string | undefined
    if (edit) {
      const downloaded = await createDownloadImageTool().execute(
        'download',
        {
          url: server.origin + '/download/' + size,
          filename: 'sample',
        },
        undefined,
        ctx
      )
      source = downloaded.content[0].text.replace(/^Saved: /, '')
      scope.addFile(source)
      const read = await createReadImageTool().execute('read', { path: source }, undefined, ctx)
      expect(JSON.stringify(read.injectMessages)).toContain('vault:' + source)
    }
    const tool = edit ? createEditImageTool() : createGenerateImageTool()
    expect(JSON.stringify(tool.parameters)).toContain('sample::image')
    const result = await tool.execute(
      'sample',
      { prompt: 'Draw a blue checkerboard with pale squares.', ...(source ? { source } : {}) },
      undefined,
      ctx
    )
    const path = (result.details as { imagePath: string }).imagePath
    const file = app.vault.getFileByPath(path)!
    expect(Buffer.from(await app.vault.readBinary(file)).equals(picture(size))).toBe(true)
    return path
  } finally {
    recording.close()
    tracker.uninstall()
    server.close()
  }
}

for (const api of ['openai', 'openrouter'] as const) {
  it(
    'downloads, reads and edits a large PNG through ' + api,
    async () => {
      expect(await generate(api, 1.5, new ScopeResolver(), true)).toMatch(/image-.*\.png$/)
    },
    30000
  )
  it.each([1.5, 5, 15])(
    'saves a %s MiB PNG through ' + api,
    async (size) => {
      const scope = new ScopeResolver()
      const path = await generate(api, size, scope)
      expect(scope.entries.value).toContainEqual({ type: 'file', path })
    },
    30000
  )
}

it('keeps the saved image result if scope bookkeeping fails', async () => {
  const scope = new ScopeResolver()
  vi.spyOn(scope, 'addFile').mockImplementation(() => {
    throw new RangeError('sample failure')
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await generate('openai', 1.5, scope)).toMatch(/\.png$/)
  expect(log.mock.calls.flat().join(' ')).toContain('imageGeneration.test.ts')
}, 30000)
