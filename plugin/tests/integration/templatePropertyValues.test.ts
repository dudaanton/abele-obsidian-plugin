/** A value typed for a template's property reads back from the note as it was typed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { load } from 'js-yaml'
import { TemplateService } from '@/templates/TemplateService'
import { templateHarness } from '../helpers/templateHarness'

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

async function written(value: string, property = '{{topic}}') {
  const env = templateHarness()
  const template = await env.template('Body', { target_name: 'made', template_for_topic: property })
  const file = await new TemplateService().createNoteFromTemplate(
    template,
    new Map([['topic', value]])
  )
  return (await env.app.vault.read(file)).split('\n---\n')[0].replace('---\n', '')
}
const readBack = async (value: string) => (load(await written(value)) as { topic: unknown }).topic

describe('text entered for a property', () => {
  it.each([
    'Fix #12',
    '#12',
    '@sample',
    '*sample',
    '&sample',
    '&sample text',
    '!sample',
    '- sample',
    '% sample',
    '> sample',
    '{sample}',
    '[draft] Sample',
    '[[Fix #12]]',
    '"Sample" said',
    'back\\slash # and "quotes"',
    'two\nlines',
    'has: colon',
    ' spaced ',
    '007',
    '1.50',
    '12345678901234567890',
    '+5',
    '0x1F',
    '1e5',
    '.inf',
  ])('%j', async (value) => {
    expect(await readBack(value)).toBe(value)
  })
})

describe('what is still written bare', () => {
  it.each([
    'Sample text',
    '12',
    '-3',
    '1.5',
    'true',
    '2028-03-01',
    '[one, two]',
    '[[Sample note]]',
    '',
    'null',
  ])('%j', async (value) => {
    expect(await written(value)).toBe(`topic: ${value}`)
  })

  it('a value the template quotes itself', async () => {
    expect(await written('Fix #12', '"{{topic}}"')).toBe('topic: "Fix #12"')
  })
})
