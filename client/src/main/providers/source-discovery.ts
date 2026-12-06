import type { ProviderResult, StreamQuality } from './interface.js'
import { rankProviderResults } from './source-quality.js'

export type SourceDiscoveryMode = 'progressive' | 'complete'
export type ProviderSourceState = 'searching' | 'available' | 'unavailable' | 'timed-out'

export interface ProviderSourceStatus {
  providerId: string
  providerName: string
  state: ProviderSourceState
  qualityInfo?: StreamQuality
  error?: string
}

export function normalizeSourceDiscoveryMode(value: unknown): SourceDiscoveryMode {
  return value === 'complete' ? 'complete' : 'progressive'
}

export function createInitialSourceStatuses(
  providers: Array<{ id: string; name: string }>,
): ProviderSourceStatus[] {
  return providers.map((provider) => ({
    providerId: provider.id,
    providerName: provider.name,
    state: 'searching',
  }))
}

export function rankSourceStatuses(statuses: ProviderSourceStatus[]): ProviderSourceStatus[] {
  const byId = new Map(statuses.map((status) => [status.providerId, status]))
  const availableResults: ProviderResult[] = statuses
    .filter((status) => status.state === 'available')
    .map((status) => ({
      providerId: status.providerId,
      providerName: status.providerName,
      streams: [{
        url: '',
        quality: status.qualityInfo?.resolutionLabel ?? 'Unknown',
        qualityInfo: status.qualityInfo,
      }],
    }))
  const available = rankProviderResults(availableResults)
    .map((result) => byId.get(result.providerId)!)
  const stateRank: Record<Exclude<ProviderSourceState, 'available'>, number> = {
    searching: 0,
    unavailable: 1,
    'timed-out': 2,
  }
  const remaining = statuses
    .filter((status) => status.state !== 'available')
    .map((status, index) => ({ status, index }))
    .sort((a, b) =>
      stateRank[a.status.state as Exclude<ProviderSourceState, 'available'>]
      - stateRank[b.status.state as Exclude<ProviderSourceState, 'available'>]
      || a.index - b.index)
    .map(({ status }) => status)
  return [...available, ...remaining]
}

export function updateSourceStatus(
  statuses: ProviderSourceStatus[],
  next: ProviderSourceStatus,
): ProviderSourceStatus[] {
  return rankSourceStatuses(statuses.map((status) => status.providerId === next.providerId ? next : status))
}

export const PROGRESSIVE_1080P_UPGRADE_MS = 2200
export const PROGRESSIVE_720P_UPGRADE_MS = 8500

export function shouldResolveAutomaticSource(
  mode: SourceDiscoveryMode,
  quality: StreamQuality,
  statuses: ProviderSourceStatus[],
): boolean {
  if (mode === 'complete') return false
  const searching = statuses.some((status) => status.state === 'searching')
  if (!searching) return true
  return quality.mediaValidated
    && quality.resolution >= 2160
    && quality.releaseType !== 'cam'
    && quality.releaseType !== 'telesync'
}

export function getProgressiveUpgradeWindowMs(
  mode: SourceDiscoveryMode,
  quality: StreamQuality,
  statuses: ProviderSourceStatus[],
): number | null {
  if (
    mode === 'complete'
    || !quality.mediaValidated
    || quality.releaseType === 'cam'
    || quality.releaseType === 'telesync'
  ) {
    return null
  }
  if (shouldResolveAutomaticSource(mode, quality, statuses)) return 0
  if (quality.resolution >= 1080) return PROGRESSIVE_1080P_UPGRADE_MS
  if (quality.resolution >= 720) return PROGRESSIVE_720P_UPGRADE_MS
  return null
}
