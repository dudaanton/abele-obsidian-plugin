import { t } from '@/i18n'
import { columnName } from '@/spreadsheet/address'
import type { Workbook, WorkbookCell, WorkbookSheet } from '@/spreadsheet/package'
import { formatValue } from '@/spreadsheet/styles'

// Keep wide worksheets readable at page width. Each band repeats the original row numbers.
const COLUMNS_PER_TABLE = 7

export async function printWorkbook(
  output: HTMLElement,
  book: Workbook,
  signal: AbortSignal,
  budget = { remaining: Infinity }
): Promise<void> {
  let omittedSheets = 0
  let omittedSections = 0
  for (const info of book.sheets.filter((sheet) => !sheet.hidden)) {
    signal.throwIfAborted()
    if (budget.remaining <= 0) {
      omittedSheets++
      continue
    }
    const sheet = await book.sheet(info.name).catch((): WorkbookSheet | undefined => undefined)
    if (!sheet) {
      output.createEl('p', { text: t('pdf.previewIncomplete', { part: info.name }) })
      continue
    }
    signal.throwIfAborted()
    const hiddenRows = new Set(
      sheet.tree.children
        .find((node) => node.local === 'sheetData')
        ?.children.filter(
          (node) => node.local === 'row' && ['1', 'true'].includes(node.attrs.hidden)
        )
        .map((node) => Number(node.attrs.r))
    )
    const cells = Array.from(sheet.cells.values()).filter(
      (cell) =>
        sheet.columnWidths.get(cell.column) !== 0 &&
        !hiddenRows.has(cell.row) &&
        (cell.value !== null || cell.formula !== undefined)
    )
    const columns = [...new Set(cells.map((cell) => cell.column))].sort((a, b) => a - b)
    const indexes = new Map(columns.map((column, i) => [column, i]))
    const bands: WorkbookCell[][] = Array.from(
      { length: Math.ceil(columns.length / COLUMNS_PER_TABLE) },
      (): WorkbookCell[] => []
    )
    for (const cell of cells)
      bands[Math.floor(indexes.get(cell.column) / COLUMNS_PER_TABLE)].push(cell)

    for (const [index, band] of bands.entries()) {
      const start = index * COLUMNS_PER_TABLE
      const visibleColumns = columns.slice(start, start + COLUMNS_PER_TABLE)
      const rows = new Map<number, Map<number, WorkbookCell>>()
      for (const cell of band) {
        let row = rows.get(cell.row)
        if (!row) rows.set(cell.row, (row = new Map()))
        row.set(cell.column, cell)
      }
      const sorted = [...rows.entries()].sort(([a], [b]) => a - b)
      const rowsPerPreview = 40
      for (let offset = 0; offset < sorted.length; offset += rowsPerPreview) {
        if (budget.remaining <= 0) {
          omittedSections += Math.ceil((sorted.length - offset) / rowsPerPreview)
          break
        }
        budget.remaining--
        await new Promise<void>((resolve) => output.doc.win.setTimeout(resolve, 0))
        signal.throwIfAborted()
        const table = output.createEl('table')
        table.createEl('caption', { text: sheet.name })
        const header = table.createTHead().insertRow()
        header.createEl('th')
        for (const column of visibleColumns)
          header.createEl('th', { text: columnName(column), attr: { scope: 'col' } })
        const body = table.createTBody()
        for (const [number, entries] of sorted.slice(offset, offset + rowsPerPreview)) {
          const row = body.insertRow()
          row.createEl('th', { text: String(number), attr: { scope: 'row' } })
          for (const column of visibleColumns) {
            const entry = entries.get(column)
            const cell = row.insertCell()
            if (!entry) continue
            cell.dataset.cell = entry.address
            cell.textContent =
              entry.value === null && entry.formula !== undefined
                ? '=' + entry.formula
                : formatValue(entry.value, entry.style.numberFormat, book.date1904)
            cell.classList.toggle('abele-print-cell-bold', entry.style.bold)
            cell.classList.toggle('abele-print-cell-italic', entry.style.italic)
          }
        }
      }
    }
  }
  if (omittedSections)
    output.createEl('p', { text: t('pdf.workbookSectionsOmitted', { count: omittedSections }) })
  if (omittedSheets)
    output.createEl('p', { text: t('pdf.worksheetsOmitted', { count: omittedSheets }) })
}
