import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { OPEN_LOCAL_NODE_FORM, CLOSE_LOCAL_NODE_FORM } from '../e2e/helpers/nodeSettingsForm'
import * as messageActions from '../e2e/helpers/messageActions'
import * as selectionPicker from '../e2e/helpers/selectionScriptPicker'
import * as selectionMenus from '../e2e/helpers/selectionMenus'
import * as publication from '../e2e/helpers/canvasPublicationReview'
import { outwardBoxShadowReach } from '../helpers/focusRingPaint'
import { recipientLayoutProbe } from '../helpers/keyDestinationLayoutProbe'
import * as chatProbeInteractions from '../helpers/chatProbeInteractions'
import { NODE_PANEL, NODE_PANEL_FIXTURE } from '../e2e/helpers/nodePanelFixture'
import { layoutFixtureScript } from '../e2e/helpers/layoutFixtureScript'
import { phoneLayoutDialogs } from '../e2e/helpers/phoneLayoutPhase'
import { settledGeometry } from '../helpers/settledGeometry'
import { WAIT_PRELUDE } from '../e2e/helpers/wait'
import {
  createFixtureTab,
  hasFixtureLeaf,
  phoneWorkspaceBoundary,
} from '../e2e/helpers/phoneFixtureWorkspace'

it.each([
  ['dialogRings', 'script'],
  ['phoneLayout', 'probeScript'],
  ['syncInspectionCaptures', ''],
  ['bookOverlayOrigin', ''],
  ['chatPictures', 'PANE_PRELUDE'],
])('parses the emitted %s browser geometry script', async (file, variable) => {
  const source = readFileSync(`tests/e2e/${file}.e2e.test.ts`, 'utf8')
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === variable)
      template = node.initializer!.getText(tree)
    if (!variable && ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong')
      template = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(template).not.toBe('')
  const scope = {
    modalDismiss,
    createFixtureTab,
    hasFixtureLeaf,
    phoneWorkspaceBoundary,
    WAIT_PRELUDE,
    BOOK: 'Sample fixture/sample-book.epub',
    FAMILY: 'Sample Serif',
    DIR: 'Sample fixture',
    onPhone: () => true,
    OPEN_LOCAL_NODE_FORM,
    CLOSE_LOCAL_NODE_FORM,
    ...messageActions,
    ...selectionPicker,
    ...selectionMenus,
    ...publication,
    outwardBoxShadowReach,
    recipientLayoutProbe,
    layoutFixtureScript,
    phoneLayoutDialogs,
    settledGeometry,
    ...chatProbeInteractions,
    shotDir: () => 'sample-shots',
    shotPath: () => 'sample-shots',
    SHOTS: 'sample-shots',
    WORD_SAMPLE: '',
    fixtureId: 'sample-fixture',
    CANVAS_SCREENS: ['sample review', 'sample confirmation'],
    NODE_PANEL,
    NODE_PANEL_FIXTURE,
    NODE_PANEL_SCREENS: ['node panel', 'node panel files'],
  }
  const script = new Function(...Object.keys(scope), `return ${template}`)(...Object.values(scope))
  expect(
    () =>
      new Function(
        file === 'chatPictures' ? `return (async () => {${script}})()` : `return ${script}`
      )
  ).not.toThrow()
  if (file === 'phoneLayout') {
    const openDialog = vi.fn(() => {
      throw Error('Sample fixture unavailable')
    })
    const result = await new Function(
      'window',
      'app',
      'document',
      'return ' + script.replace('const syncOnly = false', 'const syncOnly = true')
    )(
      {
        __e2eHost: {},
        __abeleTest: {
          AbeleConfig: { getInstance: () => ({ ai: { enabled: false, mcpServers: [] } }) },
          dialogNames: () => ['confirm', 'sync-sections-1', 'sync-check-1', 'sync-connect'],
          openDialog,
        },
      },
      { workspace: { iterateRootLeaves: vi.fn() } },
      {
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    )
    expect(openDialog.mock.calls.map(([name]) => name)).toEqual(['sync-sections-1', 'sync-check-1'])
    expect(result.run).toBeUndefined()
    expect(result['dialog sync-sections-1'].error).toContain('Sample fixture unavailable')
    expect(result['dialog sync-check-1'].error).toContain('Sample fixture unavailable')
  }
})
