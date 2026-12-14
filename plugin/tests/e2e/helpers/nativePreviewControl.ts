/** Only native controls outside the WebView can identify a preview. Never guess a Close target. */
export function nativePreviewClose(source: string): string[] | null {
  let webIndent: number | undefined
  const native: string[] = []
  for (const line of source.split('\n')) {
    const indent = line.search(/\S/)
    if (indent < 0) continue
    if (webIndent !== undefined && indent <= webIndent) webIndent = undefined
    if (/^\s*WebView\b/.test(line)) webIndent = indent
    if (webIndent === undefined) native.push(line)
  }
  // The paired native close/share controls distinguish the preview from an app's Close action.
  if (!native.some((line) => /\bButton\b.*label: 'Share'/.test(line))) return null
  const close = native.filter((line) => /\bButton\b.*label: 'Close'/.test(line))
  if (close.length !== 1) return null
  const frame = /\{\{([\d.]+), ([\d.]+)\}, \{([\d.]+), ([\d.]+)\}\}/.exec(close[0]!)
  if (!frame) return null
  const [, x, y, width, height] = frame.map(Number)
  if (!width || !height) return null
  return ['tap', String(x! + width / 2), String(y! + height / 2)]
}

/** A disposable input proves native tap focus without touching any fixture editor or its text. */
export function phoneFocusProbe(action: 'create' | 'check' | 'remove') {
  const id = 'abele-phone-boundary-focus'
  let field = document.getElementById(id) as HTMLTextAreaElement | null
  const keyboard = () =>
    Math.max(
      innerHeight - (visualViewport?.height ?? innerHeight),
      ...[document.documentElement, document.body].map(
        (el) => parseFloat(getComputedStyle(el).getPropertyValue('--keyboard-height')) || 0
      )
    )
  if (action === 'create') {
    field?.remove()
    field = document.createElement('textarea')
    field.id = id
    field.setAttribute('aria-label', 'Phone boundary focus probe')
    field.style.cssText =
      'position:fixed;left:40%;top:30%;width:80px;height:40px;z-index:2147483647;font-size:16px'
    document.body.append(field)
    const r = field.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }
  if (action === 'remove') {
    field?.blur()
    field?.remove()
    return { ready: keyboard() < 40 }
  }
  return { ready: !!field && document.activeElement === field && keyboard() > 80 }
}
