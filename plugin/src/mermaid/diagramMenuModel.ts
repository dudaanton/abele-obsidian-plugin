export function diagramMenuGroups(image: boolean, svg: boolean) {
  return [
    ...(image ? [['copyImage', 'saveImage', 'saveVault'] as const] : []),
    ...(svg ? [['copySvg', 'saveSvg'] as const] : []),
    ['copySource'] as const,
  ]
}

function safeStem(value: string): string {
  return Array.from(
    value
      .normalize('NFC')
      .replace(/[<>:"/\\|?*#^[\]\p{Cc}]/gu, '-')
      .replace(/^[. ]+|[. -]+$/g, '')
  )
    .slice(0, 60)
    .join('')
    .replace(/[. ]+$/g, '')
}

export function diagramFilename(title: string, sourcePath: string, extension: 'png' | 'svg') {
  const note = safeStem((sourcePath.split('/').pop() ?? '').replace(/\.md$/i, ''))
  const stem = safeStem(title) || (note ? note + ' diagram' : 'diagram')
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)
  return (reserved ? '_' : '') + stem + '.' + extension
}
