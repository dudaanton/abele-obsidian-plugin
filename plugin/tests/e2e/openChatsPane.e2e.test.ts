import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')
const shots = shotDir('open-chats-pane')

describe.skipIf(!isObsidianRunning() || !hasTestApi())('Open chats pane', () => {
  it('shows activity, keeps long trees navigable and switches the existing chat', async () => {
    const result = await evalLong(
      `(async () => {
        const api = window.__abeleTest
        const service = api.ChatService.getInstance()
        const previous = service.activeTabId.value
        const originalClosedRuns = service.closedRunIds.value
        const workspace = app.workspace
        const initialChats = new Set(workspace.getLeavesOfType('abele-ai-sidebar-view'))
        const paneType = 'abele-open-chats'
        const left = workspace.leftSplit
        const previousWidth = left.containerEl.getBoundingClientRect().width
        const wasCollapsed = left.collapsed
        const themes = ['theme-light', 'theme-dark']
        const originalThemes = themes.filter(theme => document.body.classList.contains(theme))
        const originalTriggers = api.fileTriggerEntries.value
        const originalFolds = app.loadLocalStorage('abele-open-chats-folds')
        const originalSeen = app.loadLocalStorage('abele-open-chats-seen')
        const fixtures = new Map()
        const files = []
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        const until = async check => {
          for (let i = 0; i < 160; i++) {
            const value = check()
            if (value) return value
            await wait(50)
          }
          throw Error('Open chats pane did not reach expected state: ' + check)
        }
        let pane
        const shot = async name => {
          await wait(120)
          const path = ${JSON.stringify(shots)} + '/' + name + '.png'
          if (window.__e2eHost) await window.__e2eHost.shot(path)
          else require('fs').writeFileSync(path, (await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG())
        }
        const setTheme = theme => {
          document.body.classList.remove(...themes)
          document.body.classList.add(theme)
        }
        const row = id => pane.view.containerEl.querySelector('[data-chat="' + id + '"] > .tree-item-self')
        const activity = async (id, kind) => until(() => row(id)?.querySelector('.abele-chat-activity_' + kind))
        const create = async title => {
          const id = await service.newTab()
          if (!id) throw Error('Fixture could not reserve a chat')
          const session = service.getSession(id)
          fixtures.set(id, session)
          session.chatTitle.value = title
          return [id, session]
        }
        try {
          if (workspace.getLeavesOfType(paneType).length) throw Error('Fixture requires a fresh pane')
          app.commands.executeCommandById('abele:show-open-chats')
          pane = await until(() => workspace.getLeavesOfType(paneType)[0])
          if (pane.getRoot() !== left) throw Error('Open chats did not open on the left')
          await until(() => pane.view.containerEl.querySelector('.abele-open-chats__pane'))
          const inventory = service.tabOrder.value
          if (inventory.length > 10) throw Error('Fixture needs room for ten tabs without eviction')
          // The service normally keeps a trailing blank tab. Mask the projection for the empty capture.
          service.tabOrder.value = []
          try {
            await until(() => pane.view.containerEl.querySelector('.abele-empty-state_empty'))
            for (const theme of themes) {
              setTheme(theme)
              await shot('empty-' + theme)
            }
          } finally {
            service.tabOrder.value = inventory
          }
          left.setSize(300)
          const [tool, toolSession] = await create('Sample tool in progress')
          toolSession.isStreaming.value = true
          toolSession.isExecutingTool.value = true
          await toolSession.createInDirectory(service.folders.path(''))
          files.push(toolSession.currentChatFile.value)
          toolSession.appendChatMessage({ id: 'sample-tool', role: 'tool-call', toolName: 'read_file',
            toolPaths: ['sample-report.md'], toolStatus: 'approved', content: '', timestamp: Date.now() })
          toolSession.updateVisibleMessages()
          const [thinking, thinkingSession] = await create('Sample thinking')
          const [writing, writingSession] = await create('Sample writing')
          await until(() => row(thinking) && row(writing))
          thinkingSession.isStreaming.value = true
          writingSession.isStreaming.value = true
          thinkingSession.streamingThinking.value = 'Fixture reasoning should stay out of navigation'
          writingSession.streamingContent.value = 'Sample partial reply'
          const [approval, approvalSession] = await create('Sample approval')
          approvalSession.pendingToolCalls.value = [{ id: 'sample-approval', name: 'read_file', arguments: {} }]
          const [question, questionSession] = await create('Sample question')
          questionSession.pendingQuestions.value = { questions: [{ question: 'Choose a sample option?', options: ['Sample option'] }],
            currentIndex: 0, answers: [], resolve: () => {} }
          const [failed, failedSession] = await create('Sample error')
          failedSession.error.value = 'Sample provider failed'
          const [queued, queuedSession] = await create('Sample queue')
          queuedSession.queuedMessages.value = [{ id: 'sample-queued', content: 'Sample queued item' }]
          const [listening] = await create('Sample listening')
          api.fileTriggerEntries.value = [...originalTriggers, { id: 'sample-trigger', chat: listening,
            paths: ['sample-nonexistent-watch.md'], createdAt: Date.now() }]
          const [finished, finishedSession] = await create('Sample finished result')
          finishedSession.appendChatMessage({ id: 'sample-open-pane-reply-' + finished, role: 'assistant',
            content: 'Sample answer ready to read', timestamp: Date.now() })
          finishedSession.updateVisibleMessages()
          const [idle, idleSession] = await create('Sample long title '.repeat(14) + 'report.md')
          idleSession.draft.value = { text: 'Sample draft remains in its conversation', attachments: [] }
          for (const [id, kind] of [[tool, 'tool'], [thinking, 'thinking'], [writing, 'writing'], [approval, 'approval'],
            [question, 'question'], [failed, 'error'], [queued, 'queued'], [listening, 'listening'], [finished, 'finished'], [idle, 'idle']]) {
            await activity(id, kind)
          }
          if (pane.view.containerEl.textContent.includes('Fixture reasoning')) throw Error('Reasoning leaked into navigation')
          if (!row(finished).parentElement.classList.contains('abele-chat-tree__chat_unread')) throw Error('Missing unread title')
          for (const theme of themes) {
            setTheme(theme)
            await shot('mixed-' + theme)
          }

          for (let i = 0; i < 25; i++) {
            const id = 'sample-helper-' + i
            toolSession.appendChatMessage({ id: 'sample-call-' + i, role: 'tool-call', content: '',
              timestamp: Date.now(), subAgentRun: { runId: id, agentId: 'sample-agent', agentName: 'Sample helper ' + i,
              path: 'sample-unopened-run.abchat', status: 'done', branchCount: 1 } })
          }
          toolSession.updateVisibleMessages()
          await until(() => pane.view.containerEl.querySelectorAll('[data-chat]').length >= 35)
          left.setSize(220)
          await shot('many-narrow-long-title')
          row(finished).click()
          await until(() => service.activeTabId.value === finished && workspace.getLeavesOfType('abele-ai-sidebar-view').length)
          row(idle).focus()
          row(idle).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
          await until(() => service.activeTabId.value === idle)
          if (idleSession.draft.value.text !== 'Sample draft remains in its conversation') throw Error('Draft switched ownership')
          if (!pane.view.containerEl.querySelector('.abele-open-chats__pane')) throw Error('Pane closed during selection')
          return 'true'
        } finally {
          api.fileTriggerEntries.value = originalTriggers
          for (const [id, session] of fixtures) {
            session.isStreaming.value = false
            session.isExecutingTool.value = false
            session.pendingToolCalls.value = []
            session.pendingQuestions.value = null
            session.queuedMessages.value = []
            await service.closeTab(id)
          }
          for (const file of files) if (app.vault.getAbstractFileByPath(file.path)) await app.vault.delete(file)
          pane?.detach()
          for (const leaf of workspace.getLeavesOfType('abele-ai-sidebar-view')) if (!initialChats.has(leaf)) leaf.detach()
          if (previousWidth) left.setSize(previousWidth)
          if (wasCollapsed) left.collapse()
          document.body.classList.remove(...themes)
          document.body.classList.add(...originalThemes)
          app.saveLocalStorage('abele-open-chats-folds', originalFolds)
          app.saveLocalStorage('abele-open-chats-seen', originalSeen)
          service.closedRunIds.value = originalClosedRuns
          if (previous) service.switchTab(previous)
          service.saveTabs()
        }
      })()`,
      60_000
    )
    expect(JSON.parse(result)).toBe(true)
  }, 90_000)
})
