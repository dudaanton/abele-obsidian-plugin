export interface MathRun {
  text: string
  script: 'normal' | 'sub' | 'super'
}

export const mathLabelMetrics = {
  normal: { scale: 1, shift: 0 },
  sub: { scale: 0.72, shift: 0.3 },
  super: { scale: 0.72, shift: -0.444 },
} as const

export function parseMathLabel(source: string): MathRun[] {
  const tokens = source.matchAll(/\\([\\_^{}])|([_^])(?:\{([^{}]+)\}|([^\s\\_^{ }]))|([\s\S])/gu)
  const runs: MathRun[] = []
  for (const [, escaped, marker, group, single, literal] of tokens) {
    const script = marker === '_' ? 'sub' : marker === '^' ? 'super' : 'normal'
    const text = escaped ?? group ?? single ?? literal
    const previous = runs.at(-1)
    if (script === 'normal' && previous?.script === 'normal') previous.text += text
    else runs.push({ text, script })
  }
  return runs
}

export function measureMathLabel(
  runs: readonly MathRun[],
  measure: (text: string) => number,
  fontSize = 1
) {
  let width = 0
  let top = 0
  let bottom = 0
  for (const { text, script } of runs) {
    const { scale, shift } = mathLabelMetrics[script]
    width += measure(text) * scale
    top = Math.min(top, (shift - 0.8 * scale) * fontSize)
    bottom = Math.max(bottom, (shift + 0.2 * scale) * fontSize)
  }
  return { width, top, bottom }
}
