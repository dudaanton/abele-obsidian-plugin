import { serializeRendererError } from '../e2e/helpers/rendererError'
import {
  distinctEmbeddedPages,
  pdfImageBounds,
  samplePrintedPictures,
} from '../e2e/helpers/pdfImageBounds'
import { modalMotion } from '../e2e/helpers/modalMotion'
import { menuTitles, waitForBrowser } from '../e2e/helpers/browserReadiness'
import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { readFileSync } from 'node:fs'
import { dateRelativeScript } from '../e2e/helpers/dateRelativeClock'
import { phoneTapTarget } from '../e2e/helpers/phoneTapTarget'
import { visibleChatAnchor } from '../e2e/helpers/visibleChatAnchor'
import { boundedCapture } from '../e2e/helpers/boundedCapture'
import { waitForLiveWindow } from '../e2e/helpers/obsidianCli'
import { Linter } from 'eslint'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { probePrelude } from '../e2e/helpers/layoutProbe'
import { horizontalOverflow } from '../e2e/helpers/horizontalOverflow'
import {
  BINDING_CARD,
  BINDING_CHAT,
  BINDING_CLEANUP,
  BINDING_PRELUDE,
  BINDING_RESET,
  BINDING_SETUP,
} from '../e2e/helpers/chatBindings'
import { SCRIPT_FIXTURE } from '../e2e/helpers/scriptFixture'
import { openChatSetup } from '../helpers/chatProbeInteractions'
import { settledGeometry } from '../helpers/settledGeometry'
import { TIMELINE_FIXTURE_PROBE } from '../e2e/helpers/timelineFixture'
import { TIMELINE_READY_PROBE } from '../e2e/helpers/timelineReady'
import { TIMELINE_POSITION_PROBE } from '../e2e/helpers/timelinePosition'
import { PIXEL_PROBE } from '../e2e/helpers/stablePixels'
import { openBasePicker, basePickerGeometry } from '../e2e/helpers/githubBasePicker'
import { selectionDismissPoint } from '../e2e/helpers/selectionDismissPoint'
import { closeFixtureLeaves } from '../e2e/helpers/fixtureBoundary'
import {
  createFixtureTab,
  hasFixtureLeaf,
  remountFixtureView,
  removeStaleLogTimerFixture,
} from '../e2e/helpers/phoneFixtureWorkspace'
import { WAIT_PRELUDE } from '../e2e/helpers/wait'
import { PRELUDE as GITHUB_PRELUDE } from '../e2e/helpers/githubLive'
import { prepareMeasuredLayout } from '../e2e/helpers/freshLayout'
import { measureAnimationWork } from '../helpers/calendarAnimationWork'
import { CALENDAR_TASK_INPUT } from '../helpers/calendarTaskProbe'
import { restoreGithubPhoneWorkspace } from '../e2e/helpers/githubPhoneCleanup'
import { waitForRelationCleanup } from '../e2e/helpers/relationCleanup'
import { rootChatOwnerVisible } from '../e2e/contracts/rootChatOwner'
import { OWNED_MEDIA_FIXTURE } from '../e2e/helpers/ownedMediaFixture'
import {
  isOwnedRecurrenceFixture,
  recurrenceFixtureMarker,
} from '../e2e/helpers/ownedPhoneFixtures'

const files = [
  'voiceSpeechServer',
  'voiceLocalReal',
  'codeFallback',
  'relationUpdates',
  'githubPhone',
  'githubStickyHeader',
  'githubNotifications',
  'githubPinnedBase',
  'bookPhone',
  'bookCommentMarkerPlacement',
  'bookSelectionPlace',
  'calendarCompletion',
  'calendarLife',
  'calendarWide',
  'calendarsPhone',
  'logTimerJournal',
  'taskLinkClick',
  'footerTaskClick',
  'taskDatePhone',
  'taskRecurrence',
  'recurrencePager',
  'taskTimelineScroll',
  'timelineSidebarPhone',
  'footerTasksMonth',
  'emptyPeriods',
  'timelineDrag',
  'approvalStop',
  'stlViewer',
  'autoRetrySettings',
  'chatOpenPhone',
  'chatSidebarPhone',
  'chatSelectionBindings',
  'chatScrollDown',
  'helpers/listenerFixture',
  'pdfExport',
  'physicsPlots',
  'mermaidViewer',
  'galleryPdfPhone',
  'canvasEmbedPhone',
  'scene3dPhone',
  'canvasRecovery',
  'scriptReviewSwitch',
  'imageImportCompression',
  'helpers/shrinkPicturesScenario',
  'mediaBulkSafety',
  'lineLinkWithText',
]

