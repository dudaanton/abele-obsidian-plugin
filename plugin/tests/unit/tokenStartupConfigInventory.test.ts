import { expect, it, vi } from 'vitest'
import { EXTERNAL_INSPECTION_KEY } from '@/sync/external/pluginSafety'
import { tokenHostFixture } from '../helpers/tokenHostFixture'

it('lists settings added since a previous connection cached its inspection', async () => {
  const scope = { kind: 'folder', id: 'sample-root', path: '/' }
  const transport: typeof fetch = async (input) =>
    new URL(String(input)).pathname === '/v2/connection'
      ? Response.json({
          protocol: 2,
          token_id: 'sample-token',
          space_id: 'sample-space',
          scope,
          status: 'active',
          limits: { max_file_bytes: 1000000, quota_bytes: null },
        })
      : new URL(String(input)).pathname === '/v2/connection/items'
        ? new Response(null, { status: 404 })
        : Response.json({ items: [], cursor: 1, next: null })
  const { app, host, ui, id, registry } = tokenHostFixture(transport, [
    { path: 'Sample.md', content: 'cached note', mtime: 1000, ctime: 1000 },
  ])
  await app.vault.adapter.write('.abele-sync-ignore', '*\n')
  app.saveLocalStorage(EXTERNAL_INSPECTION_KEY, {
    schema: 1,
    entries: [{ path: 'Sample.md', size: 11, mtime: 1000, ctime: 1000, marker: false }],
  })
  const path = '.obsidian/hotkeys.json'
  await app.vault.adapter.mkdir('.obsidian')
  await app.vault.adapter.write(path, '{"sample":true}')
  try {
    host.start()
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true), { timeout: 10000 })
    await vi.waitFor(() => expect(registry.records()[0].status).toBe('idle'), { timeout: 10000 })
    const runtime = Reflect.get(host, 'live').get(id)
    const fs = Reflect.get(runtime, 'options').fs
    expect(await Array.fromAsync(fs.list())).toContainEqual(
      expect.objectContaining({ path, size: 15 })
    )
  } finally {
    await host.close()
  }
})
