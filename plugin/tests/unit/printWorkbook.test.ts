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
