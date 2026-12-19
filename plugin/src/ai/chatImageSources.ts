import type { ChatMessage } from './types'
import { parser } from '@lezer/markdown'
import { isArtifactImage, toolImage } from './chatArtifacts'

/** Image evidence from the current branch, independent of the mounted message window. */
export function chatImageSources(messages: readonly ChatMessage[]): string[] {
  const paths = new Set<string>()
  for (const message of messages) {
    if (message.draft) continue
    for (const path of message.attachments ?? []) if (isArtifactImage(path)) paths.add(path)
    const image = toolImage(message)
    if (image) paths.add(image.path)
    const text = message.content || ''
    if (!text.includes('![')) continue
    const embeds: { at: number; path: string }[] = []
    const code: { from: number; to: number }[] = []
    const tree = parser.parse(text)
    const definitions = new Map<string, string>()
    const labelKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()
    tree.iterate({
      enter(node) {
        if (node.name !== 'LinkReference') return
        const label = node.node.getChild('LinkLabel'),
          url = node.node.getChild('URL')
        if (label && url)
          definitions.set(
            labelKey(text.slice(label.from + 1, label.to - 1)),
            text.slice(url.from, url.to).replace(/^<|>$/g, '')
          )
      },
    })
    tree.iterate({
      enter(node) {
        if (['FencedCode', 'CodeBlock', 'InlineCode'].includes(node.name)) {
          code.push({ from: node.from, to: node.to })
          return false
        }
        if (node.name !== 'Image') return
        const url = node.node.getChild('URL')
        if (url)
          embeds.push({ at: node.from, path: text.slice(url.from, url.to).replace(/^<|>$/g, '') })
        else {
          const marks = node.node.getChildren('LinkMark'),
            label = node.node.getChild('LinkLabel')
          if (marks.length < 2) return
          const alt = text.slice(marks[0].to, marks[1].from)
          const key = label ? text.slice(label.from + 1, label.to - 1) || alt : alt
          const path = definitions.get(labelKey(key))
          if (path) embeds.push({ at: node.from, path })
        }
      },
    })
    for (const match of text.matchAll(/!\[\[([^\]\n]+)\]\]/g)) {
      if (
        !code.some(({ from, to }) => match.index >= from && match.index < to) &&
        (text.slice(0, match.index).match(/\\+$/)?.[0].length ?? 0) % 2 === 0
      )
        embeds.push({ at: match.index, path: match[1].split('|')[0].split('#')[0] })
    }
    for (const { path } of embeds.sort((a, b) => a.at - b.at)) paths.add(path)
  }
  return [...paths]
}
