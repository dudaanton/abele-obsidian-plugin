/** Credential-bearing HTTP field names, case-insensitive, including vendor-prefixed keys. */
export const CREDENTIAL_HEADER =
  /^(?:authorization|proxy-authorization|cookie|set-cookie)$|(?:^|[-_])(?:api[-_]?key|auth(?:orization)?|token|secret|password|credential|access[-_]?key|subscription[-_]?key)(?:$|[-_])/i

export const isCredentialHeader = (name: string): boolean => CREDENTIAL_HEADER.test(name.trim())

const REQUEST_CREDENTIAL_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token|x-subscription-token)$/i

export const isRequestCredentialHeader = (name: string): boolean =>
  REQUEST_CREDENTIAL_HEADER.test(name)
