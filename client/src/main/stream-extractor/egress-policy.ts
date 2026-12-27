import { isForbiddenProxyHostname, validateResolvedAddresses } from '../providers/network-policy.js'
import { resolvePublicAddresses } from '../providers/resilient-dns.js'

const DNS_TIMEOUT_MS = 3_000

export function validateExtractorRequestTarget(rawUrl: string, resolvedAddresses: readonly string[]): URL {
  const url = new URL(rawUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Provider extraction target is not permitted')
  }
  if (isForbiddenProxyHostname(url.hostname)) {
    throw new Error('Provider extraction cannot access private or reserved networks')
  }
  if (resolvedAddresses.length > 0) validateResolvedAddresses(resolvedAddresses)
  return url
}

export async function isExtractorRequestAllowed(rawUrl: string): Promise<boolean> {
  try {
    const url = validateExtractorRequestTarget(rawUrl, [])
    const answers = await resolvePublicAddresses(url.hostname, DNS_TIMEOUT_MS)
    validateExtractorRequestTarget(rawUrl, answers.map((answer) => answer.address))
    return true
  } catch {
    return false
  }
}
