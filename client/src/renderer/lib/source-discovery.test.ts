import { describe, expect, it } from 'vitest'
import {
  PROGRESSIVE_1080P_UPGRADE_MS,
  PROGRESSIVE_720P_UPGRADE_MS,
  createInitialSourceStatuses,
  getProgressiveUpgradeWindowMs,
  normalizeSourceDiscoveryMode,
  rankSourceStatuses,
  shouldResolveAutomaticSource,
  type ProviderSourceStatus,
} from '../../main/providers/source-discovery'
import { classifySourceQuality } from '../../main/providers/source-quality'

describe('source discovery preferences', () => {
  it('defaults unknown stored values to progressive mode', () => {
    expect(normalizeSourceDiscoveryMode(undefined)).toBe('progressive')
    expect(normalizeSourceDiscoveryMode('broken')).toBe('progressive')
    expect(normalizeSourceDiscoveryMode('complete')).toBe('complete')
  })
})

describe('provider source statuses', () => {
  it('starts every enabled provider in searching state', () => {
    expect(createInitialSourceStatuses([
      { id: 'vixsrc', name: 'VixSrc' },
      { id: 'moviesapi', name: 'MoviesAPI' },
    ])).toEqual([
      { providerId: 'vixsrc', providerName: 'VixSrc', state: 'searching' },
      { providerId: 'moviesapi', providerName: 'MoviesAPI', state: 'searching' },
    ])
  })

  it('ranks available non-CAM sources first and terminal failures last', () => {
    const status = (
      providerId: string,
      state: ProviderSourceStatus['state'],
      qualityInfo?: ProviderSourceStatus['qualityInfo'],
    ): ProviderSourceStatus => ({ providerId, providerName: providerId, state, qualityInfo })

    const ranked = rankSourceStatuses([
      status('timed-out', 'timed-out'),
      status('cam', 'available', classifySourceQuality({ url: 'https://x/cam/a.m3u8', resolution: 1080, mediaValidated: true })),
      status('searching', 'searching'),
      status('hd', 'available', classifySourceQuality({ url: 'https://x/web-dl/a.m3u8', resolution: 720, mediaValidated: true })),
      status('unavailable', 'unavailable'),
    ])

    expect(ranked.map((item) => item.providerId))
      .toEqual(['hd', 'cam', 'searching', 'unavailable', 'timed-out'])
  })

  it('waits for pending providers below validated non-CAM 2160p', () => {
    const standard = classifySourceQuality({ url: 'https://x/web-dl/a.m3u8', resolution: 720, mediaValidated: true })
    const cam = classifySourceQuality({ url: 'https://x/cam/a.m3u8', resolution: 1080, mediaValidated: true })
    const searching: ProviderSourceStatus[] = [
      { providerId: 'a', providerName: 'A', state: 'available', qualityInfo: cam },
      { providerId: 'b', providerName: 'B', state: 'searching' },
    ]

    expect(shouldResolveAutomaticSource('progressive', standard, searching)).toBe(false)
    expect(shouldResolveAutomaticSource('progressive', cam, searching)).toBe(false)
    expect(shouldResolveAutomaticSource('complete', standard, searching)).toBe(false)
    expect(shouldResolveAutomaticSource('progressive', cam, searching.map((item) => item.state === 'searching' ? { ...item, state: 'unavailable' } : item))).toBe(true)
  })

  it.each([
    [1440, true, 'unknown', false], [2160, true, 'unknown', true],
    [2160, true, 'standard', true], [2160, false, 'standard', false],
    [2160, true, 'cam', false], [2160, true, 'telesync', false],
  ] as const)('readiness for %ip validated=%s release=%s is %s', (resolution, mediaValidated, releaseType, ready) => {
    const quality = { ...classifySourceQuality({ url: 'https://x/a', resolution, mediaValidated }), releaseType }
    const statuses: ProviderSourceStatus[] = [{ providerId: 'pending', providerName: 'Pending', state: 'searching' }]
    expect(shouldResolveAutomaticSource('progressive', quality, statuses)).toBe(ready)
    expect(shouldResolveAutomaticSource('complete', quality, statuses)).toBe(false)
    expect(shouldResolveAutomaticSource('progressive', quality, [])).toBe(true)
  })

  it('computes tiered progressive upgrade windows for validated non-CAM streams', () => {
    expect(PROGRESSIVE_1080P_UPGRADE_MS).toBe(2200)
    expect(PROGRESSIVE_720P_UPGRADE_MS).toBe(8500)

    const searching: ProviderSourceStatus[] = [{ providerId: 'pending', providerName: 'Pending', state: 'searching' }]
    const finished: ProviderSourceStatus[] = [{ providerId: 'done', providerName: 'Done', state: 'available' }]
    const makeQuality = (resolution: number, mediaValidated = true, releaseType: 'standard' | 'cam' | 'telesync' | 'unknown' = 'standard') => ({
      ...classifySourceQuality({ url: 'https://x/a', resolution, mediaValidated }),
      releaseType,
    })

    expect(getProgressiveUpgradeWindowMs('complete', makeQuality(2160), searching)).toBeNull()
    expect(getProgressiveUpgradeWindowMs('complete', makeQuality(1080), finished)).toBeNull()
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(2160, false), searching)).toBeNull()
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(2160, true, 'cam'), searching)).toBeNull()
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(1080, true, 'telesync'), searching)).toBeNull()

    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(2160), searching)).toBe(0)
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(1440), searching)).toBe(PROGRESSIVE_1080P_UPGRADE_MS)
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(1080), searching)).toBe(PROGRESSIVE_1080P_UPGRADE_MS)
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(720), searching)).toBe(PROGRESSIVE_720P_UPGRADE_MS)
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(480), searching)).toBeNull()
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(0), searching)).toBeNull()

    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(720), finished)).toBe(0)
    expect(getProgressiveUpgradeWindowMs('progressive', makeQuality(480), finished)).toBe(0)
  })
})
