import ScrollMore from '@/components/obsidian/ScrollMore.vue'
import { SyncCancelled } from '@abele/sync-sdk/core'
/**
 * One file's history, as the dialog behind "Open version history" shows it.
 *
 * The server keeps the versions and this device keeps only the id it knows the file by, so
 * what is asserted here is the joining of the two: the ledger says which file, the server says
 * what happened to it, and the vault says what the file holds now — which is what makes a
 * preview a diff rather than a dump. Nothing here talks to a server; the client and the
 * service are stand-ins whose shape is the shape the real ones publish.
 *
 * A restore is a commit, and a commit that the server refuses answers 200 with `rejected`
 * rather than throwing. Half of what follows is about that difference.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { Notice } from 'obsidian'
import type { CommitOpResult, VersionInfo } from '@abele/sync-sdk/protocol'
import VersionHistoryModal from '@/components/sync/VersionHistoryModal.vue'
import Button from '@/components/obsidian/Button.vue'
import ObsidianModal from '@/components/obsidian/Modal.vue'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import * as TokenHistory from '@/sync/tokenHistory'
import { DISCONNECTED_STATUS, type SyncStatus } from '@/sync/status'
import { useVault } from '../helpers/testEnv'

/** The dialog itself is Obsidian's; unwrapping it puts the body where a query can reach it. */
const STUBS = { ObsidianModal: { template: '<div><slot /></div>' } }

it('sizes short history to its contents while keeping the native phone sheet', async () => {
  const screen = open()
  await flushPromises()
  const modal = screen.findComponent(ObsidianModal)
  expect(modal.attributes('size')).not.toBe('tall')
  expect(modal.attributes('phone-sheet')).toBeDefined()
  screen.unmount()
})

it('separates version facts with the same dots as comparison rows', async () => {
  const screen = open()
  await flushPromises()
  expect(screen.find('.abele-entry-row__meta').text()).toMatch(
    /\d{2}:\d{2} · Laptop · 1\.0 KB · #4/
  )
  screen.unmount()
})

const PATH = 'Notes/a.md'
/** What the note holds on this device, which is the right-hand side of every preview. */
const CURRENT = 'one\ntwo\n'

const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString()

const version = (over: Partial<VersionInfo> & { no: number }): VersionInfo => ({
  version_id: `v${over.no}`,
  seq: over.no,
  op: 'modify',
  path: PATH,
  sha: `sha-${over.no}`,
  size: 1024,
  mtime: Date.now() - 5 * 60_000,
  actor: { kind: 'device', id: 'd1', name: 'Desktop' },
  at: minutesAgo(1),
  merge: null,
  ...over,
})

/**
 * Four versions, newest first as the server keeps them. `#4` is the one this device is at and
 * `#3` is a deletion: both are versions there is nothing to restore *to*, which is what the
 * disabled buttons below are about.
 */
const HISTORY: VersionInfo[] = [
  version({ no: 4, op: 'modify', actor: { kind: 'device', id: 'd1', name: 'Laptop' } }),
  version({ no: 3, op: 'delete', size: 0, sha: null }),
  version({ no: 2, op: 'restore', size: 2048 }),
  version({ no: 1, op: 'create' }),
]

const ENTRY = {
  path: PATH,
  wirePath: PATH,
  fileId: 'file-1',
  versionId: 'v4',
  sha: 'sha-4',
  size: 8,
  mtime: 0,
}

/** What the server answers a restore it accepted with. */
const APPLIED: CommitOpResult = {
  status: 'applied',
  file_id: 'file-1',
  version_id: 'v5',
  seq: 5,
  path: PATH,
  sha: 'sha-5',
  size: 1024,
  mtime: 0,
}

/** And what it answers one it refused with — a 200, not a throw. */
const rejected = (message: string): CommitOpResult => ({
  status: 'rejected',
  code: 'conflict',
  message,
})

const client = {
  versions: vi.fn(),
  versionBytes: vi.fn(),
  restore: vi.fn(),
}

const service = {
  status: ref<SyncStatus>({ ...DISCONNECTED_STATUS }),
  log: ref<string[]>([]),
  connected: true,
  isConnected: vi.fn(() => service.connected),
  client: vi.fn(() => (service.connected ? client : null)),
  entryFor: vi.fn(),
  syncNow: vi.fn(),
  stateOf: () => service.status.value.state,
  note: vi.fn(),
}

