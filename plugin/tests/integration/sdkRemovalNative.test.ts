// @vitest-environment node
import '../helpers/desktopRequire'
import { expect, it } from 'vitest'
import { promises as disk } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  retainRemoval,
  prepareRemovalCohort,
  recoverRemovals,
  retentionSnapshot,
} from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { LocalFolderPlacement } from '@/sync/localFolderPlacement'
import { nativeVault } from '../helpers/nativeRestartVault'
import { PRIVATE_REMOVAL_FILES } from '@/sync/privateRemovalFileSystem'

// Retention and recovery await real file/directory durability barriers. A busy
// disk can exceed the default budget even for this deliberately tiny fixture.
const nativeIoTimeout = 30_000

it.each([
  ['missing', 'single'],
  ['symlink', 'single'],
  ['missing', 'cohort'],
  ['symlink', 'cohort'],
] as const)(
  'restores changed native retained bytes at the connection root after a %s parent (%s)',
  async (mode, retention) => {
    const root = await disk.realpath(await disk.mkdtemp(join(tmpdir(), 'sample-retained-')))
    try {
      await disk.mkdir(join(root, 'Shared/Nested'), { recursive: true })
      await disk.writeFile(join(root, 'Shared/Nested/sample.md'), 'old')
      await disk.writeFile(join(root, 'Shared/keep.md'), 'kept')
      await disk.utimes(join(root, 'Shared/Nested/sample.md'), 1, 1)
      const app = nativeVault(root, disk, ['Shared/Nested/sample.md', 'Shared/keep.md'])
      const raw = new ObsidianFileSystem(app as never, {
        connectionId: 'sample-retention',
        fileScope: 'Shared',
      })
      const fs = new LocalFolderPlacement('Remote', 'Shared').fileSystem(raw)
      const expected = await raw.fingerprint('Shared/Nested/sample.md')
      const now = Date.now()
      const operation = {
        path: 'Remote/Nested/sample.md',
        expected,
        effect: { kind: 'remove' as const },
      }
      if (retention === 'cohort') {
        const cohort = await prepareRemovalCohort(fs, [{ operation }], { now: () => now })
        try {
          expect(await cohort.retain(operation)).toBe(true)
        } finally {
          // This test owns preparation, as core does; a host callback only borrows it.
          await cohort.close()
        }
      } else expect(await retainRemoval(fs, operation, { now, clock: () => now })).toBe(true)
      const rows = await retentionSnapshot(fs)
      expect(rows).toHaveLength(1)
      expect(
        await disk.readFile(
          join(
            root,
            '.abele-sync/connections/sample-retention/retained-removals',
            rows[0].id,
            'victim'
          ),
          'utf8'
        )
      ).toBe('old')
      await disk.writeFile(
        join(
          root,
          '.abele-sync/connections/sample-retention/retained-removals',
          rows[0].id,
          'victim'
        ),
        'changed retained bytes'
      )
      await disk.rm(join(root, 'Shared/Nested'), { recursive: true, force: true })
      if (mode === 'symlink') {
        await disk.mkdir(join(root, 'Other'))
        await disk.symlink(join(root, 'Other'), join(root, 'Shared/Nested'))
      }
      await recoverRemovals(fs, undefined, { now: () => now + 8 * 86400000, maxBytes: 0 })
      const restored = (await disk.readdir(join(root, 'Shared'))).filter(
        (name) => name !== 'Nested' && name !== 'keep.md'
      )
      expect(restored).toHaveLength(1)
      expect(await disk.readFile(join(root, 'Shared', restored[0]), 'utf8')).toBe(
        'changed retained bytes'
      )
      if (mode === 'symlink') expect(await disk.readdir(join(root, 'Other'))).toEqual([])
    } finally {
      await disk.rm(root, { recursive: true, force: true })
    }
  },
  nativeIoTimeout
)

it(
  'publishes recent retention metadata through the native connection port',
  async () => {
    const root = await disk.realpath(await disk.mkdtemp(join(tmpdir(), 'sample-retained-index-')))
    try {
      const raw = new ObsidianFileSystem(nativeVault(root, disk) as never, {
        connectionId: 'sample-retention',
      })
      const fs = raw[PRIVATE_REMOVAL_FILES]()
      const path = '.abele-sync/retained-removals/recent.json'
      const text = JSON.stringify({ summary: 'sample-checksum', owners: [] })
      await fs.writeAtomic(path, new TextEncoder().encode(text), 1000)
      expect(
        await disk.readFile(
          join(root, '.abele-sync/connections/sample-retention/retained-removals/recent.json'),
          'utf8'
        )
      ).toBe(text)
    } finally {
      await disk.rm(root, { recursive: true, force: true })
    }
  },
  nativeIoTimeout
)
