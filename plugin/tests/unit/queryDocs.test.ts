/**
 * The reference an agent reads about the plugin it is working inside.
 *
 * Two things are being guarded. One is the shape: the whole point of splitting it into sections
 * and topics is that an agent can pay for one answer instead of the whole document, which only
 * holds while every section really does have a summary and named topics. The other is that the
 * reference keeps up — a tool nobody documented is a tool an agent will use by guesswork.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { DOCS, tableOfContents, readSection, readTopic, searchDocs } from '@/docs'
import { parseYaml } from 'obsidian'
import { parseGalleryHeader } from '@/helpers/galleryUtils'
import { parseMapBlock } from '@/helpers/mapConfig'
import { createQueryDocsTool } from '@/ai/tools/QueryDocsTool'
import { getSectionToolRegistry, getToolRegistry } from '@/ai/tools'
import { DEFAULT_GITHUB_SETTINGS } from '@/github/settings'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

const ask = async (params: Record<string, unknown> = {}) => {
  const result = await createQueryDocsTool().execute('call-1', params)
  return (result.content[0] as { text: string }).text
}

describe('how the reference is put together', () => {
  it('gives every section a title and a paragraph saying what is in it', () => {
    for (const section of DOCS) {
      expect(section.title, section.id).toBeTruthy()
      expect(section.summary.length, section.id).toBeGreaterThan(40)
    }
  })

  it('gives every section topics to drill into', () => {
    for (const section of DOCS) {
      expect(section.topics.length, section.id).toBeGreaterThan(1)
    }
  })

  it('gives every topic an id nothing else in its section shares', () => {
    for (const section of DOCS) {
      const ids = section.topics.map((topic) => topic.id)
      expect(new Set(ids).size, section.id).toBe(ids.length)
      expect(ids.every(Boolean), section.id).toBe(true)
    }
  })

  it('leaves no topic empty', () => {
    for (const section of DOCS) {
      for (const topic of section.topics) {
        expect(topic.text.length, `${section.id}/${topic.id}`).toBeGreaterThan(20)
      }
    }
  })

  // A second `# ` heading is not a topic: its text is swallowed by the topic before it, and no
  // table of contents names it.
  it('hides no part of a section under a second title', () => {
    for (const section of DOCS) {
      const texts = [section.summary, ...section.topics.map((topic) => topic.text)]
      const prose = texts.join('\n').replace(/^(\s*)(`{3,}|~{3,}).*\n[\s\S]*?^\1\2.*$/gm, '')
      expect(prose.match(/^# .+$/gm), section.id).toBeNull()
    }
  })

  it('puts what every vault has before the rare records of one device', () => {
    const topics = DOCS.find((section) => section.id === 'vault')!.topics.map((topic) => topic.id)
    const common = ['tasks', 'any-note-description-and-cover', 'logs', 'journals', 'chats']
    const rare = ['chat-compaction', 'node-sessions-device-local', 'token-connection-registry']
    const last = Math.max(...common.map((id) => topics.indexOf(id)))
    for (const id of [...common, ...rare]) expect(topics, id).toContain(id)
    for (const id of rare) expect(topics.indexOf(id), id).toBeGreaterThan(last)
  })
})

/**
 * Everything a note draws, an agent can put in a reply — but only if it knows the block. The
 * `display` section is where it learns them, one topic per block with an example; these hold
 * each example to the parser that will read it, so a block renamed or reshaped in the code
 * cannot leave agents copying one that no longer draws.
 */
