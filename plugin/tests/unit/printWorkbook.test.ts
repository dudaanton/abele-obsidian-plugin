import { expect, it } from 'vitest'
import 'obsidian'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { printWorkbook } from '@/markdown/printWorkbook'
import { openXlsx } from '@/spreadsheet/package'
import { sampleParts } from '../fixtures/xlsx/sampleXlsx'

it('omits hidden worksheet rows, columns and sheets', async () => {
  const parts = sampleParts(
    `<row r="1"><c r="A1" t="inlineStr"><is><t>Sample hidden column</t></is></c><c r="B1" t="inlineStr"><is><t>Sample visible</t></is></c></row>
    <row r="2" hidden="1"><c r="B2" t="inlineStr"><is><t>Sample hidden row</t></is></c></row>`,
    ''
  )
  const worksheet = 'xl/worksheets/sheet1.xml'
  parts[worksheet] = strToU8(strFromU8(parts[worksheet]).replace('<col min', '<col hidden="1" min'))
  const workbook = 'xl/workbook.xml'
  parts[workbook] = strToU8(
    strFromU8(parts[workbook]).replace('<sheet name="Other"', '<sheet state="hidden" name="Other"')
  )
  const root = document.createElement('div')
  await printWorkbook(root, await openXlsx(zipSync(parts), true), new AbortController().signal)
  expect(root.textContent).toContain('Sample visible')
  expect(root.textContent).not.toContain('Sample hidden')
  expect(root.querySelectorAll('caption')).toHaveLength(1)
})

it('counts skipped table sections and untouched worksheets separately', async () => {
  const rows = Array.from({ length: 81 }, (_, index) => {
    const row = index + 1
    return `<row r="${row}"><c r="A${row}"><v>${row}</v></c></row>`
  }).join('')
  const root = document.createElement('div')
  const book = await openXlsx(zipSync(sampleParts(rows, '')), true)
  const budget = { remaining: 1 }
  await printWorkbook(root, book, new AbortController().signal, budget)
  expect(root.querySelectorAll('tbody tr')).toHaveLength(40)
  expect(root.textContent).toContain('Table sections omitted: 2')
  expect(root.textContent).toContain('Worksheets omitted: 1')
})
