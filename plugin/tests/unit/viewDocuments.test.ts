import { expect, it } from 'vitest'
import { parseForESLint } from '@typescript-eslint/parser'

const sources = import.meta.glob<string>(
  [
    '../../src/{views,components,composables}/**/*.{vue,ts}',
    '../../src/{agents/openAgents,ai/discussionAnchor,node/openFiles,node/openNodeAgentSettings,comments/TextComments,editor/FootnotePlugin}.ts',
  ],
  {
    eager: true,
    query: '?raw',
    import: 'default',
  }
)

it('views use their own document and window', () => {
  const offenders: string[] = []
  expect(Object.keys(sources).length).toBeGreaterThan(100)
  for (const [file, source] of Object.entries(sources)) {
    const script = file.endsWith('.vue')
      ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
      : source
    if (!/\b(document|window)\s*\??\./.test(script)) continue
    const { scopeManager } = parseForESLint(script, { sourceType: 'module' })
    for (const { identifier } of scopeManager.globalScope.through) {
      if (identifier.name !== 'document' && identifier.name !== 'window') continue
      const rest = script.slice(identifier.range[1])
      if (/^\s*\??\./.test(rest)) offenders.push(file + ' ' + identifier.name + rest.split('\n')[0])
    }
  }
  expect([...new Set(offenders)]).toEqual([])
})

it('recognizes DOM objects from other windows without main window constructors', () => {
  const files = import.meta.glob<string>('../../src/**/*.{ts,vue}', {
    eager: true,
    query: '?raw',
    import: 'default',
  })
  const pattern =
    /^(?!\s*(?:\/\/|\*)).*\binstanceof\s+(?:HTML\w+|SVG\w+|Element|Node|Document|Window|\w*Event|Range)\b/m
  expect(Object.keys(files).filter((file) => pattern.test(files[file]))).toEqual([])
})
