/**
 * The parts of a chat message its layout is pinned to.
 *
 * The alignment and the error badge are solved in CSS, and CSS can only be measured in a real
 * engine — that is the e2e tier's job (`tests/e2e/chatLayout.e2e.test.ts`). What that tier
 * cannot notice is the markup moving out from under the rules: it builds the row itself, so a
 * renamed class or a re-nested icon would leave it measuring a shape the app no longer emits
 * and reporting a pass. These assert the shape the rules are written against.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import AiChatMessage from '@/components/AiChatMessage.vue'
import Diff from '@/components/Diff.vue'
import type { ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { Menu } from 'obsidian'
import { searchableParts } from '@/ai/chatFind'

async function actionMenu(wrapper: ReturnType<typeof mount>) {
  const shown = vi.spyOn(Menu.prototype, 'showAtPosition')
  await wrapper.get('[aria-label="More message actions"]').trigger('click')
  return shown.mock.contexts.at(-1) as Menu
}

// The map draws itself with WebGL, which there is none of here. What is asserted below is
// that the chat asks for one at all, and with what.
const renderMap = vi.hoisted(() => vi.fn(async () => ({ destroy: vi.fn() })))
vi.mock('@/helpers/mapRender', () => ({ renderMap }))

beforeEach(() => {
  useVault([])
  renderMap.mockReset()
  renderMap.mockResolvedValue({ destroy: vi.fn() })
})

function render(message: Partial<ChatMessage> & Pick<ChatMessage, 'role'>) {
  return mount(AiChatMessage, {
    props: {
      message: { id: 'm1', content: '', timestamp: 1, ...message } as ChatMessage,
    },
  })
}

describe('interceptor draft actions', () => {
  it('keeps Send and Edit hidden while the reviewer is thinking', async () => {
    const wrapper = render({ role: 'user', content: 'Sample question', draft: true })
    await wrapper.setProps({ interceptorStreaming: true })
    expect(wrapper.find('.abele-chat-msg__draft-actions').exists()).toBe(false)
    await wrapper.setProps({ interceptorStreaming: false })
    expect(wrapper.findAll('.abele-chat-msg__draft-actions button').map((b) => b.text())).toEqual([
      'Send',
      'Edit',
    ])
    wrapper.unmount()
  })

  it('never offers draft actions for a reply-only message, pending or answered', async () => {
    const wrapper = render({
      role: 'user',
      content: 'Sample question',
      interceptorCollapsed: false,
    })
    await wrapper.setProps({ interceptorStreaming: true })
    expect(wrapper.find('.abele-chat-msg__draft-actions').exists()).toBe(false)
    await wrapper.setProps({
      interceptorStreaming: false,
      message: {
        id: 'sample-user',
        role: 'user',
        content: 'Sample question',
        timestamp: 1,
        interceptorChat: [
          { id: 'sample-review', role: 'assistant', content: 'Sample review', timestamp: 2 },
        ],
      },
    })
    expect(wrapper.find('.abele-chat-msg__draft-actions').exists()).toBe(false)
    wrapper.unmount()
  })
})

it.each(['write', 'node_write', 'node_edit', 'node_rm'])(
  '%s uses the shared diff card for creates, edits and removals',
  async (toolName) => {
    for (const diff of [
      { old: '', new: 'added\n' },
      { old: 'old\n', new: 'new\n' },
      { old: 'removed\n', new: '' },
    ]) {
      const wrapper = render({
        role: 'tool-call',
        toolName,
        toolParams: { path: 'sample.ts' },
        toolStatus: 'approved',
        toolDiff: diff,
      })
      await wrapper.setProps({ compactToolDetails: true })
      expect(wrapper.getComponent(Diff).props()).toMatchObject({
        textLeft: diff.old,
        textRight: diff.new,
        path: 'sample.ts',
      })
      expect(wrapper.get('[role="link"]').text()).toBe('sample.ts')
      expect(wrapper.find('[data-find-part="params"]').exists()).toBe(false)
      wrapper.unmount()
    }
  }
)

describe('tool row content', () => {
  it('searches the readable tool name shown in the row', () => {
    const parts = searchableParts({
      id: 'sample',
      role: 'tool-call',
      content: '',
      timestamp: 0,
      toolName: 'mcp__abele_debugger__debug_status',
    })
    expect(parts.find((part) => part.part === 'tool')?.text).toBe('Debugger: status')
  })
  it('keeps the readable name and status above the node result', () => {
    const wrapper = mount(AiChatMessage, {
      props: {
        message: {
          id: 'sample',
          role: 'tool-call',
          content: '',
          timestamp: 0,
          toolName: 'mcp__abele_debugger__debug_status',
          toolStatus: 'rejected',
        },
      },
      slots: { 'tool-note': 'Sample result' },
    })
    expect(wrapper.get('.abele-chat-msg__tool-name').text()).toBe('Debugger: status')
    expect(wrapper.get('.abele-chat-msg__tool-line').text()).not.toContain('Sample result')
    expect(wrapper.get('.abele-chat-msg__tool-output').text()).toBe('Sample result')
    wrapper.unmount()
  })

  it('shows JSON result fields as readable text in details', async () => {
    const wrapper = render({
      role: 'tool-call',
      toolName: 'sample_status',
      toolResult:
        '{"execution":"running","debug_session_id":"sample-session","count":0,"ready":false}',
    })
    await wrapper.get('.abele-chat-msg__icon').trigger('click')
    const result = wrapper.get('[data-find-part="result"]').text()
    expect(result).toContain('Execution: running')
    expect(result).toContain('Debug session id: sample-session')
    expect(result).toContain('Count: 0')
    expect(result).toContain('Ready: false')
    expect(result).not.toContain('{')
    wrapper.unmount()
  })
})

describe('a failed tool call', () => {
  it('puts the badge in the same line as the tool name and its target', () => {
    const wrapper = render({
      role: 'tool-call',
      toolName: 'edit',
      toolStatus: 'rejected',
      content: 'Notes/English Study Test/English study system.md',
    })

    const line = wrapper.find('.abele-chat-msg__tool-line')
    expect(line.exists()).toBe(true)
    // The badge shares the line with a path that can be arbitrarily long — which is the whole
    // reason it has to refuse to be squeezed.
    expect(line.find('.abele-chat-msg__tool-err-badge').text()).toBe('failed')
  })

  it('says nothing about failure while the call is still standing', () => {
    const wrapper = render({ role: 'tool-call', toolName: 'edit', toolStatus: 'approved' })

    expect(wrapper.find('.abele-chat-msg__tool-err-badge').exists()).toBe(false)
  })
})

describe('a stopped tool call', () => {
  it.each([
    ['interrupted', 'interrupted'],
    ['not-run', 'not run'],
  ] as const)('labels %s without a spinner or fake result', (toolExecution, label) => {
    const wrapper = render({
      role: 'tool-call',
      toolName: 'sample_read',
      toolStatus: 'rejected',
      toolExecution,
    })
    expect(wrapper.find('.abele-chat-msg__tool-err-badge').text()).toBe(label)
    expect(wrapper.find('.abele-chat-msg__tool-spinner').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('unavailable')
    wrapper.unmount()
  })
})

describe('the icon beside a message', () => {
  // The alignment and the per-role offsets are written as `.abele-chat-msg_<role> >
  // .abele-chat-msg__icon`. A child selector stops matching the moment the icon gains a
  // wrapper, and the role class has to be on the element the icon hangs off.
  it('hangs directly off a tool call row', () => {
    const wrapper = render({ role: 'tool-call', content: 'text', toolName: 'edit' })
    const row = wrapper.element as HTMLElement

    expect(row.classList.contains('abele-chat-msg_tool-call')).toBe(true)
    expect(row.querySelector('.abele-chat-msg__icon')?.parentElement).toBe(row)
  })

  // A question and an answer have no icon beside them: their actions and their time sit on a
  // line under the words, which the branch rules also find as a direct child.
  it.each([
    ['user', 'abele-chat-msg_user'],
    ['assistant', 'abele-chat-msg_assistant'],
  ])('a %s row carries its actions on a line under the words', (role, roleClass) => {
    const wrapper = render({ role: role as ChatMessage['role'], content: 'text' })
    const row = wrapper.element as HTMLElement

    expect(row.classList.contains(roleClass)).toBe(true)
    expect(row.querySelector('.abele-chat-msg__bar')?.parentElement).toBe(row)
    expect(row.querySelector(':scope > .abele-chat-msg__icon')).toBeNull()
  })
})

describe('a screenshot the agent took', () => {
  it('is shown under the tool call, so the person sees what the agent saw', () => {
    const app = useVault([
      { path: 'Attachments/Screenshot Feed 2026-09-05 12-00-00.png', content: '' },
    ])
    ;(
      app.vault as unknown as { getResourcePath: (f: { path: string }) => string }
    ).getResourcePath = (f) => `app://vault/${f.path}?1`

    const wrapper = render({
      role: 'tool-call',
      toolName: 'screenshot',
      toolStatus: 'approved',
      toolResult: 'Screenshot saved: Attachments/Screenshot Feed 2026-09-05 12-00-00.png',
    })

    expect(wrapper.find('.abele-chat-msg__image-preview').attributes('src')).toBe(
      'app://vault/Attachments/Screenshot Feed 2026-09-05 12-00-00.png?1'
    )
  })
})

describe('a map tool that answered', () => {
  it('draws the map under the call, from what the tool handed back', async () => {
    const wrapper = render({
      role: 'tool-call',
      toolName: 'route',
      toolStatus: 'approved',
      toolResult: '**Drive** — 8.3 km',
      toolMap: { points: [{ lat: 56.9496, lon: 24.1052, label: 'Rīgas Doms' }] },
    })
    await flushPromises()

    expect(wrapper.find('.abele-chat-msg__map').exists()).toBe(true)
    expect(wrapper.find('.abele-map').exists()).toBe(true)
    const config = renderMap.mock.calls[0]?.[1] as unknown as {
      points: Array<{ label?: string }>
      interactive: boolean
    }
    expect(config.points[0].label).toBe('Rīgas Doms')
    // The answer can be explored in place: nearby houses and establishments are clickable.
    expect(config.interactive).toBe(true)
  })

  it('shows a useful error instead of leaving an unhandled blank map', async () => {
    renderMap.mockRejectedValueOnce(new Error('WebGL is unavailable'))
    const wrapper = render({
      role: 'tool-call',
      toolName: 'route',
      toolStatus: 'approved',
      toolMap: { points: [{ lat: 56.9496, lon: 24.1052 }] },
    })
    await flushPromises()

    expect(wrapper.find('.abele-map-error').text()).toContain('WebGL is unavailable')
  })

  it('draws nothing for a call that carried no map', () => {
    const wrapper = render({ role: 'tool-call', toolName: 'read', toolStatus: 'approved' })

    expect(wrapper.find('.abele-map').exists()).toBe(false)
  })
})

describe('the actions a message opens from its icon', () => {
  // The icon sits beside the first line of a message. Its actions used to open below the whole
  // message, so on a long answer the icon was tapped at the top and Retry appeared a screen
  // further down. They open at the top of the body now, beside the icon that opened them.
  it('open at the top of the message, before its text', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join('\n\n')
    const wrapper = render({ role: 'assistant', content: long, thinking: 'hmm' })

    await wrapper.find('.abele-chat-msg__icon').trigger('click')

    const body = wrapper.find('.abele-chat-msg__body').element
    const details = body.querySelector('.abele-chat-msg__details')
    expect(details).not.toBeNull()
    expect(body.firstElementChild).toBe(details)
  })

  it('put the buttons first, above the params and the result, which can be long', async () => {
    const wrapper = render({
      role: 'tool-call',
      toolName: 'read',
      toolParams: { path: 'a.md' },
      toolResult: 'x'.repeat(2000),
      toolStatus: 'approved',
    })

    await wrapper.find('.abele-chat-msg__icon').trigger('click')

    const details = wrapper.find('.abele-chat-msg__details').element
    const retry = details.querySelector('button[aria-label="Retry"]')
    const params = details.querySelector('pre')
    expect(retry).toBeTruthy()
    expect(params).not.toBeNull()
    expect(retry!.compareDocumentPosition(params!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('still emit retry', async () => {
    const wrapper = render({ role: 'assistant', content: 'answer' })
    await wrapper.find('.abele-chat-msg__icon').trigger('click')
    const retry = wrapper.findAll('button').find((w) => w.attributes('aria-label') === 'Retry')
    await retry!.trigger('click')
    expect(wrapper.emitted('retry-message')?.[0]).toEqual(['m1'])
  })
})

describe('putting a message into a note', () => {
  it.each(['user', 'assistant'] as const)(
    'is offered on a %s message, beside Retry',
    async (role) => {
      const wrapper = render({ role, content: 'text' })
      await wrapper.find('.abele-chat-msg__icon').trigger('click')

      const action = wrapper
        .findAll('button')
        .find((w) => w.attributes('aria-label') === 'Insert into note')
      expect(action).toBeTruthy()
      await action!.trigger('click')
      expect(wrapper.emitted('insert-into-note')?.[0]).toEqual(['m1'])
    }
  )

  it('is not offered on a tool call', async () => {
    const wrapper = render({ role: 'tool-call', toolName: 'read' })
    await wrapper.find('.abele-chat-msg__icon').trigger('click')

    expect(wrapper.text()).not.toContain('Insert into note')
  })
})

describe('a chat attached to a message', () => {
  // A chat file opened in a leaf is taken out of it again and moved to the sidebar
  // (`main.ts`, active-leaf-change). Opened in the leaf that held the note, that leaf is the
  // one detached, and the note goes with it — which is what the person saw.
  it('opens in the sidebar and leaves the note where it was', async () => {
    const app = useVault([{ path: 'AI/Chats/Trip.abchat', content: '{}' }])
    const getLeaf = vi.fn(() => ({ openFile: vi.fn() }))
    ;(app as unknown as { workspace: unknown }).workspace = { getLeaf }
    const { ChatService } = await import('@/ai/ChatService')
    const { CommentService } = await import('@/ai/CommentService')
    const service = ChatService.getInstance()
    const opened = vi.spyOn(service, 'openChatFile').mockResolvedValue()
    vi.spyOn(service, 'revealSidebar').mockResolvedValue()
    vi.spyOn(CommentService.getInstance(), 'isCommentFile').mockReturnValue(false)

    const wrapper = render({
      role: 'user',
      content: 'what did we settle on?',
      attachments: ['AI/Chats/Trip.abchat'],
    })
    await wrapper.find('.abele-chat-msg__attachment-chip').trigger('click')
    await flushPromises()

    expect(opened).toHaveBeenCalledWith(app.vault.getAbstractFileByPath('AI/Chats/Trip.abchat'))
    expect(getLeaf).not.toHaveBeenCalled()
  })

  it('a note attached the same way still opens in the editor', async () => {
    const app = useVault([{ path: 'Plans.md', content: '' }])
    const openFile = vi.fn()
    ;(app as unknown as { workspace: unknown }).workspace = { getLeaf: () => ({ openFile }) }

    const wrapper = render({ role: 'user', content: 'see', attachments: ['Plans.md'] })
    await wrapper.find('.abele-chat-msg__attachment-chip').trigger('click')
    await flushPromises()

    expect(openFile).toHaveBeenCalledWith(app.vault.getAbstractFileByPath('Plans.md'))
  })
})

describe('comments on an answer', () => {
  const answer = 'Take the night train.'
  const settle = flushPromises

  // The comment's file and session are `CommentService`'s business, tested with it; here it
  // answers for one comment that is loaded and has three messages in it.
  beforeEach(async () => {
    const { CommentService } = await import('@/ai/CommentService')
    const service = CommentService.getInstance()
    vi.spyOn(service, 'touch').mockImplementation(() => {})
    vi.spyOn(service, 'isMissing').mockReturnValue(false)
    vi.spyOn(service, 'get').mockReturnValue({ state: 'idle', open: false, messages: 3 })
  })

  function renderAnswer(props: Record<string, unknown> = {}) {
    return mount(AiChatMessage, {
      attachTo: document.body,
      props: {
        message: { id: 'm1', role: 'assistant', content: answer, timestamp: 1 } as ChatMessage,
        canComment: true,
        ...props,
      },
    })
  }

  function select(wrapper: ReturnType<typeof renderAnswer>, words: string) {
    const text = wrapper.find('.abele-markdown').element.firstChild as Text
    const at = text.textContent!.indexOf(words)
    const range = document.createRange()
    range.setStart(text, at)
    range.setEnd(text, at + words.length)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }

  async function askHere(wrapper: ReturnType<typeof renderAnswer>) {
    await wrapper.find('.abele-chat-msg__icon').trigger('pointerdown')
    await wrapper.find('.abele-chat-msg__icon').trigger('click')
    const action = wrapper.findAll('button').find((a) => a.attributes('aria-label') === 'Ask here')!
    await action.trigger('pointerdown')
    await action.trigger('click')
  }

  it('marks the passage and puts the comment’s icon after it', async () => {
    const wrapper = renderAnswer({
      comments: [{ id: 'c1', message: 'm1', quote: 'night train', start: 9 }],
    })
    await settle()

    expect(wrapper.find('.abele-comment__quote').text()).toBe('night train')
    expect(wrapper.find('.abele-comment-marker').attributes('data-comment-ids')).toBe('c1')
    wrapper.unmount()
  })

  it('opens the comment from its icon', async () => {
    const { CommentService } = await import('@/ai/CommentService')
    const openFrom = vi.spyOn(CommentService.getInstance(), 'openFrom').mockImplementation(() => {})
    const wrapper = renderAnswer({
      comments: [{ id: 'c1', message: 'm1', quote: 'night train', start: 9 }],
    })
    await settle()
    ;(wrapper.find('.abele-comment-marker').element as HTMLElement).click()

    expect(openFrom).toHaveBeenCalledWith(['c1'])
    wrapper.unmount()
  })

  it('asks about the selected words, wherever they are in the answer', async () => {
    const wrapper = renderAnswer()
    await settle()
    select(wrapper, 'night')

    await askHere(wrapper)

    expect(wrapper.emitted('ask-here')?.[0]).toEqual(['m1', 'night', 9])
    wrapper.unmount()
  })

  it('asks about the whole answer when nothing is selected', async () => {
    const wrapper = renderAnswer()
    await settle()
    document.getSelection()!.removeAllRanges()

    await askHere(wrapper)

    expect(wrapper.emitted('ask-here')?.[0]).toEqual(['m1', undefined, undefined])
    wrapper.unmount()
  })

  it('offers "Ask here" in the menu of a selection', async () => {
    const obsidian = await import('obsidian')
    const shown = vi
      .spyOn(obsidian.Menu.prototype, 'showAtMouseEvent')
      .mockImplementation(function (this: InstanceType<typeof obsidian.Menu>) {
        return this
      })
    const wrapper = renderAnswer()
    await settle()
    select(wrapper, 'train')

    await wrapper.find('.abele-markdown').trigger('contextmenu')
    const menu = shown.mock.contexts[0] as InstanceType<typeof obsidian.Menu>
    menu.items.find((item) => item.title === 'Ask here')!.handler!()

    expect(wrapper.emitted('ask-here')?.[0]).toEqual(['m1', 'train', 15])
    wrapper.unmount()
  })

  it('is offered on the person’s own words too, and marks them the same way', async () => {
    const own = mount(AiChatMessage, {
      attachTo: document.body,
      props: {
        message: { id: 'u', role: 'user', content: 'How about Riga?', timestamp: 1 } as ChatMessage,
        canComment: true,
        comments: [{ id: 'c1', message: 'u', quote: 'Riga', start: 10 }],
      },
    })
    await settle()
    expect(own.find('.abele-comment__quote').text()).toBe('Riga')

    document.getSelection()!.removeAllRanges()
    await askHere(own as never)
    expect(own.emitted('ask-here')?.[0]).toEqual(['u', undefined, undefined])
    own.unmount()
  })

  it('is not offered where a comment cannot be kept', async () => {
    const unsaved = renderAnswer({ canComment: false })
    await unsaved.find('.abele-chat-msg__icon').trigger('click')
    expect(unsaved.text()).not.toContain('Ask here')
    unsaved.unmount()
  })
})

describe('rewinding from a user message', () => {
  const actions = (props: Record<string, unknown>) => {
    const wrapper = mount(AiChatMessage, {
      props: {
        message: { id: 'u1', role: 'user', content: 'do it', timestamp: 1 } as ChatMessage,
        ...props,
      },
    })
    return wrapper
  }

  it('offers "Rewind" where the chat keeps a log, and "Undo changes" when the turn changed files', async () => {
    const wrapper = actions({ canRewind: true, changedFiles: true })
    await wrapper.find('.abele-chat-msg__icon').trigger('click')
    const menu = await actionMenu(wrapper)
    const labels = menu.items.map((item) => item.title)
    expect(labels).toContain('Rewind')
    expect(labels).toContain('Undo changes')

    menu.items.find((item) => item.title === 'Rewind')!.handler!()
    menu.items.find((item) => item.title === 'Undo changes')!.handler!()
    expect(wrapper.emitted('rewind')).toEqual([
      ['u1', 'since'],
      ['u1', 'turn'],
    ])
  })

  it('offers no undo for a turn that changed nothing, and nothing at all without a log', async () => {
    const quiet = actions({ canRewind: true, changedFiles: false })
    await quiet.find('.abele-chat-msg__icon').trigger('click')
    const labels = (await actionMenu(quiet)).items.map((item) => item.title)
    expect(labels).toContain('Rewind')
    expect(labels).not.toContain('Undo changes')

    const none = actions({})
    await none.find('.abele-chat-msg__icon').trigger('click')
    expect((await actionMenu(none)).items.map((item) => item.title)).not.toContain('Rewind')
  })
})

it('shows file wakes as a compact divider with full paths in the details', async () => {
  const wrapper = render({
    role: 'system',
    sessionMark: {
      kind: 'notice',
      text: 'File triggers',
      fileWake: {
        changes: [
          { kind: 'renamed', path: 'Notes/new.md', oldPath: 'Notes/old.md' },
          { kind: 'deleted', path: 'Archive/sample.md' },
        ],
        additional: { modified: 3 },
      },
    },
  })
  await flushPromises()
  const label = wrapper.get('.abele-session-mark__label')
  expect(label.text()).toContain('new.md (renamed) and 4 more')
  expect(label.text()).not.toContain('Notes/')
  expect(label.attributes('aria-label')).toContain('Notes/old.md → Notes/new.md')
  await label.trigger('click')
  expect(wrapper.get('.abele-session-mark__summary').text()).toContain('Notes/old.md')
  expect(wrapper.get('.abele-session-mark__summary').text()).toContain('Archive/sample.md')
  wrapper.unmount()
})

it.each([
  ['modified', 'note.md'],
  ['created', 'note.md (created)'],
  ['deleted', 'note.md (deleted)'],
] as const)('shows a single %s file by basename', async (kind, expected) => {
  const wrapper = render({
    role: 'system',
    sessionMark: { kind: 'notice', fileWake: { changes: [{ kind, path: 'Folder/note.md' }] } },
  })
  await flushPromises()
  const label = wrapper.get('.abele-session-mark__label')
  expect(label.text()).toBe(expected)
  expect(label.attributes('aria-label')).toContain('Folder/note.md')
  wrapper.unmount()
})
