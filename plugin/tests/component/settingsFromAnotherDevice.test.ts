/**
 * A settings screen left open while another device's settings arrive: an edit made on it
 * afterwards changes its own field and leaves everything that arrived as it is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import TasksSettings from '@/components/settings/TasksSettings.vue'
import FinanceSettings from '@/components/settings/FinanceSettings.vue'
import TimeTrackingSettings from '@/components/settings/TimeTrackingSettings.vue'
import JournalsSettings from '@/components/settings/JournalsSettings.vue'
import LinksSettings from '@/components/settings/LinksSettings.vue'
import LogsSettings from '@/components/settings/LogsSettings.vue'
import LinterSettings from '@/components/settings/LinterSettings.vue'
import OtherSettings from '@/components/settings/OtherSettings.vue'
import SelectPropertiesSettings from '@/components/settings/SelectPropertiesSettings.vue'
import SelectPropertyModal from '@/components/properties/SelectPropertyModal.vue'
import McpSettings from '@/components/settings/ai/McpSettings.vue'
import McpServerModal from '@/components/settings/ai/McpServerModal.vue'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import Input from '@/components/obsidian/Input.vue'
import Search from '@/components/obsidian/Search.vue'
import Setting from '@/components/obsidian/Setting.vue'
import Button from '@/components/obsidian/Button.vue'
import Checkbox from '@/components/obsidian/Checkbox.vue'
import { AbeleConfig, type AbeleSettings, type LinkDefinition } from '@/services/AbeleConfig'
import { createMcpServer } from '@/ai/mcp/types'
import { destinationAccepted } from '@/secrets/destinations'
import { FIREFLY_TOKEN_KEY_ID } from '@/secrets/legacy'
import { linterSettingsFrom } from '@/linter/settings'
import type { JournalDTO } from '@/entities/Journal'
import { FakeSettings } from '../helpers/fakeSettings'
import { useFakeClock } from '../helpers/fakeClock'
import { useVault } from '../helpers/testEnv'

const advance = useFakeClock()
const modal = { template: '<div class="modal-stub"><slot /><slot name="footer" /></div>' }

let config: AbeleConfig
let disk: FakeSettings
let view: VueWrapper | null = null

beforeEach(async () => {
  const app = useVault([]) as unknown as { vault: { getName: () => string } }
  app.vault.getName = () => 'Sample'
  disk = new FakeSettings()
  config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
})

afterEach(() => {
  view?.unmount()
  view = null
  config.destroy()
  config.applySettings(undefined)
  vi.restoreAllMocks()
})

const open = (
  screen: Component,
  props: Record<string, unknown> = {},
  stubs: Record<string, unknown> = {}
): VueWrapper =>
  (view = mount(screen, {
    props,
    global: {
      stubs: { ObsidianModal: modal, MapStylePreview: true, MapBackgroundSettings: true, ...stubs },
    },
  }))

/** Another device's settings: this one's, with `change` made to them. */
const arrives = async (change: (settings: AbeleSettings) => void) => {
  const incoming = JSON.parse(JSON.stringify(config.exportSettings())) as AbeleSettings
  change(incoming)
  disk.stored = incoming
  await config.reloadSettings()
  await flushPromises()
}

/** The control of the row whose name starts so. */
const control = (screen: VueWrapper, name: string): VueWrapper => {
  const row = screen
    .findAllComponents(Setting)
    .find((s) => String(s.props('name') ?? '').startsWith(name))
  if (!row) throw new Error(`no row ${name}`)
  const found = [Input, Search].map((c) => row.findComponent(c)).find((c) => c.exists())
  return found as unknown as VueWrapper
}
const type = async (screen: VueWrapper, name: string, value: string) => {
  control(screen, name).vm.$emit('update:model-value', value)
  await flushPromises()
}
const typed = async (screen: VueWrapper, name: string, value: string) => {
  await type(screen, name, value)
  await advance(600)
}

