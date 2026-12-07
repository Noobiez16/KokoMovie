import { describe, expect, it } from 'vitest'
import {
  classifySourceQuality,
  rankProviderResults,
  selectAutomaticFallback,
} from '../../main/providers/source-quality'
import type { ProviderResult } from '../../main/providers/interface'

function result(
  providerId: string,
  qualityInfo: ReturnType<typeof classifySourceQuality>,
): ProviderResult {
  return {
    providerId,
    providerName: providerId,
    streams: [{ url: `https://cdn.example/${providerId}.m3u8`, quality: qualityInfo.resolutionLabel, qualityInfo }],
  }
}

describe('source quality classification', () => {
  it.each([
    'https://cdn.example/Movie.1080p.HDCAMRip/master.m3u8',
    'https://cdn.example/Movie%252EHD%252DCAM/master.m3u8',
    'https://cdn.example/Movie%2EHD%2DCAM/master.m3u8?broken=%ZZ',
    'https://cdn.example/master.m3u8?source=https%3A%2F%2Fmedia.example%2FHD-CAM%2Ffilm',
  ])('detects camera-release evidence in %s', (url) => {
    expect(classifySourceQuality({ url, resolution: 1080, mediaValidated: true }).releaseType).toBe('cam')
  })

  it('retains negative evidence even when another label claims WEB-DL', () => {
    expect(classifySourceQuality({ url: 'https://cdn.example/HDCAM/master.m3u8', declaredQuality: 'WEB-DL 1080p', resolution: 1080 }).releaseType).toBe('cam')
    expect(classifySourceQuality({ url: 'https://cdn.example/web-dl/master.m3u8', manifestText: '#EXTM3U\n# release: Movie.HD-TS.1080p', resolution: 1080 }).releaseType).toBe('telesync')
  })

  it('does not confuse ordinary transport-stream segments or movie titles with CAM evidence', () => {
    expect(classifySourceQuality({ url: 'https://cdn.example/camera/cambridge/master.m3u8', manifestText: '#EXTM3U\n#EXTINF:10,\nsegment01.ts', resolution: 1080 }).releaseType).toBe('unknown')
  })
  it('lets an explicit CAM URL override a 1080p encoding', () => {
    expect(classifySourceQuality({
      url: 'https://cdn.example/releases/cam/master.m3u8',
      resolution: 1080,
      mediaValidated: true,
    })).toMatchObject({
      resolution: 1080,
      resolutionLabel: '1080p',
      releaseType: 'cam',
      confidence: 'inferred',
      displayLabel: 'CAM',
    })
  })

  it('uses a provider-declared telesync label ahead of resolution', () => {
    expect(classifySourceQuality({
      url: 'https://cdn.example/master.m3u8',
      resolution: 1080,
      declaredQuality: 'HDTS',
      mediaValidated: true,
    })).toMatchObject({ releaseType: 'telesync', confidence: 'declared', displayLabel: 'TS' })
  })

  it('recognizes an explicit TS quality query from the extracted stream URL', () => {
    expect(classifySourceQuality({
      url: 'https://cdn.example/master.m3u8?quality=ts',
      resolution: 1080,
      mediaValidated: true,
    })).toMatchObject({ releaseType: 'telesync', confidence: 'inferred', displayLabel: 'TS' })
  })

  it('does not present resolution-only evidence as verified release quality', () => {
    expect(classifySourceQuality({
      url: 'https://cdn.example/master.m3u8',
      resolution: 1080,
      mediaValidated: true,
    })).toMatchObject({
      releaseType: 'unknown',
      confidence: 'unknown',
      displayLabel: '1080p · Unverified',
    })
  })

  it('recognizes a declared standard release', () => {
    expect(classifySourceQuality({
      url: 'https://cdn.example/master.m3u8',
      resolution: 720,
      declaredQuality: 'WEB-DL 720p',
      mediaValidated: true,
    })).toMatchObject({
      releaseType: 'standard',
      confidence: 'declared',
      displayLabel: '720p · Declared',
    })
  })
})

