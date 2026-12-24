import type { ToolMode } from './types'

/** Sends answers into a script that stopped to ask for them; see `createAnswerFormTool`. */
export const ANSWER_FORM_TOOL = 'answer_form'

/** The tool of one script, which runs it. `script_api_docs` only shares the prefix. */
export const isScriptRunTool = (name: string): boolean =>
  name.startsWith('script_') && name !== 'script_api_docs'

/**
 * The mode of `answer_form`, which follows from the scripts and is never chosen: answering a run
 * that was already allowed is no wider right, and a script that cannot be answered only hangs.
 * One saved from when it had a switch is not read.
 */
export function answerFormMode(modes: Readonly<Record<string, ToolMode>>): ToolMode {
  return Object.entries(modes).some(([name, mode]) => isScriptRunTool(name) && mode !== 'off')
    ? 'auto'
    : 'off'
}

/** Leaves `answer_form` out of a list that holds no script it could answer. */
export function answersOnlyScripts<T extends { name: string }>(tools: T[]): T[] {
  return tools.some((tool) => isScriptRunTool(tool.name))
    ? tools
    : tools.filter((tool) => tool.name !== ANSWER_FORM_TOOL)
}
