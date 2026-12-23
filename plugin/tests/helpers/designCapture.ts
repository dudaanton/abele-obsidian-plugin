import type { Box, DesignSnapshot, Level, MeasuredElement, RowMetrics } from './designLint'

export interface CaptureOptions {
  rowSelector?: string
  kindAttribute?: string
  levels?: Partial<Record<Level, string>>
  iconSelector?: string
  actionSelector?: string
  nativeSelector?: string
  mobile?: boolean
}
/** Self-contained: stringify this function to execute in the renderer (no Node/Obsidian API). */
export function captureDesign(
  selector: string,
  options: CaptureOptions = {},
  target?: Element
): DesignSnapshot {
  const doc = target?.ownerDocument ?? document
  const rows =
    options.rowSelector ??
    '[data-design-row], .abele-list-row__line, .tree-item-self, .nav-file-title, .search-result-file-title'
  const levelSelectors = {
    section:
      '[data-design-level="section"], .abele-list-section-header [class$="__header-text"], .backlink-pane > .tree-item-self > .tree-item-inner',
    title:
      '[data-design-level="title"], .abele-list-row__title-line, .abele-tree-item__text, .tree-item-inner:not(.abele-list-row__content):not(.abele-tree-item__inner):not(.backlink-pane > .tree-item-self > .tree-item-inner), .nav-file-title-content, .search-result-file-title:not(:has(.tree-item-inner))',
    meta: '[data-design-level="meta"], .abele-meta-line:not(.abele-event-list__meta > .abele-meta-line), .abele-event-list__meta, .abele-list-row__title > .abele-relative-time, .abele-list-row__state, .abele-list-row__snippet',
    detail:
      '[data-design-level="detail"], .abele-disclosure:not(.abele-disclosure_compact) > .abele-disclosure__control',
    ...options.levels,
  }
  const icons = options.iconSelector ?? 'svg, [data-design-icon]'
  const actions = options.actionSelector ?? '[data-design-action], .abele-list-row__actions'
  const view = doc.defaultView!
  const box = (r: DOMRect): Box => ({ x: r.x, y: r.y, width: r.width, height: r.height })
  const number = (s: string) => parseFloat(s) || 0
  const visible = (el: Element, measureOpacityOnlyIcon = false) => {
    const view = el.ownerDocument.defaultView!
    const r = el.getBoundingClientRect()
    if (
      !r.width ||
      !r.height ||
      r.right <= 0 ||
      r.bottom <= 0 ||
      r.x >= view.innerWidth ||
      r.y >= view.innerHeight
    )
      return false
    for (let p: Element | null = el; p; p = p.parentElement) {
      const s = view.getComputedStyle(p)
      if (
        s.display === 'none' ||
        s.visibility === 'hidden' ||
        s.visibility === 'collapse' ||
        (Number(s.opacity) === 0 && !measureOpacityOnlyIcon)
      )
        return false
      if (p !== el && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
        const clip = p.getBoundingClientRect()
        if (s.overflowX !== 'visible' && (r.right <= clip.x || r.x >= clip.right)) return false
        if (s.overflowY !== 'visible' && (r.bottom <= clip.y || r.y >= clip.bottom)) return false
      }
    }
    return true
  }
  const textBoxes = (
    el: Element,
    deep: boolean
  ): { text: string; lines: Box[]; firstLine?: Box } => {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const lines: Box[] = []
    const texts: string[] = []
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      if (!node.textContent?.trim() || (!deep && node.parentElement !== el)) continue
      if (node.parentElement?.closest('svg, .collapse-icon, [aria-hidden="true"]')) continue
      if (node.parentElement && !visible(node.parentElement)) continue
      const range = el.ownerDocument.createRange()
      const raw = node.textContent
      const start = raw.search(/\S/),
        end = raw.trimEnd().length
      range.setStart(node, start)
      range.setEnd(node, end)
      for (const r of range.getClientRects()) if (r.width && r.height) lines.push(box(r))
      texts.push(raw.trim())
    }
    lines.sort((a, b) => a.y - b.y || a.x - b.x)
    const first = lines[0]
    const onFirst =
      first && lines.filter((b) => b.y < first.y + first.height && b.y + b.height > first.y)
    const firstLine = first &&
      onFirst && {
        x: Math.min(...onFirst.map((b) => b.x)),
        y: first.y,
        width:
          Math.max(...onFirst.map((b) => b.x + b.width)) - Math.min(...onFirst.map((b) => b.x)),
        height: Math.max(...onFirst.map((b) => b.y + b.height)) - first.y,
      }
    return { text: texts.join(' '), lines, firstLine }
  }
  const insets = (s: CSSStyleDeclaration): MeasuredElement['padding'] =>
    [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(
      number
    ) as MeasuredElement['padding']
  // Rebuild just this ancestor chain outside plugin classes/styles. Host compound padding
  // (search glyph room, em-based select insets, tree collapse gutter) is not a spacing step.
  // Its independent baseline remains measurable, and modified kit geometry still fails.
  const nativeStyle = (el: Element): CSSStyleDeclaration => {
    const view = el.ownerDocument.defaultView!
    let child: Element | undefined
    let target: Element | undefined
    for (let p: Element | null = el; p && p !== el.ownerDocument.body; p = p.parentElement) {
      const clone = p.cloneNode(p === el) as Element
      for (const node of [clone, ...clone.querySelectorAll('*')]) {
        node.removeAttribute('id')
        node.removeAttribute('style')
        for (const cls of [...node.classList])
          if (cls.startsWith('abele-')) node.classList.remove(cls)
      }
      if (child) clone.appendChild(child)
      target ??= clone
      child = clone
    }
    const probe = child as HTMLElement
    probe.setAttribute('data-design-native-probe', '')
    probe.style.cssText = 'position:fixed;left:-10000px;visibility:hidden;pointer-events:none;'
    el.ownerDocument.body.appendChild(probe)
    try {
      // Computed styles can be live objects; copy values before removing the probe.
      const s = view.getComputedStyle(target!)
      return Object.fromEntries(
        [
          'paddingTop',
          'paddingRight',
          'paddingBottom',
          'paddingLeft',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'color',
        ].map((key) => [key, s[key as keyof CSSStyleDeclaration]])
      ) as unknown as CSSStyleDeclaration
    } finally {
      probe.remove()
    }
  }
  const collect = (root: Element, nativeReference = false): MeasuredElement[] => {
    const view = root.ownerDocument.defaultView!
    const all = [root, ...root.querySelectorAll('*')]
    const ids = new Map(all.map((el, i) => [el, 'e' + i]))
    const result: MeasuredElement[] = []
    for (const el of all) {
      if (!visible(el, nativeReference && !!el.closest(icons))) continue
      const s = view.getComputedStyle(el),
        rect = box(el.getBoundingClientRect())
      const host = el.closest(rows)
      const level = (Object.keys(levelSelectors) as Level[]).find(
        (l) =>
          el.matches(levelSelectors[l]) &&
          !(
            l === 'meta' &&
            !options.levels?.meta &&
            el.matches('.abele-meta-line') &&
            el.closest('.abele-event-list__meta')
          )
      )
      const isIcon = el.matches(icons) && !el.parentElement?.closest(icons)
      const control = el.matches(
        'button, input, select, textarea, summary, a[href], [role="button"], [role="checkbox"], [role="treeitem"][tabindex="0"], [role="tab"], [role="switch"], [role="menuitem"], [tabindex="0"], .clickable-icon, .is-clickable'
      )
      const text = textBoxes(el, !!level || control)
      // A glyph that leads its words is where the line starts: a row's state, and a fold in running
      // content, whose arrow stands on the words' edge rather than hanging in the margin.
      if (el.matches('.abele-list-row__state, .abele-fold-heading.is-inline') && text.firstLine) {
        const glyph = el
          .querySelector('.abele-list-row__status-icon svg, .abele-fold-heading__arrow')
          ?.getBoundingClientRect()
        if (glyph) {
          const end = text.firstLine.x + text.firstLine.width
          text.firstLine.x = Math.min(text.firstLine.x, glyph.x)
          text.firstLine.width = end - text.firstLine.x
        }
      }
      const native =
        !nativeReference &&
        el.matches(
          '.search-input-container input, select.dropdown:not(.is-measuring), .abele-tree-item__self, .abele-tree-item__text'
        )
          ? nativeStyle(el)
          : undefined
      const glyphText = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim()
      const role = isIcon ? 'icon' : control ? 'control' : text.text || glyphText ? 'text' : 'other'
      const iconRole = isIcon
        ? el.closest('.collapse-icon, [data-design-disclosure]')
          ? ('collapse' as const)
          : ('content' as const)
        : undefined
      let slot: MeasuredElement['slot']
      if (host && isIcon) {
        if (el.closest(actions)) slot = 'action'
        else if (
          !el.closest(
            '.abele-disclosure, [data-design-disclosure], .abele-image, .abele-image-thumbnail'
          ) &&
          (!host.matches('.abele-list-row__line') || el.closest('.abele-list-row__leading')) &&
          (!host.matches('.abele-tree-item__self') || el.closest('.abele-tree-item__glyph'))
        )
          slot = 'icon'
      } else if (host && level) slot = 'text'
      else if (host && control && el.closest(actions) && !el.querySelector(icons)) slot = 'action'
      const ancestors: Element[] = []
      for (let p: Element | null = el; p; p = p.parentElement) ancestors.unshift(p)
      let composed = [255, 255, 255]
      for (const ancestor of ancestors) {
        const color = /^rgba?\(([^)]+)\)$/.exec(view.getComputedStyle(ancestor).backgroundColor)
        if (!color) continue
        const values = color[1]
            .split(/[,\s/]+/)
            .filter(Boolean)
            .map(Number),
          alpha = values[3] ?? 1
        composed = composed.map((value, i) => values[i] * alpha + value * (1 - alpha))
      }
      const bg = `rgb(${composed.map(Math.round).join(', ')})`
      const fontSize = number(s.fontSize)
      const canvas = el.ownerDocument.createElement('canvas'),
        context = canvas.getContext('2d')
      if (context) context.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
      const m = context?.measureText('Mg')
      const lineHeight =
        s.lineHeight === 'normal'
          ? m
            ? m.fontBoundingBoxAscent + m.fontBoundingBoxDescent
            : fontSize * 1.2
          : number(s.lineHeight)
      const depth = (host?.getAttribute('data-path') ?? '').split('/').length - 1
      const kind =
        host?.getAttribute(options.kindAttribute ?? 'data-design-kind') ??
        (host?.classList.contains('abele-list-row__line')
          ? 'list-row'
          : host?.matches('.backlink-pane > .tree-item-self')
            ? 'backlinks-section'
            : host?.classList.contains('search-result-file-title')
              ? 'search-result'
              : host?.classList.contains('nav-file-title')
                ? 'nav-file:' + depth
                : host?.classList.contains('nav-folder-title')
                  ? 'nav-folder:' + depth
                  : 'tree-row')
      const typed = (
        el as Element & {
          computedStyleMap?: () => { get: (key: string) => { toString(): string } | undefined }
        }
      ).computedStyleMap?.()
      const autoMargins = ['top', 'right', 'bottom', 'left'].flatMap((side, i) =>
        typed?.get('margin-' + side)?.toString() === 'auto' ? [i] : []
      )
      result.push({
        id: ids.get(el)!,
        selector:
          el.tagName.toLowerCase() +
          (el.id ? '#' + el.id : '') +
          [...el.classList].map((c) => '.' + c).join(''),
        parent: ids.get(el.parentElement!) ?? null,
        row: host && ids.get(host),
        rowScope: host
          ? ids.get(
              host.parentElement?.closest(
                '.abele-event-list, .abele-list-row__detail, .tree-item-children, [data-design-list]'
              ) ?? root
            )
          : undefined,
        kind,
        role,
        layoutBox: !el.parentElement?.closest('svg'),
        layout: { display: s.display, justify: s.justifyContent },
        slot,
        iconRole,
        level,
        rect,
        fragments:
          el.matches('.modal-header') && s.backgroundColor === 'rgba(0, 0, 0, 0)'
            ? textBoxes(el, true).lines
            : [...el.getClientRects()].filter((r) => r.width && r.height).map(box),
        ...text,
        glyphText,
        paintVisible: nativeReference ? visible(el) : true,
        baseline:
          text.firstLine && m
            ? text.firstLine.y + text.firstLine.height - m.fontBoundingBoxDescent
            : undefined,
        font: {
          size: fontSize,
          weight: s.fontWeight === 'bold' ? 700 : number(s.fontWeight) || 400,
          lineHeight,
          lineHeightCss: s.lineHeight,
          color: s.color,
        },
        background: bg || undefined,
        padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(number) as [
          number,
          number,
          number,
          number,
        ],
        nativePadding: native && el.matches('input, select') ? insets(native) : undefined,
        nativeRow:
          native && el.matches('.abele-tree-item__self')
            ? { padding: insets(native), lineHeight: number(native.lineHeight) || undefined }
            : undefined,
        nativeFont:
          native && el.matches('.abele-tree-item__text')
            ? {
                size: number(native.fontSize),
                weight: number(native.fontWeight),
                lineHeight: number(native.lineHeight),
                color: native.color,
              }
            : undefined,
        environmentPadding: el.matches('.modal, .menu-scroll')
          ? [
              number(s.getPropertyValue('--safe-area-inset-top')),
              0,
              number(s.getPropertyValue('--safe-area-inset-bottom')),
              0,
            ]
          : undefined,
        margin: [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft].map(number) as [
          number,
          number,
          number,
          number,
        ],
        autoMargins,
        gap: [number(s.rowGap), number(s.columnGap)],
        client: [el.clientWidth, el.clientHeight],
        scroll: [el.scrollWidth, el.scrollHeight],
        overflow: [s.overflowX, s.overflowY],
        lineClamp: number(s.webkitLineClamp),
        fullTextAvailable:
          !!el
            .closest('button[aria-label], a[href][aria-label]')
            ?.getAttribute('aria-label')
            ?.includes(el.textContent?.trim() || '\u0000') ||
          (el.matches('.abele-quote__text_preview[id]') &&
            [
              ...(el
                .closest('.abele-quote')
                ?.querySelectorAll(
                  'button[aria-controls][aria-expanded="false"], [role="button"][aria-controls][aria-expanded="false"]'
                ) ?? []),
            ].some(
              // The kit's fold title is a `role="button"` named by its own words.
              (button) =>
                button.getAttribute('aria-controls') === el.id &&
                !!(button.getAttribute('aria-label') || button.textContent)?.trim()
            )),
        disabled: el.matches(':disabled, [aria-disabled="true"]'),
      })
    }
    return result
  }
  const root = (target ? [target] : [...doc.querySelectorAll(selector)]).find(
    (el) => el.matches(selector) && visible(el)
  )
  if (!root) throw new Error('No visible design-lint container: ' + selector)
  const style = view.getComputedStyle(root)
  const scale = [0]
  // Resolve theme tokens through a temporary inherited element; this handles calc/rem tokens.
  const probe = doc.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;'
  root.appendChild(probe)
  try {
    for (const family of [2, 4])
      for (let i = 0; i <= 24; i++) {
        const token = `--size-${family}-${i}`
        if (!style.getPropertyValue(token).trim()) continue
        probe.style.width = `var(${token})`
        const value = number(view.getComputedStyle(probe).width)
        if (!scale.includes(value)) scale.push(value)
      }
  } finally {
    probe.remove()
  }
  const elements = collect(root)
  const snapshot: DesignSnapshot = {
    selector,
    viewport: { width: view.innerWidth, height: view.innerHeight },
    mobile: options.mobile ?? doc.body.classList.contains('is-mobile'),
    scale: scale.sort((a, b) => a - b),
    elements,
  }
  const nativeSelector =
    options.nativeSelector ??
    '.backlink-pane .tree-item-self, .nav-file-title, .search-result-file-title'
  const referencesIn =
    (globalThis as { __e2eHost?: { surfaces: Pick<Document, 'querySelectorAll'> } }).__e2eHost
      ?.surfaces ?? document
  const candidates = options.nativeSelector
    ? [...referencesIn.querySelectorAll(options.nativeSelector)]
    : ['.backlink-pane .tree-item-self', '.nav-file-title', '.search-result-file-title'].flatMap(
        (s) => [...referencesIn.querySelectorAll(s)]
      )
  const fileDepth = (el: Element) => (el.getAttribute('data-path') ?? '').split('/').length - 1
  const references = [...new Set(candidates)]
    .filter((e) => visible(e) && !e.closest('.abele-list-row'))
    .sort((a, b) =>
      a.matches('.nav-file-title') && b.matches('.nav-file-title') ? fileDepth(a) - fileDepth(b) : 0
    )
  for (const reference of references) {
    const nativeElements = collect(reference, true)
    const host = nativeElements[0],
      title =
        nativeElements.find((e) => e.level === 'title') ??
        nativeElements.find((e) => e.level === 'section'),
      icon = nativeElements.find((e) => e.role === 'icon' && e.slot === 'icon')
    const metrics = {
      padding: host.padding,
      iconSize: icon && Math.max(icon.rect.width, icon.rect.height),
      iconRole: icon?.iconRole,
      iconTextGap:
        icon && title?.firstLine ? title.firstLine.x - icon.rect.x - icon.rect.width : undefined,
      lineHeight: title?.font.lineHeight,
    }
    // Expanded explorer descendants retain their depth-specific variants, but must never
    // become the generic row baseline. A caller can opt into one with an explicit selector.
    const baseline =
      options.nativeSelector || !reference.matches('.nav-file-title') || fileDepth(reference) === 0
    if (!snapshot.native && !baseline) continue
    snapshot.native ??= {
      selector: nativeSelector,
      kind: host.kind,
      metrics,
      variants: {},
      elements: nativeElements,
    }
    const complete = (m: RowMetrics) =>
      m.iconSize !== undefined && m.iconTextGap !== undefined && m.lineHeight !== undefined
    if (baseline && complete(metrics) && !complete(snapshot.native.metrics)) {
      snapshot.native.metrics = metrics
      snapshot.native.kind = host.kind
      snapshot.native.elements = nativeElements
    }
    const variant = snapshot.native.variants![host.kind!]
    if (!variant || (complete(metrics) && !complete(variant)))
      snapshot.native.variants![host.kind!] = metrics
  }
  // Gutterless list rows use the plain native section-row geometry, not a result/file
  // row's reserved disclosure gutter. Keep the complete result reference for other metrics.
  const plainRow = snapshot.native?.variants?.['backlinks-section']
  if (plainRow)
    for (const element of elements)
      if (element.kind === 'list-row' && element.id === element.row)
        element.nativeRow = { padding: plainRow.padding, lineHeight: plainRow.lineHeight }
  return snapshot
}
export const designCaptureExpression = (
  selector: string,
  options: CaptureOptions = {},
  targetExpression?: string
): string =>
  `(${captureDesign.toString()})(${JSON.stringify(selector)}, ${JSON.stringify(options)}${targetExpression ? ', ' + targetExpression : ''})`
