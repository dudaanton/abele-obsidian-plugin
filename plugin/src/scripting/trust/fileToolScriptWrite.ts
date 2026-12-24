import type { App } from 'obsidian'
import { noteLocalScriptWrite } from '../ScriptTrust'
import { noteAgentScriptWrite } from './agentScriptWrites'
import { confirmAgentScript } from './agentScriptWrites'
import { isScriptPath } from '../scriptPath'
import { approvedScript } from './scriptExecutionGate'
import { scriptsNeedReview } from './scriptReviewSwitch'

/**
 * Script API callers already have code-execution authority. Ordinary file tools do not. With
 * the review off a running script may be one nobody looked at, so what it writes is held too.
 */
export function noteFileToolScriptWrite(
  app: App,
  path: string,
  text: string,
  scriptAuthor = false,
  chatId?: string
): Promise<void> {
  return scriptAuthor && scriptsNeedReview()
    ? noteLocalScriptWrite(path, text)
    : noteAgentScriptWrite(app, path, text, chatId)
}

/** Copying already executable owner code retains that exact content's authority. A staged
 * non-script file and a pending agent script cannot manufacture this receipt. */
export async function noteFileToolScriptCopy(
  app: App,
  from: string,
  to: string,
  content: string | ArrayBuffer,
  chatId?: string
): Promise<void> {
  if (!to.endsWith('.js')) return
  if (isScriptPath(from)) {
    try {
      const original = await approvedScript(app, from)
      confirmAgentScript(app, original.hash)
    } catch {
      // Copying unapproved code is allowed, but it receives no execution authority.
    }
  }
  await noteAgentScriptWrite(app, to, content, chatId)
}
