import type { ChatMessage } from '@/ai/types'
import { chatImageSources } from '@/ai/chatImageSources'
import { toolFilePaths } from '@/ai/toolFiles'
import { parser } from '@lezer/markdown'
import { remoteViewerImage, type ViewerImage } from '@/helpers/viewerImage'
import type { PathTarget } from './NodePathModel'
import { isNodeImagePath } from './nodeImagePreview'
import { resolveNodeCodeLink } from './codeLinks'

/** Paths retain the target of their historical message, even after a worktree switch. */
export function nodeChatImages(
  segments: { messages: readonly ChatMessage[]; target?: PathTarget }[],
  root: (target: PathTarget) => string | undefined,
  read: (target: PathTarget, path: string) => Promise<Blob>,
  children: Record<string, ChatMessage[]> = {}
): ViewerImage[] {
  function* walk(messages: readonly ChatMessage[], depth = 0): Generator<ChatMessage> {
    for (const message of messages) {
      yield message
      if (depth < 12 && children[message.id]) yield* walk(children[message.id], depth + 1)
    }
  }
  const images = new Map<string, ViewerImage>()
  for (const segment of segments) {
    const target = segment.target
    for (const message of walk(segment.messages)) {
      if (message.draft) continue
      const paths = chatImageSources([message])
      const embedded = new Set(paths)
      if (message.role === 'tool-call' && message.toolStatus === 'approved')
        paths.push(...toolFilePaths(message))
      const content = message.content || ''
      if (content.includes('[') || content.includes('`'))
        parser.parse(content).iterate({
          enter(node) {
            if (node.name === 'InlineCode') {
              const path = content
                .slice(node.from, node.to)
                .replace(/^`+|`+$/g, '')
                .trim()
              if (isNodeImagePath(path)) paths.push(path)
              return false
            }
            if (node.name !== 'Link') return
            const url = node.node.getChild('URL')
            if (url) paths.push(message.content.slice(url.from, url.to).replace(/^<|>$/g, ''))
          },
        })
      for (const resource of paths) {
        if (/^https?:\/\//i.test(resource)) {
          if (embedded.has(resource) || isNodeImagePath(resource.split(/[?#]/)[0])) {
            const image = remoteViewerImage(resource)
            if (image) images.set(image.path, image)
          }
          continue
        }
        if (!target) continue
        const destination = resolveNodeCodeLink(resource, target, root(target))
        if (!destination || !isNodeImagePath(destination.path)) continue
        const path = destination.path
        const key = nodeImageKey(target, path)
        if (!images.has(key))
          images.set(key, {
            url: '',
            path,
            alt: path.split('/').pop() || path,
            type: 'node',
            load: () => read(target, path),
            key,
          })
      }
    }
  }
  return [...images.values()]
}

export const nodeImageKey = (target: PathTarget, path: string) =>
  JSON.stringify([
    target.registrationId,
    target.nodeId,
    target.projectId,
    target.kind,
    target.id,
    path,
  ])
