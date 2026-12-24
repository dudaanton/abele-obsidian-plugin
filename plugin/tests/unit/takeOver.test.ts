import { expect, it } from 'vitest'
import type { ExternalDocument, ExternalRecord } from '@/sync/external/records'
import { takeOverOperation, withoutTakenOver } from '@/sync/external/takeOver'

const document = (ledgerId: string, files: string[], operations: unknown[] = []) =>
  ({
    ledgerId,
    files: files.map((fileId) => ({ fileId, ledgerId, binding: { generation: 1 } })),
    operations,
  }) as unknown as ExternalDocument
const taking = (from: string, fileId: string) =>
  takeOverOperation(
    from,
    { binding: { generation: 1 }, lastProvenLocalBase: null } as unknown as ExternalRecord,
    { fileId, versionId: 'version', path: 'Media/sample.bin', sha: 'sample', size: 1 }
  )
const owned = (documents: ExternalDocument[]) =>
  withoutTakenOver(documents).map((one) => [one.ledgerId, ...one.files.map((file) => file.fileId)])

it('leaves a file to the ledger that took it over, wherever that one is listed', () => {
  const left = document('left', ['first', 'second']),
    heir = document('heir', ['first'], [taking('left', 'first')])
  expect(owned([left, heir])).toEqual([
    ['left', 'second'],
    ['heir', 'first'],
  ])
  expect(owned([heir, left])).toEqual([
    ['heir', 'first'],
    ['left', 'second'],
  ])
})

it('follows a file through several owners', () => {
  expect(
    owned([
      document('one', ['file']),
      document('two', ['file'], [taking('one', 'file')]),
      document('three', ['file'], [taking('two', 'file'), taking('one', 'file')]),
    ])
  ).toEqual([['one'], ['two'], ['three', 'file']])
})

it('changes nothing when no file was taken over', () => {
  const documents = [document('one', ['file']), document('two', ['file'])]
  expect(withoutTakenOver(documents)).toBe(documents)
})
