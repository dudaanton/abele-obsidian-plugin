/**
 * Every setting survives being saved and loaded.
 *
 * A setting is named by hand in the shape, on the way in and on the way out; one missing from
 * either of the last two works until Obsidian restarts and is then gone. So each key of the
 * defaults is given a value of its own here and must come back from the file with it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AbeleConfig, DEFAULT_SETTINGS, type AbeleSettings } from '@/services/AbeleConfig'
import { selectPropertiesFrom } from '@/properties/select'

const select = {
  key: 'Sample stage',
  multiple: true,
  options: [
    { value: 'Draft', icon: 'pencil', color: 'blue', description: 'Not ready yet' },
    { value: 'Done' },
  ],
}

/** A value other than the default for every setting. */
const CHANGED: Record<string, unknown> = {
  refreshDelay: 450,
  tasksFolder: 'Sample tasks',
  logsNotesTypes: ['sample-log'],
  tasksTimeChoices: ['10:10'],
  tasksDateChoices: ['Today'],
  tasksRecurrenceChoices: ['Daily'],
  weekStartsOnMonday: false,
  birthDate: '2001-02-03',
  lifeExpectancy: 77,
  taskLabelProperty: 'sample-label',
  taskPriorityProperty: 'sample-priority',
  taskLabelColors: [{ value: 'sample', color: 'blue' }],
  journals: [{ id: 'sample-journal', name: 'Sample journal', type: 'daily' }],
  busyDayThreshold: 9,
  excludedPathsForDefaultTemplate: ['Sample/'],
  ai: { ...DEFAULT_SETTINGS.ai, scriptsFolder: 'Sample scripts' },
  sync: { keySignature: { property: 'sample', value: 'yes' } },
  transactionPathTemplate: 'Sample/{{title}}',
  transactionTemplatePath: 'Sample template.md',
  accountsFolder: 'Sample accounts',
  financeCategoriesFolder: 'Sample categories',
  defaultCurrency: 'JPY',
  pinnedCurrencies: 'JPY',
  fetchExchangeRates: false,
  displayCurrency: 'JPY',
  fireflyBaseUrl: 'https://firefly.example.test',
  fireflyToken: 'sample-token',
  accountsList: { ...DEFAULT_SETTINGS.accountsList, types: ['sample'] },
  timeEntryPathTemplate: 'Sample time/{{start}}',
  timeTrackableNoteTypes: ['sample'],
  timeTrackAllNotes: true,
  links: [{ id: 'sample-link', name: 'Sample link' }],
  headerButtons: [{ id: 'sample-button', name: 'Sample button' }],
  automations: [{ id: 'sample-rule', name: 'Sample rule', scriptName: 'Sample' }],
  mapCoordinatesProperty: 'sample-place',
  mapStyle: 'custom',
  mapStyleUrl: 'https://maps.example.test/style.json',
  mapBackgrounds: [
    { id: 'sample', name: 'Sample', light: ['https://maps.example.test/a.json'], dark: [] },
  ],
  snippetsFolder: 'Sample snippets',
  traceNotesFolder: 'Sample traces',
  zen: { width: 900, windows: {} },
  fullWidthSidebars: true,
  halfWidthSidebarsOnTablet: true,
  mermaidViewer: false,
  pdfIncludeHeaderFooter: true,
  canvasViewer: false,
  editorSyntaxHighlight: false,
  propertyWidgets: false,
  rememberNotePlaces: false,
  attachmentRules: [
    {
      notesFolder: 'Sample',
      location: 'folder',
      attachmentsFolder: 'Sample files',
      subfolder: '',
    },
  ],
  compressPastedImages: true,
  pastedImageLargestSide: 1280,
  counterProperties: ['sample-count'],
  dateProperties: ['sample-date'],
  priorityProperties: ['sample-priority'],
  labelProperties: ['sample-label'],
  groupProperties: ['sample-group'],
  selectProperties: [select],
  keyboardDiagnostics: true,
  github: { ...DEFAULT_SETTINGS.github, defaultRepo: 'sample/repo' },
  reader: { ...DEFAULT_SETTINGS.reader, fontsFolder: 'Sample fonts' },
  calendars: { refreshMinutes: 45, feeds: [] },
  calendarCompletion: { '["sample","event",null]': { feedId: 'sample', seenAt: 1 } },
  quickButton: { ...DEFAULT_SETTINGS.quickButton, enabled: true },
  linter: { ...DEFAULT_SETTINGS.linter, exclude: ['Sample'] },
}

const file = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>

/** What a settings file holds after a config loaded from `settings` is saved. */
function saved(settings: unknown): Record<string, unknown> {
  const config = AbeleConfig.getInstance()
  config.applySettings(settings as AbeleSettings)
  return file(config.exportSettings())
}

afterEach(() => {
  AbeleConfig.getInstance().applySettings(undefined)
  vi.restoreAllMocks()
})

describe('settings saved and loaded', () => {
  it('are all given a changed value here', () => {
    expect(Object.keys(CHANGED).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
  })

  it.each(Object.keys(DEFAULT_SETTINGS))('keep %s', (key) => {
    const defaults = saved(undefined)
    const first = saved(file({ ...DEFAULT_SETTINGS, [key]: CHANGED[key] }))

    expect(first[key]).toBeDefined()
    expect(first[key]).not.toEqual(defaults[key])
    expect(saved(first)[key]).toEqual(first[key])
  })
})

describe('select properties read from a settings file', () => {
  it('come back whole, options included', () => {
    saved({ ...DEFAULT_SETTINGS, selectProperties: [select] })
    expect(AbeleConfig.getInstance().selectProperties).toEqual([select])
  })

  it('drop what is not a property and a colour the kit does not have', () => {
    expect(
      selectPropertiesFrom([
        null,
        'sample',
        { multiple: true },
        { key: '', options: 'none' },
        { key: 'Sample', options: [null, { icon: 'x' }, { value: 'One', color: 'sample' }] },
      ])
    ).toEqual([
      { key: '', multiple: false, options: [] },
      { key: 'Sample', multiple: false, options: [{ value: 'One' }] },
    ])
    expect(selectPropertiesFrom({})).toEqual([])
  })
})