const open = (path = PATH) =>
  mount(VersionHistoryModal, { props: { path }, global: { stubs: STUBS } })
type Screen = ReturnType<typeof open>

const rows = (screen: Screen) => screen.findAll('.abele-version-history__row')

const titles = (screen: Screen): string[] =>
  rows(screen).map((row) => `#${row.attributes('data-version')}`)

const cardFor = (screen: Screen, no: number) =>
  rows(screen).find((row) => row.attributes('data-version') === String(no))

const metaOf = (screen: Screen, no: number): string[] =>
  cardFor(screen, no)
    ?.findAll('.abele-entry-row__meta > span')
    .flatMap((fact) => fact.text().split(' · ')) ?? []

/** Opens one version's row, where its single Restore is, and gives that button. */
const restoreFor = async (screen: Screen, no: number) => {
  if (!cardFor(screen, no)?.classes('is-active')) {
    await cardFor(screen, no)?.trigger('click')
    await flushPromises()
  }
  return cardFor(screen, no)
    ?.findAllComponents(Button)
    .find((button) => button.props('text') === 'Restore')
}

const diffLines = (screen: Screen): string[] =>
  screen.findAll('.abele-version-history__diff-line').map((line) => line.text())

const errorLine = (screen: Screen): string =>
  screen.find('.abele-version-history__error').exists()
    ? screen.find('.abele-version-history__error').text()
    : ''

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

/** Presses Restore on one version and answers the question it asks. */
const confirmRestore = async (screen: Screen, no: number): Promise<void> => {
  await (await restoreFor(screen, no))?.trigger('click')
  screen.findComponent(ConfirmModal).vm.$emit('confirm')
  await flushPromises()
}

