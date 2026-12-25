import type { ChatSession } from '@/ai/ChatSession'
import { ScriptService } from '@/scripting/ScriptService'
import { scriptSlug } from '@/scripting/scriptSlug'
import type { ParsedScript } from '@/scripting/types'

export const listenerTool = (scriptName: string) => 'script_' + scriptSlug(scriptName)

/**
 * Whether the owner took a listener's script away from this chat. Every listener was approved
 * by hand for its script, revision and chat, so a script nobody ever switched needs nothing
 * more; only a saved Off stops it. An unset mode also reads as `off` through `getToolMode`.
 */
export const listenerSwitchedOff = (session: ChatSession, tool: string) =>
  session.toolModes.value[tool] === 'off'

const describeScript = (name: string) => `${listenerTool(name)} ("${name}")`

/** Resolve against the script tools, independently of the chat's file scope. */
export function resolveListenerScript(session: ChatSession | undefined, reference: unknown) {
  const available = ScriptService.getInstance()
    .getEnabledToolScripts()
    .filter(
      (script): script is ParsedScript & { hash: string; source: string } =>
        !!script.hash && !!script.source
    )
  const named = (reference: unknown) =>
    available.filter(({ meta }) => meta.name === reference || listenerTool(meta.name) === reference)
  // Saved calls addressed the file directly. Keep that identity even when names collide.
  const legacy = available.find((script) => script.path === reference)
  const matches = legacy ? [legacy] : named(reference)
  if (matches.length > 1) {
    const candidates = matches.map(({ meta }) => describeScript(meta.name))
    return { error: `Ambiguous listener script. Candidates: ${candidates.join(', ')}.` }
  }
  const [script] = matches
  if (!script) {
    const choices = available
      .filter(({ meta }) => !session || !listenerSwitchedOff(session, listenerTool(meta.name)))
      .flatMap(({ meta }) => {
        const tool = listenerTool(meta.name)
        const uniqueTool = named(tool).length === 1
        const uniqueName = named(meta.name).length === 1
        if (uniqueTool && uniqueName) return [describeScript(meta.name)]
        if (uniqueTool) return [tool]
        if (uniqueName) return [`"${meta.name}"`]
        return []
      })
    return {
      error: `Unknown or unavailable listener script. Available in this chat: ${choices.join(', ') || 'none'}.`,
    }
  }
  const name = script.meta.name
  if (session && listenerSwitchedOff(session, listenerTool(name))) {
    return {
      error: `Listener script "${name}" (${listenerTool(name)}) is switched off in this chat. Nothing was started. The person can switch it on in this chat: the access button at the bottom left of the message box, then Tools, Scripts, "${name}", Ask first or Run on its own. Then start the listener again.`,
    }
  }
  return { script }
}

/** Why a call to start a listener cannot run however it is answered, or nothing. For the agent. */
export function listenerRefusal(
  session: ChatSession,
  toolName: string,
  args?: Record<string, unknown>
): string | undefined {
  if (toolName !== 'manage_background_tasks' || args?.action !== 'start_listener') return
  return resolveListenerScript(session, args.script).error
}
