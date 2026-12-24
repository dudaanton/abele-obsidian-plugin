import { css as cssSupport } from '@codemirror/lang-css'
import { html as htmlSupport } from '@codemirror/lang-html'
import {
  javascript as javascriptSupport,
  javascriptLanguage as javascriptGrammar,
} from '@codemirror/lang-javascript'
import { json as jsonSupport, jsonLanguage as jsonGrammar } from '@codemirror/lang-json'
import { xml as xmlSupport } from '@codemirror/lang-xml'
import { yaml as yamlSupport } from '@codemirror/lang-yaml'

/**
 * The languages the plugin highlights and parses. Their grammars unpack parse tables as they are
 * evaluated, so the build does that on the first call to any of these, which is why everything
 * here is a function (`scripts/deferred-package.mjs`).
 */
export const css = () => cssSupport()
export const html = () => htmlSupport()
export const json = () => jsonSupport()
export const xml = () => xmlSupport()
export const yaml = () => yamlSupport()
export const javascript = (config?: Parameters<typeof javascriptSupport>[0]) =>
  javascriptSupport(config)
export const javascriptLanguage = () => javascriptGrammar
export const jsonLanguage = () => jsonGrammar
