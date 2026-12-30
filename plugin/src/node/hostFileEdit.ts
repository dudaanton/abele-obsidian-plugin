import type { HostClient, HostResult } from '@abele/node-client'

export function hostFileSave(
  connection: { client: Pick<HostClient, 'call'>; check(): void },
  chatId: string,
  file: Pick<HostResult<'host.v1.read'>, 'path' | 'cwd' | 'version' | 'offset' | 'next'>
): ((text: string) => Promise<string>) | undefined {
  if (file.offset !== 1 || file.next !== undefined) return
  let version = file.version
  let submitted: { text: string; id: string } | undefined
  return async (text) => {
    connection.check()
    if (submitted) {
      if (text !== submitted.text)
        throw new Error('Reopen the file before submitting a different edit')
      const result = await connection.client.call('host.v1.result', {
        chat_id: chatId,
        op_id: submitted.id,
      })
      connection.check()
      if (result.state === 'done' && 'version' in result.value) {
        submitted = undefined
        return (version = result.value.version)
      }
      if (result.state === 'failed') throw new Error(result.message)
      throw new Error('The previous save has no confirmed result')
    }

    submitted = { text, id: crypto.randomUUID() }
    const result = await connection.client.call('host.v1.write', {
      chat_id: chatId,
      cwd: file.cwd,
      path: file.path,
      if_version: version,
      text,
      op_id: submitted.id,
    })
    connection.check()
    if (!('change_id' in result)) throw new Error('Node did not return a change receipt')
    submitted = undefined
    return (version = result.version)
  }
}
