import type { TFile } from 'obsidian'
import { SCAN_MEDIA_EXTENSIONS } from '@/media/extensions'

interface NameNode {
  children: Map<string, NameNode>
  paths?: Set<string>
}

function decodeJsonEscapes(text: string): string {
  return text.replace(/\\(?:u[\da-fA-F]{4}|["\\/bfnrt])/g, (escape) => {
    // The match is a complete JSON escape (including individual surrogate code units).
    return JSON.parse('"' + escape + '"') as string
  })
}

function decodePercentEscapes(text: string): string {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  return text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
    const bytes = new Uint8Array(run.length / 3)
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16)
    // A bad byte must not hide valid escapes next to it.
    return decoder.decode(bytes)
  })
}

const nextTask = () => new Promise<void>((resolve) => window.setTimeout(resolve, 0))

/** Match literal mentions, including substrings and ambiguous names, only when parsing fails. */
export class BrokenMediaReferences {
  private index?: NameNode

  constructor(private readonly files: readonly TFile[]) {}

  private async buildIndex(): Promise<NameNode> {
    const root: NameNode = { children: new Map() }
    let started = performance.now()
    let indexed = 0
    for (const file of this.files) {
      if (SCAN_MEDIA_EXTENSIONS.includes(file.extension.toLowerCase())) {
        const name = file.path.slice(file.path.lastIndexOf('/') + 1)
        const stem = name.slice(0, -file.extension.length - 1)
        // A literal path or filename includes the stem too. Index it once for all three forms.
        const key = (stem || name).normalize('NFD')
        let node = root
        for (let i = 0; i < key.length; i++) {
          const char = key[i]
          let child = node.children.get(char)
          if (!child) node.children.set(char, (child = { children: new Map() }))
          node = child
        }
        node.paths ??= new Set()
        node.paths.add(file.path)
      }
      if (++indexed % 128 === 0 && performance.now() - started > 8) {
        await nextTask()
        started = performance.now()
      }
    }
    return root
  }

  async addMatches(text: string, paths: Set<string>): Promise<void> {
    const root = (this.index ??= await this.buildIndex())
    const unescaped = decodeJsonEscapes(text)
    const decoded = decodePercentEscapes(text)
    const variants = new Set(
      [text, unescaped, decoded, decodePercentEscapes(unescaped), decodeJsonEscapes(decoded)].map(
        (value) => value.normalize('NFD')
      )
    )
    const matched = new Set<NameNode>()
    let started = performance.now()
    for (const value of variants) {
      for (let start = 0; start < value.length; start++) {
        let node: NameNode | undefined = root
        for (let end = start; end < value.length; end++) {
          node = node.children.get(value[end])
          if (!node) break
          if (node.paths && !matched.has(node)) {
            for (const path of node.paths) paths.add(path)
            matched.add(node)
          }
        }
        if ((start + 1) % 512 === 0 && performance.now() - started > 8) {
          await nextTask()
          started = performance.now()
        }
      }
    }
  }
}