describe('an edit made after another device’s settings arrived', () => {
  it('leaves the other task settings as they arrived', async () => {
    const screen = open(TasksSettings)
    await arrives((s) => (s.tasksDateChoices = ['Someday']))
    await typed(screen, 'Tasks folder', 'Sample/Tasks/')
    expect(config.tasksFolder).toBe('Sample/Tasks')
    expect(config.tasksDateChoices).toEqual(['Someday'])
    expect(disk.saved.at(-1)).toMatchObject({
      tasksFolder: 'Sample/Tasks',
      tasksDateChoices: ['Someday'],
    })
    expect(control(screen, 'Tasks date choices').props('modelValue')).toBe('Someday')
  })

  it('leaves the other finance settings as they arrived', async () => {
    const screen = open(FinanceSettings)
    await arrives((s) => (s.pinnedCurrencies = 'EUR, JPY'))
    await typed(screen, 'Accounts folder', 'Sample/Accounts')
    expect(config.accountsFolder).toBe('Sample/Accounts')
    expect(config.pinnedCurrencies).toBe('EUR, JPY')
  })

  it('leaves the other time tracking settings as they arrived', async () => {
    const screen = open(TimeTrackingSettings)
    await arrives((s) => (s.timeTrackableNoteTypes = ['task', 'book']))
    await typed(screen, 'Time entry path template', 'Sample/{{start}}')
    expect(config.timeEntryPathTemplate).toBe('Sample/{{start}}')
    expect(config.timeTrackableNoteTypes).toEqual(['task', 'book'])
  })

  const journal = (id: string): JournalDTO => ({
    id,
    name: id,
    type: id,
    isDefault: false,
    recurrence: 'monthly',
    dayOfPeriod: 'first',
  })

  it('keeps a journal added on the other device', async () => {
    await arrives((s) => (s.journals = [journal('one')] as AbeleSettings['journals']))
    const screen = open(JournalsSettings)
    await arrives(
      (s) => (s.journals = [journal('one'), journal('two')] as AbeleSettings['journals'])
    )
    await typed(screen, 'Journal name', 'Renamed')
    expect(config.journals.map((j) => j.name)).toEqual(['Renamed', 'two'])
  })

  const link = (id: string): LinkDefinition => ({
    id,
    name: id,
    type: 'script',
    scriptName: '',
    commandId: '',
    waitForSync: true,
  })

  it('keeps a link added on the other device, and edits the one whose window is open', async () => {
    await arrives((s) => (s.links = [link('one')]))
    const screen = open(LinksSettings)
    await screen.get('button[aria-label="Change this link"]').trigger('click')
    await arrives((s) => (s.links = [link('two'), link('one')]))
    await typed(screen, 'Name', 'renamed')
    expect(config.links.map((l) => l.name)).toEqual(['two', 'renamed'])
  })

  it('keeps the note types added to the log types', async () => {
    const screen = open(LogsSettings)
    await arrives((s) => (s.logsNotesTypes = ['log', 'diary']))
    expect(view!.findComponent(Input).props('modelValue')).toBe('log,diary')
    screen.findComponent(Input).vm.$emit('update:model-value', 'log,diary,visit')
    await advance(600)
    expect(config.logsNotesTypes).toEqual(['log', 'diary', 'visit'])
  })

  it('shows the folders the linter leaves alone as they arrived', async () => {
    const screen = open(LinterSettings)
    await arrives(
      (s) => (s.linter = { ...linterSettingsFrom(s.linter), exclude: ['Archive', 'Templates'] })
    )
    const shown = screen.findAllComponents(Input).map((i) => i.props('modelValue'))
    expect(shown).toContain('Archive, Templates')
  })

  it('keeps a property name added to one of the lists', async () => {
    const screen = open(OtherSettings)
    await arrives((s) => (s.counterProperties = ['reps', 'glasses']))
    expect(control(screen, 'Counter properties').props('modelValue')).toBe('reps, glasses')
    await arrives((s) => (s.dateProperties = ['date', 'due']))
    expect(control(screen, 'Date properties').props('modelValue')).toBe('date, due')
  })

  const select = (key: string) => ({ key, multiple: false, options: [{ value: 'Ready' }] })

  it('keeps a select property added on the other device, and saves the one being edited', async () => {
    await arrives((s) => (s.selectProperties = [select('stage')]))
    const screen = open(OtherSettings)
    const list = screen.findComponent(SelectPropertiesSettings)
    await list.find('.abele-select-settings__property button').trigger('click')
    await arrives((s) => (s.selectProperties = [select('mood'), select('stage')]))
    list.findComponent(SelectPropertyModal).vm.$emit('save', { ...select('stage'), multiple: true })
    await advance(600)
    expect(config.selectProperties?.map((p) => [p.key, p.multiple])).toEqual([
      ['mood', false],
      ['stage', true],
    ])
  })

  describe('with a select property open in its window', () => {
    const openStage = async () => {
      await arrives(
        (s) =>
          (s.selectProperties = [
            { key: 'stage', multiple: false, options: [{ value: 'Ready' }, { value: 'Waiting' }] },
          ])
      )
      const screen = open(OtherSettings, {}, { Modal: modal })
      await screen.find('.abele-select-settings__property button').trigger('click')
      return screen.findComponent(SelectPropertyModal)
    }
    const openOption = (window: VueWrapper, at: number) =>
      window.findAll('.abele-select-property__main')[at].trigger('click')
    const done = async (window: VueWrapper) => {
      await window
        .findAllComponents(Button)
        .find((b) => b.props('accent'))!
        .trigger('click')
      await advance(600)
    }

    it('saves on Done only what was changed in the window', async () => {
      const window = await openStage()
      await openOption(window, 0)
      await type(window, 'Description', 'Can begin')
      await arrives(
        (s) =>
          (s.selectProperties = [
            {
              key: 'stage',
              multiple: true,
              options: [{ value: 'Ready', color: 'green' }, { value: 'Waiting' }, { value: 'New' }],
            },
          ])
      )
      await done(window)
      expect(config.selectProperties).toEqual([
        {
          key: 'stage',
          multiple: true,
          options: [
            { value: 'Ready', color: 'green', description: 'Can begin' },
            { value: 'Waiting' },
            { value: 'New' },
          ],
        },
      ])
    })

    it('does not bring back a property removed there, unless it was changed here', async () => {
      const untouched = await openStage()
      await arrives((s) => (s.selectProperties = []))
      await done(untouched)
      expect(config.selectProperties).toEqual([])
      view!.unmount()

      const changed = await openStage()
      changed.findComponent(Checkbox).vm.$emit('toggle')
      await arrives((s) => (s.selectProperties = []))
      await done(changed)
      expect(config.selectProperties).toEqual([
        { key: 'stage', multiple: true, options: [{ value: 'Ready' }, { value: 'Waiting' }] },
      ])
    })
  })

  it('keeps an MCP server added on the other device', async () => {
    const screen = open(McpSettings)
    await arrives(
      (s) => (s.ai!.mcpServers = [createMcpServer({ id: 'phone', name: 'Sample one' })])
    )
    await screen
      .findAllComponents(Button)
      .find((b) => /add/i.test(String(b.props('text'))))!
      .trigger('click')
    screen
      .findComponent(McpServerModal)
      .vm.$emit('save', createMcpServer({ id: 'desk', name: 'Sample two' }))
    await advance(600)
    expect(config.ai.mcpServers.map((s) => s.id)).toEqual(['phone', 'desk'])
  })

  it('keeps the skills folder that arrived when another AI setting is changed', async () => {
    config.ai.enabled = true
    await config.saveSettings()
    const screen = open(GeneralSettings, { page: 'models' })
    await arrives((s) => (s.ai!.skillsFolder = 'Sample/Skills'))
    await screen.get('input[data-testid="settings-request-timeout"]').setValue('500')
    await advance(600)
    expect(config.ai.requestTimeoutSeconds).toBe(500)
    expect(config.ai.skillsFolder).toBe('Sample/Skills')
  })

  describe('with a saved key open', () => {
    const openKey = async () => {
      config.ai.enabled = true
      config.ai.secrets = [{ id: 'one', name: 'Sample key', keyId: 'abele-secret-one' }]
      await config.saveSettings()
      const screen = open(GeneralSettings)
      const card = screen.findAll('.abele-card').find((c) => c.text().includes('Sample key'))!
      await card.trigger('click')
      return {
        name: (value: string) => card.find('.abele-ai-secret__editor input').setValue(value),
        cancel: () =>
          card.find('.abele-ai-secret__row').findAll('.abele-obsidian-icon')[1].trigger('click'),
      }
    }

    it('cancels to the name it was given on the other device', async () => {
      const key = await openKey()
      await key.name('Draft key')
      await advance(600)
      await arrives((s) => (s.ai!.secrets![0].name = 'Renamed key'))
      await key.cancel()
      await advance(600)
      expect(config.ai.secrets.map((s) => s.name)).toEqual(['Renamed key'])
    })

    it('cancels to the first name after its own edits were saved', async () => {
      const key = await openKey()
      await key.name('Draft')
      await advance(600)
      await key.name('Draft key')
      await advance(600)
      await arrives((s) => (s.ai!.skillsFolder = 'Sample/Skills'))
      await key.cancel()
      await advance(600)
      expect(config.ai.secrets.map((s) => s.name)).toEqual(['Sample key'])
    })
  })
})