describe('what a reply can show', () => {
  const display = () => DOCS.find((s) => s.id === 'display')!
  const topic = (id: string) => display().topics.find((t) => t.id === id)?.text ?? ''
  const example = (id: string, lang: string) => {
    const found = new RegExp('```' + lang + '\\n([\\s\\S]*?)\\n```').exec(topic(id))
    if (!found) throw new Error(`no ${lang} example in display/${id}`)
    return found[1]
  }

  it('is named in the description the agent sees, so it is found without guessing', () => {
    expect(createQueryDocsTool().description).toContain('`display`')
  })

  it('has a gallery an agent can copy', () => {
    const block = example('galleries', 'markdown').split('\n')
    expect(parseGalleryHeader(block[0])).not.toBeNull()
    expect(block.length).toBeGreaterThan(2)
  })

  it('has a chart the chart block reads', () => {
    const config = parseYaml(example('charts', 'abele-chart')) as { series?: unknown[] }
    expect(config.series?.length).toBeGreaterThan(0)
  })

  it('has a map the map block reads', () => {
    expect(parseMapBlock(example('maps', 'abele-map'))).not.toHaveProperty('error')
  })

  it('has a diagram', () => {
    expect(example('diagrams', 'mermaid')).toMatch(/^graph /)
  })

  it('names every colour a highlight can be', async () => {
    const { HIGHLIGHT_COLORS } = await import('@/editor/HighlightPlugin')
    for (const colour of HIGHLIGHT_COLORS) expect(topic('coloured-highlights')).toContain(colour)
  })

  it('names the script view factories that exist', async () => {
    const { Markdown } = await import('@/scripting/view/components')
    for (const name of ['gallery', 'chart', 'mermaid', 'map'] as const) {
      expect(typeof Markdown[name]).toBe('function')
      expect(topic('in-a-script-view')).toContain(`Markdown.${name}(`)
    }
  })
})

describe('asking for nothing', () => {
  it('answers with the sections, which is the way in', async () => {
    const text = await ask()

    for (const section of DOCS) expect(text).toContain(section.id)
  })

  /** The list is the cheap thing to read; putting the prose in it would defeat the point. */
  it('does not hand over the whole reference', async () => {
    const whole = DOCS.map((s) => s.topics.map((t) => t.text).join('')).join('').length

    expect((await ask()).length).toBeLessThan(whole / 4)
  })
})

describe('asking for a section', () => {
  it('answers with what it is about and what is in it', async () => {
    const text = await ask({ section: 'vault' })

    expect(text).toContain('Vault data')
    expect(text).toContain('tasks')
    expect(text).toContain('transactions')
  })

  it('answers an unknown one with the sections there are', async () => {
    const text = await ask({ section: 'finances' })

    expect(text).toContain('No section "finances"')
    expect(text).toContain('vault')
  })
})

describe('asking for a topic', () => {
  it('answers with the prose', async () => {
    const text = await ask({ section: 'vault', topic: 'tasks' })

    expect(text).toContain('type: task')
    expect(text).toContain('completed')
  })

  /** Asking for a topic that is not there is asking what the topics are. */
  it('answers an unknown one with the section it looked in', async () => {
    const text = await ask({ section: 'vault', topic: 'invoices' })

    expect(text).toContain('No topic "invoices"')
    expect(text).toContain('tasks')
  })
})

describe('searching', () => {
  it('says which topics mention a thing, rather than quoting them', async () => {
    const text = await ask({ query: 'delegate' })

    expect(text).toContain('agent / delegation')
    expect(text.length).toBeLessThan(1000)
  })

  it('matches whole words, so a search is not swamped by near misses', () => {
    expect(searchDocs('due')).toContain('vault / tasks')
  })

  it('says so plainly when nothing matches', () => {
    expect(searchDocs('kubernetes')).toContain('Nothing in the reference')
  })
})

/**
 * The rule that keeps the reference honest. A new tool is a new thing an agent can do, and an
 * undocumented one gets used by guesswork — so adding a tool means naming it in `tools.md`.
 */
describe('coverage of what an agent can actually do', () => {
  beforeEach(() => {
    useVault([])
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
    // On, so the tools it adds are registered and have to be documented too.
    AbeleConfig.getInstance().github = { ...DEFAULT_GITHUB_SETTINGS, enabled: true }
  })

  afterEach(() => {
    AbeleConfig.getInstance().github = { ...DEFAULT_GITHUB_SETTINGS }
  })

  it('names every registered tool somewhere in the reference', () => {
    const text = DOCS.map((s) => s.topics.map((t) => t.text).join('\n')).join('\n')
    // A script's own tool is named after the script, so there is nothing general to document.
    const documented = getToolRegistry()
      .map((tool) => tool.name)
      .filter((name) => !name.startsWith('script_') || name === 'script_api_docs')
      // An MCP server's tools are named by the server; the reference documents the pattern.
      .filter((name) => !name.startsWith('mcp_'))

    const missing = documented.filter((name) => !text.includes(name))

    expect(missing).toEqual([])
  })

  it('names every section an agent can open', () => {
    const text = DOCS.map((s) => s.topics.map((t) => t.text).join('\n')).join('\n')
    const missing = getSectionToolRegistry()
      .map((tool) => tool.name)
      .filter((name) => !text.includes(name))

    expect(missing).toEqual([])
  })

  it('explains how the tools of an MCP server are named', () => {
    const text = DOCS.map((s) => s.topics.map((t) => t.text).join('\n')).join('\n')

    expect(text).toContain('mcp_<server>_<tool>')
  })
})

