// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { selectiveDefaults } from '@abele/sync-sdk/core'
import Database from 'better-sqlite3'
import { personalBinding } from '../../node_modules/@abele/sync-sdk/dist/internal/node/config.js'
import { personalStamp } from '../../node_modules/@abele/sync-sdk/dist/internal/node/externalSafety.js'
import { assertLocalSafety } from '../../node_modules/@abele/sync-sdk/dist/internal/node/externalSafety.js'
import { SqliteStateStore } from '../../node_modules/@abele/sync-sdk/dist/internal/node/sqliteState.js'

vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>()
  return {
    ...original,
    readFileSync: vi.fn(original.readFileSync),
    realpathSync: vi.fn(original.realpathSync),
  }
})

const roots: string[] = []
function fixture() {
  mkdirSync('../.scratch', { recursive: true })
  const root = mkdtempSync('../.scratch/desktop-guard-')
  roots.push(root)
  return root
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('reads one fresh config snapshot per binding check and rejects changed or malformed evidence', () => {
  const root = fixture()
  mkdirSync(join(root, '.abele-sync'))
  const file = join(root, '.abele-sync/config.json')
  const cfg = {
    serverUrl: 'https://sync.example',
    vaultId: 'sample-space',
    deviceId: 'sample-token',
    deviceToken: 'sample-credential',
    deviceName: 'sample',
    selective: selectiveDefaults(),
  }
  writeFileSync(file, JSON.stringify(cfg))
  vi.mocked(readFileSync).mockClear()
  const first = personalStamp(root)
  expect(vi.mocked(readFileSync).mock.calls.filter(([path]) => path === file)).toHaveLength(1)
  writeFileSync(file, JSON.stringify({ ...cfg, deviceId: 'other-token' }))
  expect(personalStamp(root)).not.toBe(first)
  writeFileSync(file, '{')
  expect(() => personalStamp(root)).toThrow()
  const descriptor = {
    ledgerId: 'sample-ledger',
    instanceId: '11111111-1111-1111-1111-111111111111',
    binding: personalBinding(cfg, 7),
  }
  writeFileSync(
    file,
    JSON.stringify({ format: 'abele.cli', schema: 2, connection: cfg, descriptor })
  )
  vi.mocked(readFileSync).mockClear()
  expect(JSON.parse(personalStamp(root))).toMatchObject({ binding: { generation: 7 }, descriptor })
  expect(vi.mocked(readFileSync).mock.calls.filter(([path]) => path === file)).toHaveLength(1)
  writeFileSync(
    file,
    JSON.stringify({
      format: 'abele.cli',
      schema: 2,
      connection: { ...cfg, deviceId: 'other-token' },
      descriptor,
    })
  )
  expect(() => personalStamp(root)).toThrow()
})

it.skipIf(process.env.ABELE_TEST_NO_NATIVE_SQLITE === '1')(
  'checks the live ledger inode without resolving the identical pathname twice',
  () => {
    const root = fixture()
    const file = join(root, 'ledger.db')
    const store = SqliteStateStore.open(file)
    let replacement: SqliteStateStore | undefined
    try {
      vi.mocked(realpathSync).mockClear()
      expect(store.isLedgerFile(file)).toBe(true)
      expect(vi.mocked(realpathSync).mock.calls).toHaveLength(0)
      mkdirSync(join(root, 'nested'))
      expect(store.isLedgerFile(root + '/nested/../ledger.db')).toBe(true)
      expect(vi.mocked(realpathSync).mock.calls).toHaveLength(2)
      renameSync(file, join(root, 'previous.db'))
      replacement = SqliteStateStore.open(file)
      expect(store.isLedgerFile(file)).toBe(false)
      rmSync(file)
      expect(store.isLedgerFile(file)).toBe(false)
    } finally {
      replacement?.close()
      store.close()
    }
  }
)

it.skipIf(process.env.ABELE_TEST_NO_NATIVE_SQLITE === '1')(
  'inspects malformed metadata keys through a sparse index and still detects new evidence',
  () => {
    const root = fixture()
    const file = join(root, 'state.db')
    const writer = new Database(file)
    let store: SqliteStateStore | undefined
    let reader: InstanceType<typeof Database> | undefined
    try {
      // Upgrade an existing ledger without changing its ordinary rows.
      writer.exec('create table meta (key text primary key, value text not null)')
      const insert = writer.prepare('insert into meta (key, value) values (?, ?)')
      writer.transaction(() => {
        for (let i = 0; i < 500; i++) insert.run(`sample:${i}`, 'value')
      })()
      store = SqliteStateStore.open(file)
      // The fence opens its read-only inspection handle after the schema upgrade.
      reader = new Database(file, { readonly: true })
      const query = "SELECT key, value FROM meta WHERE typeof(key) <> 'text'"
      const plan = reader.prepare('EXPLAIN QUERY PLAN ' + query).all() as { detail: string }[]
      expect(plan.some((row) => row.detail.includes('USING INDEX meta_nontext_keys'))).toBe(true)
      expect(reader.prepare(query).all()).toEqual([])
      expect(() =>
        assertLocalSafety(root, false, false, false, false, false, undefined, root)
      ).not.toThrow()
      insert.run(Buffer.from([0, 1]), 'malformed')
      expect(reader.prepare(query).all()).toHaveLength(1)
      expect(() =>
        assertLocalSafety(root, false, false, false, false, false, undefined, root)
      ).toThrow()
    } finally {
      reader?.close()
      writer.close()
      store?.close()
    }
  }
)