const cases = files.flatMap((file) =>
  [
    'voiceSpeechServer',
    'voiceLocalReal',
    'bookCommentMarkerPlacement',
    'stlViewer',
    'pdfExport',
    'physicsPlots',
    'mermaidViewer',
    'galleryPdfPhone',
    'chatScrollDown',
    'helpers/listenerFixture',
    'lineLinkWithText',
  ].includes(file)
    ? [
        { file, phone: false },
        { file, phone: true },
      ]
    : [{ file, phone: file === 'scene3dPhone' }]
)

/** Files whose scripts are also held to naming nothing the page does not have. */
const selfContained = new Set([
  'voiceSpeechServer',
  'voiceLocalReal',
  'scriptReviewSwitch',
  'physicsPlots',
  'mermaidViewer',
  'scene3dPhone',
  'helpers/shrinkPicturesScenario',
  'lineLinkWithText',
])
const pageGlobals =
  'app window document require console setTimeout clearTimeout Event KeyboardEvent indexedDB nativeInputCommand crypto TextEncoder TextDecoder Uint8Array DataView Image Blob URL navigator PointerEvent MouseEvent Math Error Set btoa String getComputedStyle AudioContext innerWidth innerHeight requestAnimationFrame performance fetch AbortController ArrayBuffer Float32Array evalSignal'

const browserLinter = new Linter()
const browserGlobals = Object.fromEntries(
  pageGlobals.split(' ').map((name) => [name, 'readonly'] as const)
)
const browserLintConfig = {
  languageOptions: { ecmaVersion: 2022 as const, globals: browserGlobals },
  rules: { 'no-undef': 'error' as const },
}
const unresolved = (script: string) =>
  browserLinter.verify(script, browserLintConfig).map((message) => message.message)

