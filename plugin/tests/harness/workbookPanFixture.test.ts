import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { sampleRows, sampleXlsx } from '../fixtures/xlsx/sampleXlsx'
import { openXlsx } from '@/spreadsheet/package'

it('gives the native pan probe enough columns to overflow any supported phone viewport', async () => {
  const source = readFileSync('tests/e2e/xlsx.e2e.test.ts', 'utf8')
  const declaration = source.match(/const panBytes = ([\s\S]*?)\nconst /)![1]
  const encoded = new Function(
    'Buffer',
    'sampleXlsx',
    'sampleRows',
    'bytes',
    `return ${declaration}`
  )(Buffer, sampleXlsx, sampleRows, Buffer.from(sampleXlsx()).toString('base64')) as string
  const book = await openXlsx(new Uint8Array(Buffer.from(encoded, 'base64')))
  expect((await book.sheet('Sample')).maxColumn).toBeGreaterThanOrEqual(26)
})
