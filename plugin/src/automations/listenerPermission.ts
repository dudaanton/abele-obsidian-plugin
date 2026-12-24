import type { ChatSession } from '@/ai/ChatSession'
import { ScriptService } from '@/scripting/ScriptService'
import { scriptSlug } from '@/scripting/scriptSlug'

export const listenerTool = (scriptName: string) => 'script_' + scriptSlug(scriptName)

/**
 * Whether the owner took a listener's script away from this chat. Every listener was approved
 * by hand for its script, revision and chat, so a script nobody ever switched needs nothing
 * more; only a saved Off stops it. An unset mode also reads as `off` through `getToolMode`.
 */
export const listenerSwitchedOff = (session: ChatSession, tool: string) =>
  session.toolModes.value[tool] === 'off'

/** Why a call to start a listener cannot run however it is answered, or nothing. For the agent. */
export function listenerRefusal(
  session: ChatSession,
  toolName: string,
  args?: Record<string, unknown>
): string | undefined {
  if (toolName !== 'manage_background_tasks' || args?.action !== 'start_listener') return
  const script =
    typeof args.script === 'string' ? ScriptService.getInstance().get(args.script) : undefined
  const name = script?.meta?.name
  if (!name || !listenerSwitchedOff(session, listenerTool(name))) return
  return `Listener script "${name}" (${script.path}) is switched off in this chat. Nothing was started. The person can switch it on in this chat: the access button at the bottom left of the message box, then Tools, Scripts, "${name}", Ask first or Run on its own. Then start the listener again.`
}
