import type { SecretRequest } from '@/ai/tools/secretUtils'
import type { NamedKeyBinding } from '@/secrets/manualConsent'
import type { HttpStreamFormat } from './HttpFrames'

export interface BackgroundHttpConfig {
  format: HttpStreamFormat | 'poll'
  idleMs: number
  resume?: { idField?: string; cursorParam?: string }
}

export interface ResumableHttpRequest extends BackgroundHttpConfig {
  request: SecretRequest
  bindings: NamedKeyBinding[]
}

export interface HttpCheckpoint {
  id: string
  fingerprint: string
}

export class HttpCheckpointError extends Error {}
