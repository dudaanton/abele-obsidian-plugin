import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/** Existing recurring-task notes use the journal pager without creating missing occurrences. */
import { describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')
const available = isObsidianRunning() && hasTestApi()
const SHOTS = shotDir('recurrence-pager')

interface PagerReport {
  rule: string
  middle: [boolean, boolean]
  first: [boolean, boolean]
  navigation: string[]
  lone: [boolean, boolean]
  created: string[]
  filesUnchanged: boolean
}

const probe = (mode: 'desktop' | 'phone') => `(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (fn, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = await fn()
      if (value) return value
      await wait(100)
    }
    throw Error('Timed out: ' + label)
  }
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const folder = 'Sample recurrence pager'
  if (app.vault.getAbstractFileByPath(folder)) throw Error('Pager fixture folder already exists')
  const config = window.__abeleTest.AbeleConfig.getInstance()
  const oldFolder = config.tasksFolder
  const activeLeaf = app.workspace.activeLeaf
  const left = app.workspace.leftSplit.collapsed
  const right = app.workspace.rightSplit.collapsed
  const leaf = (${createFixtureTab})(app.workspace)
  const host = window.__e2eHost
  const win = host ? null : require('@electron/remote').getCurrentWindow()
  let createRef
  const records = []
  const created = []
  const fileNames = () => app.vault.getMarkdownFiles().filter(f => f.path.startsWith(folder + '/')).map(f => f.path).sort()
  const note = (name, due, recurrence, completed) =>
    '---\\ntype: task\\ncreated: "2028-01-01"\\ndue: "' + due + '"\\n' +
    'recurrence: ' + recurrence + '\\n' +
    (completed ? 'completed: "' + completed + '"\\n' : '') +
    '---\\n' + name + '\\n'
  const create = async (name, fileName, due, recurrence, completed) =>
    app.vault.create(folder + '/' + fileName + '.md', note(name, due, recurrence, completed))
  const open = async file => {
    await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'source', source: false }, active: true })
    await until(() => leaf.view.file?.path === file.path &&
      leaf.view.containerEl.querySelector('.abele-task-header-view'), 'task header ' + file.path)
  }
  const arrows = () => {
    const pager = leaf.view.containerEl.querySelector('.abele-header-view--spread')
    const buttons = pager ? [...pager.querySelectorAll('button')] : []
    return {
      previous: buttons.find(button => button.querySelector('svg.lucide-chevron-left')) || null,
      next: buttons.find(button => button.querySelector('svg.lucide-chevron-right')) || null,
    }
  }
  const expectArrows = async (previous, next, label) => {
    await until(() => {
      const found = arrows()
      return !!found.previous === previous && !!found.next === next
    }, label + ' pager sides')
    await frame()
    const found = arrows()
    if (!!found.previous !== previous || !!found.next !== next) throw Error(label + ' pager changed')
    return [!!found.previous, !!found.next]
  }
  const shoot = async label => {
    await frame()
    const path = ${JSON.stringify(SHOTS)} + '/' + ${JSON.stringify(mode)} + '-' + label + '.png'
    if (host) await host.shot(path)
    else require('fs').writeFileSync(path, (await win.webContents.capturePage()).toPNG())
  }
  const press = async (side, expectedPath) => {
    const button = arrows()[side]
    if (!button) throw Error('Missing ' + side + ' arrow')
    button.click()
    await until(() => leaf.view.file?.path === expectedPath, 'navigation to ' + expectedPath)
    return leaf.view.file.path
  }
  try {
    app.workspace.leftSplit.collapse()
    app.workspace.rightSplit.collapse()
    await app.vault.createFolder(folder)
    config.tasksFolder = folder
    const series = [
      { rule: 'daily', recurrence: 'every day', due: ['2028-01-01', '2028-01-02', '2028-01-03'], completed: [null, null] },
      { rule: 'weekly', recurrence: 'every week on Mon, Wed', due: ['2028-01-03', '2028-01-05', '2028-01-10'], completed: [null, null] },
      { rule: 'completion', recurrence: 'every 3 days from completion', due: ['2028-01-01', '2028-01-13', '2028-01-23'], completed: ['2028-01-10', '2028-01-20'] },
    ]
    const fixtures = []
    for (const entry of series) {
      const title = 'Sample ' + entry.rule
      const first = await create(title, title, entry.due[0], entry.recurrence, entry.completed[0])
      const middle = await create(title, title + ' ' + entry.due[1], entry.due[1], entry.recurrence, entry.completed[1])
      const last = await create(title, title + ' ' + entry.due[2], entry.due[2], entry.recurrence, null)
      fixtures.push({ rule: entry.rule, first, middle, last })
    }
    const lone = await create('Sample lone', 'Sample lone', '2028-01-01', 'every day', null)
    for (const file of app.vault.getMarkdownFiles().filter(f => f.path.startsWith(folder + '/')))
      await until(() => app.metadataCache.getFileCache(file)?.frontmatter?.type === 'task', 'indexed ' + file.path)
    const before = fileNames()
    createRef = app.vault.on('create', file => {
      if (file.path.startsWith(folder + '/')) created.push(file.path)
    })
    for (const fixture of fixtures) {
      await open(fixture.middle)
      const middle = await expectArrows(true, true, fixture.rule + ' middle')
      await shoot(fixture.rule + '-middle')
      const navigation = []
      navigation.push(await press('previous', fixture.first.path))
      const first = await expectArrows(false, true, fixture.rule + ' first')
      await shoot(fixture.rule + '-first')
      navigation.push(await press('next', fixture.middle.path))
      await expectArrows(true, true, fixture.rule + ' middle after previous')
      navigation.push(await press('next', fixture.last.path))
      await expectArrows(true, false, fixture.rule + ' last')
      navigation.push(await press('previous', fixture.middle.path))
      await expectArrows(true, true, fixture.rule + ' middle after next')
      records.push({ rule: fixture.rule, middle, first, navigation })
    }
    await open(lone)
    await wait(300)
    const loneSides = await expectArrows(false, false, 'lone')
    await shoot('lone')
    return JSON.stringify(records.map(record => ({
      ...record, lone: loneSides, created, filesUnchanged: JSON.stringify(fileNames()) === JSON.stringify(before),
    })))
  } finally {
    if (createRef) app.vault.offref(createRef)
    config.tasksFolder = oldFolder
    try {
      leaf.detach()
      if (activeLeaf) app.workspace.setActiveLeaf(activeLeaf, { focus: false })
      if (!left) app.workspace.leftSplit.expand()
      if (!right) app.workspace.rightSplit.expand()
    } finally {
      const fixture = app.vault.getAbstractFileByPath(folder)
      if (fixture) await app.vault.delete(fixture, true)
    }
  }
})()`

describe.skipIf(!available)('recurring task pager in the running app', () => {
  const check = async (mode: 'desktop' | 'phone') => {
    const rows = JSON.parse(await evalLong(probe(mode), 180_000)) as PagerReport[]
    expect(rows.map((row) => row.rule)).toEqual(['daily', 'weekly', 'completion'])
    for (const row of rows) {
      expect(row.middle).toEqual([true, true])
      expect(row.first).toEqual([false, true])
      expect(row.lone).toEqual([false, false])
      expect(row.navigation).toHaveLength(4)
      expect(row.created).toEqual([])
      expect(row.filesUnchanged).toBe(true)
    }
  }

  it('navigates existing occurrences and saves desktop states', async () => {
    await check('desktop')
  }, 240_000)

  it('navigates existing occurrences and saves phone emulation states', async () => {
    const size = JSON.parse(
      evalRaw("JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())")
    ) as [number, number]
    await enterPhone(390, 844)
    try {
      await check('phone')
    } finally {
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]})`
      )
      await reloadApp('app.emulateMobile(false)')
    }
  }, 240_000)
})