describe('reaching it at all', () => {
  /** A reference behind a switch nobody has flicked is a reference that goes unread. */
  it('is available to every agent rather than waiting to be switched on', async () => {
    const { CORE_TOOLS } = await import('@/ai/types')

    expect(CORE_TOOLS.has('query_docs')).toBe(true)
  })
})

describe('the pieces used directly', () => {
  it('reads a section and a topic by id', () => {
    expect(readSection('scripts')).toContain('Scripts')
    expect(readTopic('scripts', 'the-header')).toContain('@name')
  })

  it('answers with nothing for what does not exist', () => {
    expect(readSection('nope')).toBeNull()
    expect(readTopic('scripts', 'nope')).toBeNull()
  })

  it('opens with the sections when asked for the contents', () => {
    expect(tableOfContents()).toContain('overview')
  })
})

/**
 * Comments are a thing an agent meets in the middle of a note — a marker it must not touch and
 * a file it must not go looking for — so the reference has to say both before it meets one.
 */
describe('what an agent is told about comments', () => {
  it('gives comments a topic of their own in the vault section', () => {
    const text = readTopic('vault', 'comments')

    expect(text).toContain('%%c:')
    expect(text).toContain('AI/Comments')
    expect(text).toContain('.abchat')
  })

  it('warns the marker off being written or moved by hand', () => {
    expect(readTopic('vault', 'comments')).toContain('Never write, move or edit a marker')
  })

  it('says the quoted passage is kept in the chat file, not in the note', () => {
    expect(readTopic('vault', 'comments')).toContain('anchor.quote')
  })

  it('tells the chats topic that a comment is a chat and can become a full one', () => {
    const text = readTopic('agent', 'chats')

    expect(text).toContain('comment chat')
    expect(text).toContain('commentAgentId')
  })

  it('names the tool that edits a commented passage among the file tools', () => {
    expect(readTopic('tools', 'files')).toContain('edit_selection')
  })
})

/**
 * An agent pointing the person at lines of a note has to know the link exists and where its
 * numbers come from — a link counted by eye lands a few lines off, frontmatter being the usual
 * reason.
 */
describe('what an agent is told about links to lines', () => {
  it('shows the link forms in the vault section, with where the numbers come from', () => {
    const text = readTopic('vault', 'links-to-lines') ?? ''

    expect(text).toContain('[[Projects/Budget#L12-L18|')
    expect(text).toContain('(Projects/Budget.md#L12-L18)')
    expect(text).toContain('`read` numbers them')
    expect(text).toContain('frontmatter')
  })

  it('says under the file tools that read numbers lines, and that the numbers are not text', () => {
    const text = readTopic('tools', 'files') ?? ''
    expect(text).toContain('`read` numbers every line')
    expect(text).toContain('`line_numbers: false`')
    expect(text).toContain('never copy them into `edit`')
  })

  it('is found by searching for it', () => {
    expect(searchDocs('link to lines')).toContain('links-to-lines')
  })
})

/** An agent asked to change a tool description must know an equal-to-default one is dropped. */
describe('what an agent is told about tool descriptions', () => {
  it('says the settings hold overrides only, and how to go back to the default', () => {
    const settings = DOCS.find((s) => s.id === 'settings')!
    const text = settings.topics.map((t) => t.text).join('\n')
    expect(text).toContain('`toolDescriptions`\nholds overrides only')
    expect(text).toContain('remove the entry')
  })
})
