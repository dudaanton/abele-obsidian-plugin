import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '../helpers/i18n'
import { SAID_ELSEWHERE, saidWords } from '@/i18n/saidWords'
import { agentText } from '@/i18n/streamBText'
import { english } from '@/i18n/catalogs'
import { t } from '@/i18n'
import type { MessageKey } from '@/i18n/types'

// A model reads the same words whatever language the interface is in: what a tool answers and
// refuses with, what wakes a chat, what one chat hears from another. `agentText` says a catalog
// sentence in English; the screen that shows it finds the translation with `saidWords`.

/** Everything here ends up in what a model reads, so a translation needs a reason. */
const READ_BY_MODELS = [
  'src/ai/tools/',
  'src/ai/mcp/',
  'src/ai/client/',
  'src/ai/interceptor/',
  'src/ai/session/',
  'src/ai/ChatDigest.ts',
  'src/ai/ChatSummarizer.ts',
  'src/ai/SubAgentRunner.ts',
  'src/ai/DelegateRun.ts',
  'src/ai/ToolDiscovery.ts',
  'src/ai/commentContext.ts',
  'src/ai/messageComments.ts',
  'src/ai/service/chatPrompt.ts',
  'src/chats/chatLetters.ts',
  'src/github/primaryAccess.ts',
  'src/github/search/source.ts',
  'src/github/users.ts',
  'src/node/NodeManagerController.ts',
  'src/node/managerTargets.ts',
  'src/node/nodeChatLetterDelivery.ts',
  'src/requests/FileCollections.ts',
  'src/requests/RequestsModel.ts',
  'src/requests/environmentEdit.ts',
  'src/requests/files.ts',
  'src/requests/importInto.ts',
  'src/requests/importers/',
  'src/requests/nodeFiles.ts',
  'src/requests/resolve.ts',
  'src/requests/shapes.ts',
]

/** Rows of the transcript and names on cards: the model is given other text, or none. */
const ON_SCREEN_ONLY = new Set([
  'chat.backgroundFailedState',
  'chat.backgroundFinishedState',
  'chat.backgroundNewLines',
  'chat.backgroundScriptFailed',
  'chat.backgroundScriptInterrupted',
  'chat.backgroundWake',
  'chat.fileTriggers',
  'chat.letterUnknown',
  'chat.listenerExternal',
  'chat.nodeActivityNotice',
  'chatTree.nodeEditRun',
  'streamB.replyCutOffByAnError.e5a9d3',
  'streamB.stoppedByYou',
])

/** Errors only a screen catches. A new entry says no tool, wake or script gets there. */
const THROWN_TO_A_SCREEN = new Set([
  'src/chats/ChatFolders.ts',
  'src/chats/ChatTreeModel.ts',
  'src/checkboxes/register.ts',
  'src/columns/register.ts',
  'src/commands/migrateFromFirefly.ts',
  'src/comments/register.ts',
  'src/components/toolApproval/useKeyApproval.ts',
  'src/debugger/DebuggerController.ts',
  'src/debugger/SessionBreakpoints.ts',
  'src/debugger/restoreBreakpoint.ts',
  'src/editor/chartOption.ts',
  'src/github/GithubView.ts',
  'src/github/open/search.ts',
  'src/helpers/bulkReplacement.ts',
  'src/helpers/mediaDeduplication.ts',
  'src/node/NodeChatHistory.ts',
  'src/node/NodeChatPresenter.ts',
  'src/node/NodePathDialogs.ts',
  'src/node/errorRecovery.ts',
  'src/node/nodeChatAttachments.ts',
  'src/requests/actions.ts',
  'src/slides/DeckView.ts',
  'src/spreadsheet/XlsxView.ts',
  'src/stl/viewer.ts',
  'src/word/DocxView.ts',
])

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'i18n' ? [] : files(path)
    return path.endsWith('.ts') ? [path] : []
  })
}

interface Translated {
  where: string
  key: string
  thrown: boolean
  onScreen: boolean
}