describe('a settings field being typed into', () => {
  it('keeps what is typed when its own save completes', async () => {
    const screen = open(TasksSettings)
    await typed(screen, 'Tasks folder', 'Sample/')
    await typed(screen, 'Tasks date choices', 'Today, ')
    expect(control(screen, 'Tasks folder').props('modelValue')).toBe('Sample/')
    expect(control(screen, 'Tasks date choices').props('modelValue')).toBe('Today, ')
    expect(config.tasksDateChoices).toEqual(['Today'])
  })

  it('allows the Firefly token to go to the finished address, not to one on the way to it', async () => {
    const screen = open(FinanceSettings)
    await type(screen, 'Firefly III URL', 'https://ledger.ex')
    await typed(screen, 'Firefly III URL', 'https://ledger.example')
    const allowed = (origin: string) =>
      destinationAccepted({ keyId: FIREFLY_TOKEN_KEY_ID, name: 'Firefly III', origin })
    expect(config.fireflyBaseUrl).toBe('https://ledger.example')
    expect(allowed('https://ledger.example')).toBe(true)
    expect(allowed('https://ledger.ex')).toBe(false)
  })

  it('writes what is still waiting when the screen closes', async () => {
    const screen = open(TasksSettings)
    await type(screen, 'Tasks folder', 'Sample')
    screen.unmount()
    view = null
    await advance()
    expect(disk.saved.at(-1)).toMatchObject({ tasksFolder: 'Sample' })
  })

  it('switches the week start with one press', async () => {
    const screen = open(TasksSettings)
    const before = config.weekStartsOnMonday
    screen.findComponent(Checkbox).vm.$emit('toggle')
    await advance(600)
    expect(config.weekStartsOnMonday).toBe(!before)
  })
})