it.each(cases)('parses $file scripts (phone: $phone)', ({ file, phone }) => {
  const source = readFileSync(
    `tests/e2e/${file}${file.startsWith('helpers/') ? '' : '.e2e.test'}.ts`,
    'utf8'
  )
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const scope: Record<string, unknown> = {
    modalDismiss,
    name: 'flowchart',
    source: 'sample',
    language: 'pele',
    phoneLayout: phone,
    stateSelector: '.sample-drawing',
    CONTENT: 'Sample drawing',
    desktop: { size: [800, 600], panels: [true, true] },
    modalMotion,
    visibleChatAnchor,
    layout: phone ? 'phone' : 'sidebar',
    menuTitles,
    waitForBrowser,
    dateRelativeScript,
    createFixtureTab,
    distinctEmbeddedPages,
    pdfImageBounds,
    samplePrintedPictures,
    removeStaleLogTimerFixture,
    remountFixtureView,
    label: 'sample',
    waitForRelationCleanup,
    hasFixtureLeaf,
    rootChatOwnerVisible,
    OWNED_MEDIA_FIXTURE,
    JSON,
    body: '',
    phone,
    ...(file === 'lineLinkWithText'
      ? { markdown: phone, destination: 'sample-paste.md', selection: 'Sample selected text' }
      : {}),
    include: false,
    Array,
    Uint8Array,
    twoObject3mf: () => new ArrayBuffer(0),
    MODEL: 'sample-model.stl',
    MODEL_3MF: 'sample-build.3mf',
    NOTE: 'sample-model-viewer.md',
    NOTE_3MF: 'sample-build-viewer.md',
    format: 'stl',
    capture: '',
    WAIT_PRELUDE,
    onPhone: () => phone,
    EPUB: '',
    backup: {},
    String,
    Math,
    Date,
    TIMELINE_FIXTURE_PROBE,
    TIMELINE_READY_PROBE,
    TIMELINE_POSITION_PROBE,
    PIXEL_PROBE,
    openBasePicker,
    basePickerGeometry,
    selectionDismissPoint,
    closeFixtureLeaves,
    GITHUB_PRELUDE,
    prepareMeasuredLayout,
    measureAnimationWork,
    CALENDAR_TASK_INPUT,
    restoreGithubPhoneWorkspace,
    serializeRendererError,
    observe: 'Promise.resolve({ items: [] })',
    isOwnedRecurrenceFixture,
    recurrenceFixtureMarker,
    FOLDER: 'Sample probe',
    DIR: 'Sample books',
    BOOK: 'Sample books/sample.epub',
    SHOTS: 'sample-shots',
    shots: 'sample-shots',
    target: 'phone',
    shot: 'sample-shots/sample.png',
    PHASE: 'after',
    comparisonCss: '',
    footer: false,
    short: false,
    width: 390,
    height: 844,
    TASKS: 20,
    PHONE: { width: 390, height: 844 },
    today: file === 'calendarWide' ? () => '2026-01-02' : '2026-01-02',
    sidebarWidth: 300,
    KEYBOARD: 336,
    ROOM: 508,
    gh: { web: 'https://example.test/sample/repo' },
    web: 'https://example.test/sample/repo',
    section: 'markdown',
    kind: 'blob',
    size: [390, 844],
    mobile: file === 'physicsPlots' ? phone : true,
    count: 5,
    native: false,
    nativeChrome: { nativeSelector: '.sample-host-row' },
    BINDING_CARD,
    BINDING_CHAT,
    BINDING_CLEANUP,
    BINDING_PRELUDE,
    BINDING_RESET,
    BINDING_SETUP,
    saved: '{}',
    visible: false,
    pick: { owner: 'sample-owner' },
    profile: 'sample',
    dir: 'Sample probe',
    state: { size: [390, 844], layout: {} },
    method: 'sample',
    params: {},
    observeSelectionDelivery: (): null => null,
    probePrelude,
    horizontalOverflow,
    settledGeometry,
    openChatSetup,
    SCRIPT_FIXTURE,
    note: 'sample note',
    path: 'Sample scenes.md',
    selector: '.sample',
    action: 'Rotate scene',
    boundedCapture,
    realPhone: phone,
    port: 12345,
    wav: [],
    phoneTapTarget,
    waitForLiveWindow,
    base: JSON.stringify('http://127.0.0.1:12345/'),
    prefix: JSON.stringify('sample-shots/desktop-'),
    script: () => '(async function* () {})()',
  }
  const values = new Proxy(scope, {
    has: () => true,
    get: (object, name) => (typeof name === 'symbol' ? undefined : (object[name] ?? '')),
  })
  const emit = (expression: string) =>
    new Function('scope', `with(scope) { return (${expression}) }`)(values)
  let count = 0
  let voiceWrapper: string | undefined
  const checked = new Set<string>()
  const visit = (node: ts.Node) => {
    if (
      file === 'voiceSpeechServer' &&
      ts.isCallExpression(node) &&
      ['run', 'evalLong'].includes(node.expression.getText(tree))
    ) {
      const first = node.arguments[0]
      expect(ts.isTemplateExpression(first) || ts.isNoSubstitutionTemplateLiteral(first)).toBe(true)
    }
    if (file === 'voiceSpeechServer' && ts.isVariableDeclaration(node) && node.initializer) {
      const name = node.name.getText(tree)
      if (['heldPrelude', 'arrive', 'record', 'allowed', 'picture'].includes(name))
        scope[name] = emit(`(() => {
          ${ts.transpile(`const fragment = ${node.initializer.getText(tree)}`, { target: ts.ScriptTarget.ES2022 })}
          return fragment
        })()`)
    }
    // Keep each file's real preludes; no e2e module is imported or executed.
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isTemplateExpression(node.initializer) ||
        ts.isNoSubstitutionTemplateLiteral(node.initializer))
    ) {
      const name = node.name.getText(tree)
      if (
        [
          'PRELUDE',
          'PANEL',
          'REMOVE_TIMELINE_FIXTURE',
          'renderProbe',
          'inputCleanup',
          'helpers',
        ].includes(name)
      )
        scope[name] = emit(node.initializer.getText(tree))
    }
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const raw =
        ts.isTaggedTemplateExpression(node.parent) && node.parent.tag.getText(tree) === 'String.raw'
      const text = node.getText(tree)
      if (file === 'voiceSpeechServer' && text.includes('${heldPrelude} ${body}')) {
        voiceWrapper = text
        return
      }
      const voiceRunBody =
        file === 'voiceSpeechServer' &&
        ts.isCallExpression(node.parent) &&
        node.parent.expression.getText(tree) === 'run' &&
        node.parent.arguments[0] === node
      const canvasRunBody =
        ['canvasEmbedPhone', 'canvasRecovery', 'scene3dPhone'].includes(file) &&
        ts.isCallExpression(node.parent) &&
        node.parent.expression.getText(tree) === 'run'
      const shrinkBody =
        file === 'helpers/shrinkPicturesScenario' &&
        ((ts.isCallExpression(node.parent) && node.parent.expression.getText(tree) === 'step') ||
          (ts.isVariableDeclaration(node.parent) && node.parent.name.getText(tree) === 'setup'))
      // Page-local programs, rather than URL/copy templates or host diagnostics.
      if (
        voiceRunBody ||
        canvasRunBody ||
        shrinkBody ||
        /^(?:`\(async|`\(\(\) =>)/.test(text) ||
        text.includes('const probe=window.__abeleSelectionProbe')
      ) {
        const body = emit((raw ? 'String.raw' : '') + text) as string
        let script = shrinkBody ? `(async () => {${scope.helpers}${body}})()` : body
        if (voiceRunBody) {
          expect(voiceWrapper).toBeDefined()
          scope.body = body
          script = emit(voiceWrapper!) as string
        }
        if (canvasRunBody && file === 'canvasRecovery') script = String(scope.PRELUDE) + body
        if (canvasRunBody && file === 'scene3dPhone') {
          script = `(async () => {${scope.PRELUDE}${body}})()`
        }
        if (!checked.has(script)) {
          try {
            new Function(`return (async () => {${script}})()`)
          } catch (error) {
            throw new Error(`${file}:${tree.getLineAndCharacterOfPosition(node.pos).line + 1}`, {
              cause: error,
            })
          }
          checked.add(script)
        }
        count++
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(count).toBeGreaterThan(0)
  if (selfContained.has(file)) {
    // One lint pass, with a separate function scope for every emitted program.
    const bundle = [...checked]
      .map(
        (script) => `void (async () => {
${script}
});`
      )
      .join('\n')
    expect(unresolved(bundle), file).toEqual([])
  }
})

it('waits for the canvas leaf to settle before issuing Back', async () => {
  const source = readFileSync('tests/e2e/canvasEmbedPhone.e2e.test.ts', 'utf8')
  const start = source.indexOf('const leaf=window.__embedPhoneLeaf')
  const body = source.slice(start, source.indexOf('`)', start))
  const image = Object.assign(new EventTarget(), { naturalWidth: 240 })
  const dir = 'Sample embed phone'
  let type = 'abele-canvas'
  const leaf = {
    working: true,
    view: {
      getViewType: () => type,
      getState: () => ({
        file: dir + (type === 'markdown' ? '/sample-note.md' : '/sample.canvas'),
      }),
      contentEl: { querySelector: () => image },
      containerEl: { querySelector: () => image },
      file: { path: dir + '/sample-note.md' },
    },
    history: {
      back: async () => {
        expect(leaf.working).toBe(false)
        const next = ['abele-canvas-image', 'markdown', 'markdown'][steps++]
        type = next
      },
    },
  }
  let steps = 0
  image.addEventListener('pointerup', () => (type = 'abele-canvas'))
  const execute = new Function(
    'window',
    'wait',
    'dir',
    'PointerEvent',
    'return (async () => {' + body + '})()'
  )
  let elapsed = 0
  const wait = async (ms: number) => {
    elapsed += ms
    if (elapsed >= 400) leaf.working = false
  }
  await expect(execute({ __embedPhoneLeaf: leaf }, wait, dir, Event)).resolves.toBe(true)
  expect(steps).toBe(3)
})

it('finds listener controls in the drawer and suspends both app and drawer documents', async () => {
  const source = readFileSync('tests/e2e/helpers/listenerFixture.ts', 'utf8')
  const probe = source
    .slice(
      source.indexOf('await chats.revealSidebar'),
      source.indexOf('\n    }\n    return true\n   })()')
    )
    .replaceAll('${modalDismiss.toString()}', modalDismiss.toString())
  const drawer = document.implementation.createHTMLDocument()
  const main = document.implementation.createHTMLDocument()
  const panel = drawer.body.appendChild(drawer.createElement('div'))
  Object.defineProperty(panel, 'offsetWidth', { value: 320 })
  const card = panel.appendChild(drawer.createElement('div'))
  card.className = 'abele-tool-approval'
  card.appendChild(drawer.createElement('button')).textContent = 'Allow'
  const scriptPath = 'Scripts/sample-inbox.js'
  const preview = card.appendChild(drawer.createElement('a'))
  preview.className = 'internal-link'
  preview.setAttribute('href', scriptPath)
  const modal = drawer.body.appendChild(drawer.createElement('div'))
  modal.className = 'abele-file-trigger-modal'
  const row = modal.appendChild(drawer.createElement('div'))
  row.className = 'abele-listener-state'
  row.textContent = 'Listening'
  const workspace = {
    containerEl: main.body,
    getLeavesOfType: () => [{ view: { containerEl: panel } }],
  }
  const session = {
    sendMessage: async () => {},
    pendingToolCalls: { value: [{ name: 'manage_background_tasks' }] },
  }
  const until = async (...args: unknown[]) => (args.at(-1) as () => unknown)()
  const run = new Function(
    'app',
    'session',
    'chats',
    'until',
    'path',
    `return (async()=>{
    const fixture={}
    for (const k of ['a']) {${probe};return {fixture,button:allow()}}
  })()`
  )
  const { fixture, button } = await run(
    { workspace },
    session,
    { revealSidebar: async () => {} },
    until,
    scriptPath
  )
  expect(button).toBe(panel.querySelector('button'))
  expect(fixture.card()).toBe(panel.firstChild)
  expect(fixture.state()).toBe(modal.firstChild)
  main.body.append(modal)
  expect(fixture.state()).toBe(modal.firstChild)
  const events: boolean[] = []
  for (const doc of [main, drawer]) {
    Object.defineProperty(doc, 'hidden', { value: false, configurable: true })
    doc.addEventListener('visibilitychange', () => events.push(doc.hidden))
  }
  fixture.hide(true)
  fixture.hide(false)
  expect(events).toEqual([true, true, false, false])
})

it('keeps three-letter weekdays and complete dates in the emitted drag probe', () => {
  const source = readFileSync('tests/e2e/timelineDrag.e2e.test.ts', 'utf8')
  const regex = source.match(/label=>(\/.*\/).test\(label.text.trim\(\)\)/)![1]
  const pattern = new Function(`return ${regex}`)() as RegExp
  for (const label of ['Mon 05.01', 'Today · Tue 06.01', 'Wed 07.01.2030'])
    expect(pattern.test(label)).toBe(true)
  for (const label of ['Mo 05.01', 'Mon', 'Monday 05.01', ' · Mo '])
    expect(pattern.test(label)).toBe(false)
})

it('finds the chat row in the Files drawer even when another view has the same path', () => {
  const source = readFileSync('tests/e2e/chatOpenPhone.e2e.test.ts', 'utf8')
  const lookup = source.match(/const rowOf = (.*)/)![1]
  const drawer = document.implementation.createHTMLDocument()
  const containerEl = drawer.createElement('div')
  const chatPath = 'Sample.abchat'
  const row = containerEl.appendChild(drawer.createElement('div'))
  row.className = 'nav-file-title'
  row.dataset.path = chatPath
  drawer.body.append(containerEl)
  const other = containerEl.cloneNode(true)
  document.body.append(other)
  try {
    const rowOf = new Function('explorer', 'chatPath', 'document', 'return ' + lookup)
    expect(rowOf({ view: { containerEl } }, chatPath, document)()).toBe(row)
  } finally {
    other.parentNode?.removeChild(other)
  }
})

it('reveals the virtual chat row after the Files drawer lays out', async () => {
  const source = readFileSync('tests/e2e/chatOpenPhone.e2e.test.ts', 'utf8')
  const start = source.indexOf("    await road('explorer'")
  const end = source.indexOf('    // A link to the chat', start)
  let frames = 0
  let opened = false
  let rendered = false
  const row = { isConnected: true, getBoundingClientRect: () => ({ width: 40, height: 20 }) }
  const list = {
    isConnected: true,
    getBoundingClientRect: () => ({ width: opened ? 200 : 0, height: opened ? 800 : 0 }),
  }
  const revealInFolder = vi.fn(async () => {
    expect(opened).toBe(true)
    expect(frames).toBeGreaterThanOrEqual(2)
    rendered = true
  })
  const explorer = {
    view: {
      containerEl: {
        ownerDocument: {
          defaultView: {
            requestAnimationFrame: (cb: () => void) => {
              frames++
              cb()
            },
          },
        },
        querySelector: () => (rendered ? row : null),
      },
      fileItems: { 'Sample.abchat': {} },
      navFileContainerEl: list,
      revealInFolder,
    },
  }
  const leftSplit = {
    collapsed: true,
    expand: () => {
      leftSplit.collapsed = false
      opened = true
    },
  }
  const app = { workspace: { getLeavesOfType: () => [explorer], revealLeaf: vi.fn(), leftSplit } }
  const tap = vi.fn((_name, resolve) => expect(resolve()).toBe(row))
  const run = new Function(
    'app',
    'chatPath',
    'tap',
    'return (async()=>{const chat={path:chatPath}, wait=async()=>{}, until=async find=>find(), road=async (_name,_mode,act)=>act();' +
      source.slice(start, end) +
      '})()'
  )
  await run(app, 'Sample.abchat', tap)
  expect(revealInFolder).toHaveBeenCalledWith({ path: 'Sample.abchat' })
  expect(tap).toHaveBeenCalledOnce()
})

it('waits for the chat tree in a phone surface outside the primary document', async () => {
  const source = readFileSync('tests/e2e/chatTreeVisibility.e2e.test.ts', 'utf8')
  const surfaces = source.match(/const surfaces = (.*)/)![1]
  const openTree = source.slice(
    source.indexOf('      const openTree ='),
    source.indexOf('      const menu =')
  )
  const modal = document.createElement('div')
  modal.className = 'modal'
  modal.appendChild(document.createElement('div')).className = 'abele-chat-tree'
  const surface = document.createElement('div')
  const trigger = document.createElement('button')
  trigger.className = 'abele-chat-switch__current'
  trigger.addEventListener('click', () => surface.append(modal))
  const modalReady = vi.fn()
  const run = new Function(
    'window',
    'document',
    'leaf',
    'modalReady',
    `const surfaces = ${surfaces}; const until = async find => {
      if (!find()) throw Error('Chat tree absent')
    }; ${openTree} return openTree()`
  )
  const containerEl = document.createElement('div')
  containerEl.append(trigger)
  await run({ __e2eHost: { surfaces: surface } }, document, { view: { containerEl } }, modalReady)
  expect(modalReady).toHaveBeenCalledWith(modal)
})

it('requires a phone click receipt before checking the task checkbox write', async () => {
  const source = readFileSync('tests/e2e/footerTaskClick.e2e.test.ts', 'utf8')
  const body = source.slice(source.indexOf('  const press ='), source.indexOf('  const read ='))
  const calls: unknown[][] = []
  const host = { tap: (...args: unknown[]) => calls.push(args) }
  const press = new Function('window', body + ';return press')({ __e2eHost: host })
  const checkbox = document.createElement('input')
  checkbox.type = 'checkbox'
  await press(checkbox, () => false)
  expect(calls).toEqual([[0, 0, { receipt: 'click' }]])
})
