import type { AgentTool } from '../client'
import { request as requestUrl, headerValue, type NetworkRequest } from '@/helpers/http'
import { getAttachmentFolder } from './imageUtils'
import { appOf, scopeOf, type ToolContext } from '../toolContext'
import { nanoid } from 'nanoid'
import { prepareSecretRequest, redactSecrets, type SecretRequest } from './secretUtils'
import { BASIC_AUTH_PARAMETER } from '@/secrets/basicAuth'
import { createImportedBinary } from '@/media/importImageFile'
import { noteAgentScriptWrite } from '@/scripting/trust/agentScriptWrites'

function extFromContentType(contentType: string): string | null {
  if (contentType.includes('heic')) return 'heic'
  if (contentType.includes('heif')) return 'heif'
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg'
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('gif')) return 'gif'
  if (contentType.includes('webp')) return 'webp'
  if (contentType.includes('svg')) return 'svg'
  if (contentType.includes('bmp')) return 'bmp'
  if (contentType.includes('ico')) return 'ico'
  if (contentType.includes('pdf')) return 'pdf'
  return null
}

function extFromUrl(url: string): string | null {
  const urlExt = url.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase()
  if (
    urlExt &&
    [
      'heic',
      'heif',
      'jpg',
      'jpeg',
      'png',
      'gif',
      'webp',
      'svg',
      'bmp',
      'ico',
      'pdf',
      'zip',
      'json',
      'csv',
      'txt',
      'xml',
      'html',
    ].includes(urlExt)
  ) {
    return urlExt === 'jpeg' ? 'jpg' : urlExt
  }
  return null
}

async function downloadToVault(
  rawUrl: string,
  filename: string | undefined,
  defaultExt: string,
  overrideExt?: string,
  method?: string,
  rawHeaders?: Record<string, string>,
  body?: string,
  signal?: AbortSignal,
  basicAuth?: SecretRequest['basicAuth'],
  ctx?: ToolContext,
  limits?: Pick<NetworkRequest, 'maxBytes' | 'timeoutMs'>
): Promise<string> {
  signal?.throwIfAborted()
  const prepared = prepareSecretRequest(
    { url: rawUrl, headers: rawHeaders, body, basicAuth },
    ctx?.downloadKeyConsent
  )
  const { url, headers } = prepared

  const reqOpts: NetworkRequest = {
    ...limits,
    signal,
    url,
    secretValues: prepared.secretValues,
    keyConsent: prepared.keyConsent,
    requireManualRedirects: prepared.secretValues.length > 0,
    method: method || 'GET',
    throw: false,
  }
  if (Object.keys(headers).length) reqOpts.headers = headers
  if (body) {
    reqOpts.body = prepared.body
    if (!headers['content-type'] && !headers['Content-Type']) {
      reqOpts.contentType = 'application/json'
    }
  }

  const response = await requestUrl(reqOpts)
  signal?.throwIfAborted()
  if (response.status < 200 || response.status >= 300) {
    const text = redactSecrets(response.text?.slice(0, 500) || '', prepared.secretValues)
    throw new Error(`HTTP ${response.status}: ${text}`)
  }

  const contentType = headerValue(response.headers, 'content-type') || ''
  const ext = overrideExt || extFromContentType(contentType) || extFromUrl(url) || defaultExt

  const app = appOf(ctx)
  const folder = await getAttachmentFolder(signal, app)
  const baseName = filename || `file-${nanoid(8)}`
  const basePath = folder ? `${folder}/${baseName}.${ext}` : `${baseName}.${ext}`

  let targetPath = basePath
  let counter = 1
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = folder
      ? `${folder}/${baseName} ${counter}.${ext}`
      : `${baseName} ${counter}.${ext}`
    counter++
  }

  await noteAgentScriptWrite(
    app,
    targetPath,
    response.arrayBuffer,
    ctx?.session?.scriptReviewChatId
  )
  const saved = await createImportedBinary(
    app,
    targetPath,
    new Blob([response.arrayBuffer], { type: contentType }),
    signal
  )
  scopeOf(ctx).grantCreatedFile(saved)
  return saved.path
}

export function createDownloadImageTool(): AgentTool {
  return {
    name: 'download_image',
    label: 'Download Image',
    description:
      'Download an image from a URL and save it to the vault attachments folder. Returns the vault path of the saved file. You can pass custom headers (e.g. Authorization) for authenticated endpoints. Supports ${abele_key:name} substitution in the URL and header values.',
    parameters: {
      type: 'object',
      properties: {
        basicAuth: BASIC_AUTH_PARAMETER,
        url: { type: 'string', description: 'Image URL to download' },
        filename: {
          type: 'string',
          description: 'Optional filename (without extension). Auto-generated if omitted.',
        },
        headers: {
          type: 'object',
          description:
            'HTTP headers as key-value pairs. Use ${abele_key:name} for secret substitution (e.g. {"Authorization": "Bearer ${abele_key:api_token}"}).',
          additionalProperties: { type: 'string' },
        },
      },
      required: ['url'],
    },
    execute: async (_id, params, signal, ctx) => {
      const url = params.url as string
      if (!url) throw new Error('Missing required parameter: url')
      const targetPath = await downloadToVault(
        url,
        params.filename as string | undefined,
        'png',
        undefined,
        undefined,
        params.headers as Record<string, string> | undefined,
        undefined,
        signal,
        params.basicAuth as SecretRequest['basicAuth'],
        ctx,
        {
          maxBytes: params.maxBytes as number | undefined,
          timeoutMs: params.timeoutMs as number | undefined,
        }
      )
      return { content: [{ type: 'text', text: `Saved: ${targetPath}` }] }
    },
  }
}

export function createDownloadFileTool(): AgentTool {
  return {
    name: 'download_file',
    label: 'Download File',
    description:
      'Download any file from a URL and save it to the vault attachments folder. Supports GET and POST requests, custom headers, and request body. Returns the vault path of the saved file. Supports ${abele_key:name} substitution in the URL and header values for API keys.',
    parameters: {
      type: 'object',
      properties: {
        basicAuth: BASIC_AUTH_PARAMETER,
        url: { type: 'string', description: 'File URL to download' },
        filename: {
          type: 'string',
          description: 'Optional filename (without extension). Auto-generated if omitted.',
        },
        extension: {
          type: 'string',
          description:
            'File extension to use (e.g. "mp3", "mp4", "pdf"). Overrides auto-detection from content-type.',
        },
        method: {
          type: 'string',
          description: 'HTTP method (default: GET). Use POST for APIs that return binary data.',
        },
        headers: {
          type: 'object',
          description:
            'HTTP headers as key-value pairs. Use ${abele_key:name} for secret substitution (e.g. {"xi-api-key": "${abele_key:elevenlabs}"}).',
          additionalProperties: { type: 'string' },
        },
        body: {
          type: 'string',
          description: 'Request body (JSON string). Content-Type defaults to application/json.',
        },
      },
      required: ['url'],
    },
    execute: async (_id, params, signal, ctx) => {
      const url = params.url as string
      if (!url) throw new Error('Missing required parameter: url')
      const targetPath = await downloadToVault(
        url,
        params.filename as string | undefined,
        'bin',
        params.extension as string | undefined,
        params.method as string | undefined,
        params.headers as Record<string, string> | undefined,
        params.body as string | undefined,
        signal,
        params.basicAuth as SecretRequest['basicAuth'],
        ctx,
        {
          maxBytes: params.maxBytes as number | undefined,
          timeoutMs: params.timeoutMs as number | undefined,
        }
      )
      return { content: [{ type: 'text', text: `Saved: ${targetPath}` }] }
    },
  }
}