/** Every catalog string the file asks for in the interface language, and what it is for. */
function translated(path: string, code: string): Translated[] {
  if (!/from '@\/i18n'/.test(code)) return []
  const ast = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true)
  const local = ast.statements
    .filter(ts.isImportDeclaration)
    .filter((node) => (node.moduleSpecifier as ts.StringLiteral).text === '@/i18n')
    .flatMap((node) => {
      const named = node.importClause?.namedBindings
      return named && ts.isNamedImports(named) ? [...named.elements] : []
    })
    .find((name) => (name.propertyName ?? name.name).text === 't')?.name.text
  if (!local) return []
  const found: Translated[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === local) {
      let thrown = false
      let onScreen = false
      for (let up: ts.Node = node.parent; up; up = up.parent) {
        const made =
          ts.isNewExpression(up) || ts.isCallExpression(up) ? up.expression.getText() : ''
        if (/Error$/.test(made)) thrown = true
        if (made === 'Notice') onScreen = true
        if (ts.isPropertyAssignment(up) && up.name.getText(ast) === 'label') onScreen = true
      }
      const asked = node.arguments[0]
      const keys: string[] = []
      const read = (part: ts.Node) => {
        if (ts.isStringLiteral(part) && Object.hasOwn(english, part.text)) keys.push(part.text)
        ts.forEachChild(part, read)
      }
      if (asked) read(asked)
      const { line } = ast.getLineAndCharacterOfPosition(node.getStart(ast))
      for (const key of keys.length ? keys : [asked?.getText(ast) ?? ''])
        found.push({ where: `${path}:${line + 1}`, key, thrown, onScreen })
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return found
}

const sources = files('src').map((path) => ({ path, code: readFileSync(path, 'utf8') }))

describe('what a model reads', () => {
  it('finds a translated refusal, wake and answer in a source', () => {
    const code = `import { t } from '@/i18n'
      throw new Error(t('area.taskNotFound'))
      send(t('chat.fileTriggerWake', { changes }))
      new Notice(t('area.taskNotFound'))
      const tool = { label: t('chat.fileTriggers') }`
    expect(translated('sample.ts', code)).toEqual([
      { where: 'sample.ts:2', key: 'area.taskNotFound', thrown: true, onScreen: false },
      { where: 'sample.ts:3', key: 'chat.fileTriggerWake', thrown: false, onScreen: false },
      { where: 'sample.ts:4', key: 'area.taskNotFound', thrown: false, onScreen: true },
      { where: 'sample.ts:5', key: 'chat.fileTriggers', thrown: false, onScreen: true },
    ])
  })

  it('is not taken from the catalog in the interface language', () => {
    const read = sources.filter(({ path }) => READ_BY_MODELS.some((area) => path.startsWith(area)))
    for (const area of READ_BY_MODELS)
      expect(
        read.some(({ path }) => path.startsWith(area)),
        area
      ).toBe(true)
    expect(
      read
        .flatMap(({ path, code }) => translated(path, code))
        .filter(({ key, onScreen }) => !onScreen && !ON_SCREEN_ONLY.has(key))
    ).toEqual([])
  })

  it('is not an error thrown in the interface language', () => {
    const throwing = sources.flatMap(({ path, code }) =>
      translated(path, code).some(({ thrown }) => thrown) ? [path] : []
    )
    expect(throwing.filter((path) => !THROWN_TO_A_SCREEN.has(path))).toEqual([])
    // A file that stopped doing it leaves the list, so the list never covers a new case.
    expect([...THROWN_TO_A_SCREEN].filter((path) => !throwing.includes(path))).toEqual([])
  })
})

describe('the same words on a screen', () => {
  afterEach(() => initializeLocale('en'))

  it.each(['ru', 'lv', 'es', 'de'])('are found again in %s', (language) => {
    initializeLocale(language)
    const say = t as (key: MessageKey, values: Record<string, string>) => string
    const inEnglish = agentText as typeof say
    for (const key of SAID_ELSEWHERE) {
      const names = [...String(english[key]).matchAll(/\{(\w+)\}/g)].map((found) => found[1])
      const values = Object.fromEntries(names.map((name, i) => [name, String(i + 7)]))
      expect(saidWords(inEnglish(key, values)), key).toBe(say(key, values))
    }
  })
})
