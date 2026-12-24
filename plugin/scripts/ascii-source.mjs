/**
 * Emits `main.js` in ASCII.
 *
 * An engine keeps a script's text for as long as the script lives, in one byte per character
 * when every character allows it and in two otherwise. A few thousand dashes, arrows and symbols
 * would make that the difference between fifteen megabytes of memory and thirty.
 *
 * `\uXXXX` means the same character in a string, a template, a regular expression and a name.
 * It does not in the raw text of a tagged template, so the build stops on one of those.
 */
export function asciiSourcePlugin(enabled) {
  return {
    name: 'abele-ascii-source',
    // Every module as Rollup parsed it, so stylesheets and other sources are JavaScript by now.
    moduleParsed({ code, ast }) {
      if (!enabled || !code || !WIDE.test(code) || !/[\w$)\]]\s*`/.test(code)) return
      const tagged = wideTaggedTemplate(ast)
      if (tagged !== null)
        this.error(`A tagged template holds a character outside ASCII: ${tagged.slice(0, 60)}`)
    },
    generateBundle(_options, bundle) {
      if (!enabled) return
      for (const output of Object.values(bundle))
        if (output.type === 'chunk') output.code = asciiSource(output.code)
    },
  }
}

const WIDE = /[^\0-\x7f]/

export function asciiSource(code) {
  return code.replace(/(\\*)([^\0-\x7f])/g, (_all, slashes, unit) => {
    // An escaped character loses its own backslash, which would otherwise escape the new one.
    const kept = slashes.length % 2 ? slashes.slice(1) : slashes
    return `${kept}\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
}

/** The raw text of the first tagged template with a character outside ASCII, or null. */
export function wideTaggedTemplate(node) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const one of node) {
      const found = wideTaggedTemplate(one)
      if (found !== null) return found
    }
    return null
  }
  if (node.type === 'TaggedTemplateExpression') {
    const wide = node.quasi.quasis.find((one) => WIDE.test(one.value.raw))
    if (wide) return wide.value.raw
  }
  return wideTaggedTemplate(Object.values(node))
}