beforeEach(() => {
  useVault([{ path: PATH, content: CURRENT }])
  Notice.shown.length = 0
  service.connected = true
  service.status.value = { ...DISCONNECTED_STATUS, state: 'idle' }
  service.entryFor.mockResolvedValue(ENTRY)
  client.versions.mockReset().mockResolvedValue(HISTORY)
  client.versionBytes.mockResolvedValue(bytesOf('one\nTWO\n'))
  client.restore.mockResolvedValue(APPLIED)
  vi.spyOn(TokenHistory, 'tokenHistory').mockReturnValue(service as never)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('what has happened to a file', () => {
  it('asks the server about the id this device knows the file by', async () => {
    const screen = open()
    await flushPromises()

    expect(service.entryFor).toHaveBeenCalledWith(PATH)
    expect(client.versions).toHaveBeenCalledWith('file-1', { limit: 50 })
    expect(rows(screen)).toHaveLength(4)
  })

  it('pages beyond fifty versions and can preview and restore an older version', async () => {
    client.versions
      .mockResolvedValueOnce(Array.from({ length: 50 }, (_, n) => version({ no: 100 - n })))
      .mockResolvedValueOnce(Array.from({ length: 50 }, (_, n) => version({ no: 50 - n })))
      .mockResolvedValueOnce([])
    const screen = open()
    await flushPromises()
    // Older versions are read as the end of the list scrolls into view.
    const older = () => screen.findComponent(ScrollMore)
    expect(older().exists()).toBe(true)
    older().vm.$emit('more')
    await flushPromises()
    expect(client.versions).toHaveBeenLastCalledWith('file-1', { limit: 50, before: 51 })
    expect(titles(screen)).toHaveLength(100)
    await cardFor(screen, 20)!.trigger('click')
    await flushPromises()
    expect(client.versionBytes).toHaveBeenCalledWith('file-1', 'v20')
    await confirmRestore(screen, 20)
    expect(client.restore).toHaveBeenCalledWith('file-1', 'v20', expect.any(String))
  })

  it('lists the versions newest first', async () => {
    const screen = open()
    await flushPromises()

    expect(titles(screen)).toEqual(['#4', '#3', '#2', '#1'])
  })

  it('says what each version did, who did it, when, and how big it left the file', async () => {
    const screen = open()
    await flushPromises()

    expect(rows(screen).map((row) => row.find('.abele-entry-row__title').text())).toEqual([
      'Edited',
      'Deleted',
      'Restored',
      'Created',
    ])
    // The day is the heading over the rows; the row says the time in it.
    expect(metaOf(screen, 4)).toEqual([
      expect.stringMatching(/^\d\d:\d\d$/),
      'Laptop',
      '1.0 KB',
      '#4',
    ])
    expect(metaOf(screen, 2)).toContain('2.0 KB')
  })

  /**
   * A merge row is written by the device whose change caused it, whatever bytes it holds: a
   * joiner that lost under "The server wins" shows as having merged. Whose version the row
   * really holds is in `merge.head_version_id`, and that is what the card says.
   */
  describe('whose version a merge kept', () => {
    const laptop = { kind: 'device' as const, id: 'd1', name: 'Laptop' }
    const phone = { kind: 'device' as const, id: 'd2', name: 'Phone' }
    const merged = (sha: string, incoming = 'sha-2') =>
      version({
        no: 3,
        op: 'merge',
        sha,
        actor: phone,
        merge: {
          base_version_id: null,
          head_version_id: 'v1',
          incoming_sha: incoming,
          clean: false,
        },
      })
    const history = (top: VersionInfo): VersionInfo[] => [
      top,
      version({ no: 2, op: 'modify', sha: 'sha-2', actor: phone }),
      version({ no: 1, op: 'create', sha: 'sha-1', actor: laptop }),
    ]
    const subtitleOf = async (top: VersionInfo): Promise<unknown> => {
      client.versions.mockResolvedValue(history(top))
      const screen = open()
      await flushPromises()
      const line = cardFor(screen, 3)?.find('.abele-version-history__merge')
      return line?.exists() ? line.text() : undefined
    }

    it('names the device whose version was kept, not the one that wrote the row', async () => {
      expect(await subtitleOf(merged('sha-1'))).toBe("Kept Laptop's version")
    })

    it('names the sender when the incoming bytes were kept', async () => {
      expect(await subtitleOf(merged('sha-2'))).toBe("Kept Phone's version")
    })

    it('says both were merged when the result is neither', async () => {
      expect(await subtitleOf(merged('sha-9'))).toBe("Merged Laptop's and Phone's edits")
    })

    it('says nothing more when the kept version is beyond the page', async () => {
      const top = merged('sha-1')
      client.versions.mockResolvedValue([top])
      const screen = open()
      await flushPromises()
      expect(cardFor(screen, 3)?.find('.abele-version-history__merge').exists()).toBe(false)
    })

    it('gives an ordinary version no such line', async () => {
      const screen = open()
      await flushPromises()
      expect(cardFor(screen, 4)?.find('.abele-version-history__merge').exists()).toBe(false)
    })
  })

  it('says a file nobody has synced has no history, rather than sitting empty', async () => {
    service.entryFor.mockResolvedValue(null)
    const screen = open()
    await flushPromises()

    expect(screen.findComponent(EmptyState).props('text')).toContain('has not been synced')
    expect(client.versions).not.toHaveBeenCalled()
  })

  it('says where a history lives when this device is not connected to a server', async () => {
    service.connected = false
    const screen = open()
    await flushPromises()

    expect(screen.findComponent(EmptyState).props('text')).toContain('not connected')
  })

  it('says so rather than sitting empty when the server refuses', async () => {
    client.versions.mockRejectedValue(new Error('the server never answered'))
    const screen = open()
    await flushPromises()

    expect(errorLine(screen)).toContain('the server never answered')
    // Not the empty state: nothing is known to be empty, only unreadable.
    expect(screen.findComponent(EmptyState).exists()).toBe(false)
  })

  /** The ledger is a database, and a database that will not open must not read for ever. */
  it('says so rather than reading for ever when the ledger cannot be opened', async () => {
    service.entryFor.mockRejectedValue(new Error('the ledger would not open'))
    const screen = open()
    await flushPromises()

    expect(errorLine(screen)).toContain('the ledger would not open')
    expect(screen.text()).not.toContain('Reading this file')
  })
})

describe('the preview', () => {
  it('shows a unified diff of the version against the file as it stands', async () => {
    const screen = open()
    await flushPromises()

    await cardFor(screen, 4)?.trigger('click')
    await flushPromises()

    expect(client.versionBytes).toHaveBeenCalledWith('file-1', 'v4')
    const lines = diffLines(screen)
    expect(lines[0]).toBe(`--- ${PATH} #4`)
    expect(lines[1]).toBe(`+++ ${PATH} as it is now`)
    // What the version said, and what the file says instead.
    expect(lines).toContain('-TWO')
    expect(lines).toContain('+two')
  })

  /** Fifty versions is fifty downloads; a person reads one or two of them. */
  it('fetches the bytes of a version only when somebody opens it', async () => {
    const screen = open()
    await flushPromises()

    expect(client.versionBytes).not.toHaveBeenCalled()

    await cardFor(screen, 2)?.trigger('click')
    await flushPromises()

    expect(client.versionBytes).toHaveBeenCalledTimes(1)
    expect(client.versionBytes).toHaveBeenCalledWith('file-1', 'v2')
  })

  it('closes a preview that is already open rather than fetching it again', async () => {
    const screen = open()
    await flushPromises()
    await cardFor(screen, 4)?.trigger('click')
    await flushPromises()

    await cardFor(screen, 4)?.trigger('click')
    await flushPromises()

    expect(diffLines(screen)).toEqual([])
    expect(client.versionBytes).toHaveBeenCalledTimes(1)
  })

  it('says so when a version holds exactly what the file holds now', async () => {
    client.versionBytes.mockResolvedValue(bytesOf(CURRENT))
    const screen = open()
    await flushPromises()

    await cardFor(screen, 4)?.trigger('click')
    await flushPromises()

    expect(screen.text()).toContain('exactly what the file says now')
  })

  /** Two versions of a picture differ; saying so line by line is a wall of bytes. */
  it.each(['Attachments/photo.png', 'my.notes/README', 'Recordings/take.mp3'])(
    'offers no preview at all for %s, which is not text',
    async (path) => {
      const screen = open(path)
      await flushPromises()

      await rows(screen)[1].trigger('click')
      await flushPromises()

      expect(client.versionBytes).not.toHaveBeenCalled()
      expect(diffLines(screen)).toEqual([])
      // It opens on its Restore alone.
      expect(await restoreFor(screen, 3)).toBeUndefined()
      expect(await restoreFor(screen, 2)).toBeDefined()
    }
  )

  it('offers a preview for a note inside a folder with a dot in its name', async () => {
    const screen = open('my.notes/a.md')
    await flushPromises()

    await rows(screen)[0].trigger('click')
    await flushPromises()

    expect(client.versionBytes).toHaveBeenCalled()
  })

  it('says so rather than drawing question marks when the bytes are not text after all', async () => {
    client.versionBytes.mockResolvedValue(new Uint8Array([0x89, 0x00, 0x1a]))
    const screen = open()
    await flushPromises()

    await cardFor(screen, 4)?.trigger('click')
    await flushPromises()

    expect(screen.text()).toContain('not text')
    expect(diffLines(screen)).toEqual([])
  })
})

describe('what cannot be restored', () => {
  it('offers no restore for the version the file is already at', async () => {
    const screen = open()
    await flushPromises()

    expect(await restoreFor(screen, 4)).toBeUndefined()
    expect(cardFor(screen, 4)?.text()).toContain('already the current version')
  })

  it('offers no restore for a version that deleted the file', async () => {
    const screen = open()
    await flushPromises()

    expect(await restoreFor(screen, 3)).toBeUndefined()
    expect(cardFor(screen, 3)?.text()).toContain('no content to put back')
  })

  it('offers a restore for every version that has content behind it', async () => {
    const screen = open()
    await flushPromises()

    expect((await restoreFor(screen, 2))?.props('disabled')).toBe(false)
    expect((await restoreFor(screen, 1))?.props('disabled')).toBe(false)
  })
})

describe('putting an old version back', () => {
  it('asks first, rather than restoring on the click', async () => {
    const screen = open()
    await flushPromises()

    await (await restoreFor(screen, 2))?.trigger('click')

    expect(client.restore).not.toHaveBeenCalled()
    expect(screen.findComponent(ConfirmModal).props('message')).toContain('#2')
  })

  it('restores that version and pulls it onto disk once the question is answered', async () => {
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    expect(client.restore).toHaveBeenCalledWith('file-1', 'v2', expect.any(String))
    // The commit is on the server; the engine is what puts the bytes back in the vault.
    expect(service.syncNow).toHaveBeenCalled()
    expect(screen.emitted('close')).toHaveLength(1)
  })

  it('syncs only the item that holds the file', async () => {
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    // Another item's pull is slow or fails on its own; this version does not wait for it.
    expect(service.syncNow).toHaveBeenCalledExactlyOnceWith([client])
  })

  it('says the version reaches the file when sync resumes, while it is paused', async () => {
    service.status.value = { ...DISCONNECTED_STATUS, state: 'paused' }
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    expect(Notice.shown).toEqual([
      `${PATH} is at version #2 on the server; it reaches this device when sync is resumed.`,
    ])
  })

  it('says the version is restored on the server when only the pull after it fails', async () => {
    service.syncNow.mockRejectedValueOnce(new Error('the connection was lost'))
    const screen = open()
    await flushPromises()
    await confirmRestore(screen, 2)
    expect(screen.text()).not.toContain('the connection was lost')
    expect(Notice.shown.at(-1)).toContain('at the next sync that gets through')
    expect(screen.emitted('close')).toHaveLength(1)
  })

  /** A restore retried under the key it was first sent with is the first answer again. */
  it('sends a key of its own so a retried restore is not a second version', async () => {
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    const key = client.restore.mock.calls[0][2] as string
    expect(key).toMatch(/[0-9a-f-]{8,}/)
  })

  it('restores the version whose button was pressed, not the newest', async () => {
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 1)

    expect(client.restore).toHaveBeenCalledWith('file-1', 'v1', expect.any(String))
  })

  /**
   * The one that matters most: the server says no by answering, not by failing. A dialog that
   * read only the exceptions would announce a refusal as a success and leave the person
   * looking for a note that never changed.
   */
  it('does not announce a refusal as a restore', async () => {
    client.restore.mockResolvedValue(rejected('that version has no content'))
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    expect(errorLine(screen)).toContain('that version has no content')
    expect(service.syncNow).not.toHaveBeenCalled()
    expect(Notice.shown).toEqual([])
    expect(screen.emitted('close')).toBeUndefined()
  })

  it('leaves the whole history readable after a refusal', async () => {
    client.restore.mockResolvedValue(rejected('that version has no content'))
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    expect(titles(screen)).toEqual(['#4', '#3', '#2', '#1'])
    expect(screen.findComponent(EmptyState).exists()).toBe(false)
  })

  it('says why rather than closing when the request itself fails', async () => {
    client.restore.mockRejectedValue(new Error('the server never answered'))
    const screen = open()
    await flushPromises()

    await confirmRestore(screen, 2)

    expect(service.syncNow).not.toHaveBeenCalled()
    expect(screen.emitted('close')).toBeUndefined()
    expect(errorLine(screen)).toContain('the server never answered')
    expect(titles(screen)).toHaveLength(4)
  })

  /** Restoring is about content. A move is not undone by putting an old version back. */
  it('says that restoring a move does not move the file back', async () => {
    client.versions.mockResolvedValue([
      HISTORY[0],
      version({ no: 2, op: 'move', path: 'Notes/old-name.md' }),
    ])
    const screen = open()
    await flushPromises()

    await (await restoreFor(screen, 2))?.trigger('click')

    const message = screen.findComponent(ConfirmModal).props('message') as string
    expect(message).toContain('Notes/old-name.md')
    expect(message).toContain('the move itself is not undone')
  })
})

it('releases retained preview text when the preview collapses', async () => {
  const screen = open()
  await flushPromises()
  await cardFor(screen, 4)?.trigger('click')
  await flushPromises()
  const state = screen.vm.$.setupState as { diff: string[] }
  expect(state.diff.length).toBeGreaterThan(0)
  await cardFor(screen, 4)?.trigger('click')
  await flushPromises()
  expect(state.diff).toEqual([])
})

it('does not turn an interrupted preview into a history error', async () => {
  client.versionBytes.mockRejectedValueOnce(new SyncCancelled())
  const screen = open()
  await flushPromises()
  await cardFor(screen, 4)?.trigger('click')
  await flushPromises()
  expect(screen.text()).not.toContain('sync stopped')
  expect(screen.vm.$.setupState.previewNote).toBeNull()
})

it('does not rebuild preview text after the dialog unmounts during a download', async () => {
  let release!: (bytes: Uint8Array) => void
  client.versionBytes.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    })
  )
  const screen = open()
  await flushPromises()
  await cardFor(screen, 4)?.trigger('click')
  const state = screen.vm.$.setupState as { diff: string[]; selected: string | null }
  screen.unmount()
  release(bytesOf('sample late version text'))
  await flushPromises()
  expect(state.selected).toBeNull()
  expect(state.diff).toEqual([])
})