describe('provider quality ranking', () => {
  it('ranks non-CAM sources by resolution, retaining CAM/TS as last resort', () => {
    const standard720 = result('standard-720', classifySourceQuality({
      url: 'https://cdn.example/web-dl/master.m3u8', resolution: 720, mediaValidated: true,
    }))
    const unknown1080 = result('unknown-1080', classifySourceQuality({
      url: 'https://cdn.example/master.m3u8', resolution: 1080, mediaValidated: true,
    }))
    const cam1080 = result('cam-1080', classifySourceQuality({
      url: 'https://cdn.example/cam/master.m3u8', resolution: 1080, mediaValidated: true,
    }))
    const queryTs1080 = result('query-ts-1080', classifySourceQuality({
      url: 'https://cdn.example/master.m3u8?quality=ts', resolution: 1080, mediaValidated: true,
    }))

    expect(rankProviderResults([cam1080, queryTs1080, unknown1080, standard720]).map((item) => item.providerId))
      .toEqual(['unknown-1080', 'standard-720', 'cam-1080', 'query-ts-1080'])
  })

  it('prefers validated media before unvalidated resolution or release claims', () => {
    const validated = result('validated', classifySourceQuality({ url: 'https://x/a', resolution: 720, mediaValidated: true }))
    const unvalidated = result('unvalidated', classifySourceQuality({ url: 'https://x/web-dl/a', resolution: 2160 }))
    const cam = result('cam', classifySourceQuality({ url: 'https://x/cam/a', resolution: 2160, mediaValidated: true }))
    expect(rankProviderResults([cam, unvalidated, validated]).map((item) => item.providerId))
      .toEqual(['validated', 'unvalidated', 'cam'])
  })

  it('uses release evidence only to break equal resolution ties and preserves stable order', () => {
    const unknown = result('unknown', classifySourceQuality({ url: 'https://x/a', resolution: 2160, mediaValidated: true }))
    const standard = result('standard', classifySourceQuality({ url: 'https://x/web-dl/a', resolution: 2160, mediaValidated: true }))
    const tied = { ...standard, providerId: 'tied' }
    expect(rankProviderResults([unknown, standard, tied]).map((item) => item.providerId))
      .toEqual(['standard', 'tied', 'unknown'])
  })

  it('compares legacy 4K and 2K labels as tiers without inventing media validation', () => {
    const legacy = (providerId: string, quality: string): ProviderResult => ({
      providerId, providerName: providerId, streams: [{ url: `https://x/${providerId}`, quality }],
    })
    expect(rankProviderResults([legacy('hd', '1080p'), legacy('qhd', '2K'), legacy('uhd', '4K')]).map((item) => item.providerId))
      .toEqual(['uhd', 'qhd', 'hd'])
    expect(rankProviderResults([legacy('legacy', '4K'), result('validated', classifySourceQuality({ url: 'https://x/a', resolution: 720, mediaValidated: true }))])[0].providerId)
      .toBe('validated')
  })

  it('does not auto-fallback to a CAM that arrived before an available standard source', () => {
    const camFirst = result('cam-first', classifySourceQuality({
      url: 'https://cdn.example/hdcam/master.m3u8', resolution: 1080, mediaValidated: true,
    }))
    const standardLater = result('standard-later', classifySourceQuality({
      url: 'https://cdn.example/web-dl/master.m3u8', resolution: 720, mediaValidated: true,
    }))

    expect(selectAutomaticFallback([camFirst, standardLater], null, new Set())?.providerId)
      .toBe('standard-later')
    expect(selectAutomaticFallback([camFirst, standardLater], null, new Set(['standard-later']))?.providerId)
      .toBe('cam-first')
  })

  it('prefers streams carrying preferredAudioLang on equal resolution ties', () => {
    const quality1080Standard = classifySourceQuality({
      url: 'https://cdn.example/web-dl/master.m3u8', resolution: 1080, mediaValidated: true,
    })
    const quality1080Unknown = classifySourceQuality({
      url: 'https://cdn.example/master.m3u8', resolution: 1080, mediaValidated: true,
    })
    const quality2160Standard = classifySourceQuality({
      url: 'https://cdn.example/web-dl/4k.m3u8', resolution: 2160, mediaValidated: true,
    })

    const english1080: ProviderResult = {
      providerId: 'en-1080',
      providerName: 'English 1080',
      streams: [{ url: 'https://cdn.example/en.m3u8', quality: '1080p', qualityInfo: quality1080Standard, audioLangs: ['en'] }],
    }
    const spanish1080: ProviderResult = {
      providerId: 'es-1080',
      providerName: 'Spanish 1080',
      streams: [{ url: 'https://cdn.example/es.m3u8', quality: '1080p', qualityInfo: quality1080Unknown, audioLangs: ['spa', 'en'] }],
    }
    const french1080: ProviderResult = {
      providerId: 'fr-1080',
      providerName: 'French 1080',
      streams: [{ url: 'https://cdn.example/fr.m3u8', quality: '1080p', qualityInfo: quality1080Unknown, audioLangs: ['fr-FR'] }],
    }
    const english2160: ProviderResult = {
      providerId: 'en-2160',
      providerName: 'English 4K',
      streams: [{ url: 'https://cdn.example/4k.m3u8', quality: '4K', qualityInfo: quality2160Standard, audioLangs: ['en'] }],
    }

    expect(rankProviderResults([english1080, spanish1080], 'es-ES').map((item) => item.providerId))
      .toEqual(['es-1080', 'en-1080'])
    expect(rankProviderResults([english1080, french1080], 'fra').map((item) => item.providerId))
      .toEqual(['fr-1080', 'en-1080'])
    expect(rankProviderResults([english1080, spanish1080, english2160], 'es').map((item) => item.providerId))
      .toEqual(['en-2160', 'es-1080', 'en-1080'])
    expect(rankProviderResults([english1080, spanish1080]).map((item) => item.providerId))
      .toEqual(['en-1080', 'es-1080'])
  })

  it('prefers multi-audio streams on equal resolution, preferredAudio, and releaseRank ties', () => {
    const quality1080 = classifySourceQuality({
      url: 'https://cdn.example/web-dl/master.m3u8', resolution: 1080, mediaValidated: true,
    })
    const singleAudio: ProviderResult = {
      providerId: 'single',
      providerName: 'Single',
      streams: [{ url: 'https://cdn.example/single.m3u8', quality: '1080p', qualityInfo: quality1080, audioLangs: ['en'] }],
    }
    const multiAudio: ProviderResult = {
      providerId: 'multi',
      providerName: 'Multi',
      streams: [{ url: 'https://cdn.example/multi.m3u8', quality: '1080p', qualityInfo: quality1080, audioLangs: ['en', 'es'] }],
    }

    expect(rankProviderResults([singleAudio, multiAudio]).map((item) => item.providerId))
      .toEqual(['multi', 'single'])
    expect(rankProviderResults([singleAudio, multiAudio], 'en').map((item) => item.providerId))
      .toEqual(['multi', 'single'])
  })
})
