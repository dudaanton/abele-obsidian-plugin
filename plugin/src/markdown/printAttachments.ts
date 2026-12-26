import { BOOK_EXTENSIONS } from '@/reader/viewType'

type ResolveAttachment = (link: string, sourcePath: string) => { name: string; path: string } | null

const generic = '.file-embed.mod-generic, .abele-external-embed_card'

export function embedLink(el: Element): string {
  return (el.getAttribute('src') ?? '').split('|', 1)[0].trim()
}

/** Render unsupported attachments as links after the print renderers have settled. */
export function printAttachmentLinks(
  root: HTMLElement,
  sourcePath: string,
  vaultName: string,
  resolve: ResolveAttachment
): void {
  for (const embed of Array.from(root.querySelectorAll<HTMLElement>('.internal-embed[src]'))) {
    if (!root.contains(embed)) continue
    const raw = embedLink(embed)
    if (!raw) continue
    const [path] = raw.split('#', 1)
    const format = /[.]([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase()
    const linkOnly =
      BOOK_EXTENSIONS.includes(format ?? '') ||
      /^(ppt|pptx|pptm|pps|ppsx|ppsm|odp)$/i.test(format ?? '')
    const empty = !embed.firstElementChild && !embed.textContent?.trim()
    const placeholder =
      embed.matches(generic) ||
      embed.querySelector(
        ':scope > .file-embed.mod-generic:not([src]), :scope > span:not([src]) > .abele-external-embed_card'
      )
    const failedPicture =
      embed.querySelector(
        ':scope > .abele-print-missing-image, :scope > span > .abele-external-embed_image > .abele-print-missing-image'
      ) && !embed.querySelector('img')
    if (!linkOnly && !empty && !placeholder && !failedPicture) continue
    const source = attachmentSource(root, embed, sourcePath, resolve)
    const file = resolve(path, source)
    const target = file ? file.path + raw.slice(path.length) : raw
    const link = root.ownerDocument.win.createEl('a')
    link.className = 'abele-print-attachment'
    link.href = `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(target)}`
    link.textContent = file?.name ?? (path.split('/').at(-1) || raw)
    embed.replaceWith(link)
  }
}

export function attachmentSource(
  root: HTMLElement,
  embed: HTMLElement,
  sourcePath: string,
  resolve: ResolveAttachment
): string {
  const ancestors: Element[] = []
  for (let parent = embed.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (parent.matches('.markdown-embed[src]')) ancestors.push(parent)
  }
  return ancestors.reverse().reduce((from, parent) => {
    const [link] = embedLink(parent).split('#', 1)
    return resolve(link, from)?.path ?? from
  }, sourcePath)
}
