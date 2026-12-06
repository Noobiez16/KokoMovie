// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoPlayer } from '../../components/player/VideoPlayer'
import { providersApi, torrentApi } from '../../api/providers'

const state = vi.hoisted(() => ({ instances: [] as any[], controls: null as any }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../api/providers', () => ({ providersApi: { list: vi.fn(async () => []), registerStreamHeaders: vi.fn(async () => {}), getStream: vi.fn() }, torrentApi: {} }))
vi.mock('../../api/playback', () => ({ playbackApi: { heartbeat: async () => {}, reportQuality: async () => {} } }))
vi.mock('../../components/player/PlayerControls', () => ({ PlayerControls: (props: any) => {
  state.controls = props
  return <><output data-testid="quality">{props.currentLevel}</output><button onClick={props.onFullscreen}>Fullscreen</button></>
} }))
vi.mock('hls.js', () => {
  class MockHls {
    static isSupported = () => true
    static Events = { MANIFEST_PARSED: 'manifest', SUBTITLE_TRACKS_UPDATED: 'subtitles', AUDIO_TRACKS_UPDATED: 'audio', AUDIO_TRACK_SWITCHED: 'audioswitch', LEVEL_SWITCHED: 'level', ERROR: 'error' }
    static ErrorDetails = { MANIFEST_LOAD_ERROR: 'manifestLoadError', MANIFEST_PARSING_ERROR: 'manifestParsingError' }
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError', OTHER_ERROR: 'otherError' }
    currentLevel = -1; subtitleTrack = -1; audioTrack = -1; audioTracks: any[] = []; config: any; media: any; url = ''; events = new Map(); destroy = vi.fn(); startLoad = vi.fn(); recoverMediaError = vi.fn()
    constructor(config: any) { this.config = config; state.instances.push(this) }
    loadSource(url: string) { this.url = url }
    attachMedia(media: any) { this.media = media }
    on(event: string, callback: any) { this.events.set(event, callback) }
    emit(event: string, data: any) {
      if (event === 'audio' && Array.isArray(data?.audioTracks)) this.audioTracks = data.audioTracks
      this.events.get(event)?.(event, data)
    }
  }
  return { default: MockHls }
})

const content = { id: 'diagnostic-film', type: 'movie', title: 'Diagnostic', durationMins: 0, seasons: [], genres: [], cast: [] } as any
const session = { sessionId: 'same-session', manifestUrl: 'https://fixture.invalid/master.m3u8', drmKeyId: null, expiresIn: 14400 }
const props = { content, episode: null, session, profileId: 'local', onClose: vi.fn(), offlineSubtitles: [], allStreams: [], sourceStatuses: [] }

beforeEach(() => {
  state.instances = []; state.controls = null
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  Object.defineProperty(HTMLMediaElement.prototype, 'textTracks', { configurable: true, get: () => ({ length: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: vi.fn(function(this: HTMLElement) {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: this }); document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve()
  }) })
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: vi.fn(() => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null }); document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve()
  }) })
})
afterEach(() => { vi.useRealTimers(); cleanup(); vi.restoreAllMocks() })
function parse() {
  const hls = state.instances[0]
  act(() => hls.emit('manifest', { levels: [{ width: 1280, height: 720, bitrate: 1500000 }, { width: 1920, height: 1080, bitrate: 4000000 }] }))
  return hls
}

describe('actual video quality lifecycle', () => {
  it('leaves keyboard shortcuts to focused controls and disables them in picture-in-picture', () => {
    const view = render(<VideoPlayer {...props} />)
    const video = view.container.querySelector('video')!
    video.currentTime = 12
    fireEvent.keyDown(screen.getByRole('button', { name: 'Fullscreen' }), { key: 'ArrowRight' })
    expect(video.currentTime).toBe(12)
    fireEvent.timeUpdate(video)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(video.currentTime).toBe(22)
    view.rerender(<VideoPlayer {...props} embedded />)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(video.currentTime).toBe(22)
  })

  it('suppresses the dismissed next-episode prompt during later time updates', () => {
    const nextEpisode = { id: 'next', title: 'Next title' } as NonNullable<Parameters<typeof VideoPlayer>[0]['nextEpisode']>
    const view = render(<VideoPlayer {...props} nextEpisode={nextEpisode} onNextEpisode={vi.fn()} autoplayNextEpisode={false} />)
    const video = view.container.querySelector('video')!
    Object.defineProperty(video, 'duration', { configurable: true, value: 100 })
    fireEvent.durationChange(video)
    video.currentTime = 85
    fireEvent.timeUpdate(video)
    const prompt = screen.getByRole('group', { name: 'player.nextEpisode' })
    fireEvent.click(prompt.querySelector('button[aria-label="common.close"]')!)
    video.currentTime = 90
    fireEvent.timeUpdate(video)
    expect(screen.queryByRole('group', { name: 'player.nextEpisode' })).toBeNull()
  })

  it('observes the current video after the stream error panel replaces the element', () => {
    const view = render(<VideoPlayer {...props} session={{ ...session, manifestUrl: 'https://fixture.invalid/video.mp4' }} />)
    const previous = view.container.querySelector('video')!
    fireEvent.error(previous)
    expect(view.container.querySelector('video')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /player.chooseAnotherSource/ }))
    const video = view.container.querySelector('video')!
    expect(video).not.toBe(previous)
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1920 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1080 })
    fireEvent.loadedMetadata(video)
    expect(state.controls.decodedHeight).toBe(1080)
  })
  it('retains genuine height-only HLS metadata when the width is unspecified', () => {
    render(<VideoPlayer {...props} />)
    act(() => state.instances[0].emit('manifest', { levels: [{ height: 720, bitrate: 1 }] }))
    expect(state.controls.levels).toEqual([{ height: 720, bitrate: 1 }])
  })
  it('does not retain direct resolution while a replacement HLS manifest is pending', () => {
    const view = render(<VideoPlayer {...props} session={{ ...session, manifestUrl: 'https://fixture.invalid/video.mp4' }} />)
    const video = view.container.querySelector('video')!
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })
    fireEvent.loadedMetadata(video)
    expect(state.controls.decodedHeight).toBe(720)
    view.rerender(<VideoPlayer {...props} />)
    expect(state.controls.decodedHeight).toBeNull()
    expect(state.controls.levels).toEqual([])
    parse()
    expect(state.controls.levels).toEqual([{ height: 720, bitrate: 1500000 }, { height: 1080, bitrate: 4000000 }])
  })
  it('classifies standard 540p without inflating it to 720p', () => {
    render(<VideoPlayer {...props} />)
    act(() => state.instances[0].emit('manifest', { levels: [{ width: 960, height: 540, bitrate: 1 }] }))
    expect(state.controls.levels).toEqual([{ height: 540, bitrate: 1 }])
  })
  it('observes intrinsic metadata and resize, ignoring window enlargement', () => {
    const view = render(<VideoPlayer {...props} session={{ ...session, manifestUrl: 'https://fixture.invalid/video.mp4' }} />)
    const video = view.container.querySelector('video')!
    expect(state.controls.decodedHeight).toBeNull()
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })
    fireEvent.loadedMetadata(video)
    expect(state.controls.decodedHeight).toBe(720)
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1920 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1080 })
    fireEvent(window, new Event('resize'))
    expect(state.controls.decodedHeight).toBe(720)
    fireEvent(video, new Event('resize'))
    expect(state.controls.decodedHeight).toBe(1080)
    fireEvent.click(screen.getByText('Fullscreen'))
    fireEvent.click(screen.getByText('Fullscreen'))
    expect(state.controls.decodedHeight).toBe(1080)
    expect(state.controls.currentLevel).toBe(-1)
    expect(video.src).toBe('https://fixture.invalid/video.mp4')
    fireEvent(video, new Event('emptied'))
    expect(state.controls.decodedHeight).toBeNull()
  })
  it('clears measured resolution and stale HLS levels on a real source change', () => {
    const view = render(<VideoPlayer {...props} />)
    parse()
    const video = view.container.querySelector('video')!
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })
    fireEvent.loadedMetadata(video)
    expect(state.controls.decodedHeight).toBe(720)
    view.rerender(<VideoPlayer {...props} session={{ ...session, manifestUrl: 'https://fixture.invalid/other.mp4' }} />)
    expect(state.controls.decodedHeight).toBeNull()
    expect(state.controls.levels).toEqual([])
    expect(state.controls.hls).toBeNull()
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1920 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1080 })
    fireEvent.loadedMetadata(video)
    expect(state.controls.decodedHeight).toBe(1080)
  })
  it('preserves media, HLS instance and manual level across DOM fullscreen entry/exit and resize', () => {
    const view = render(<VideoPlayer {...props} />)
    const hls = parse(); const video = view.container.querySelector('video')!
    video.currentTime = 24
    act(() => state.controls.onLevelChange(1))
    fireEvent.click(screen.getByText('Fullscreen'))
    act(() => window.dispatchEvent(new Event('resize')))
    expect(document.fullscreenElement).toBe(video.parentElement)
    expect(state.controls.isFullscreen).toBe(true)
    fireEvent.click(screen.getByText('Fullscreen'))
    expect(document.fullscreenElement).toBeNull()
    expect(state.controls.isFullscreen).toBe(false)
    expect(view.container.querySelector('video')).toBe(video)
    expect(video.currentTime).toBe(24)
    expect(state.instances).toHaveLength(1)
    expect(hls.destroy).not.toHaveBeenCalled()
    expect(hls.currentLevel).toBe(1)
    expect(screen.getByTestId('quality').textContent).toBe('1')
    expect(hls.config.startLevel).toBe(-1)
    expect(hls.config.abrEwmaDefaultEstimate).toBe(8_000_000)
    expect(hls.config).not.toHaveProperty('capLevelToPlayerSize')
    expect(hls.config).not.toHaveProperty('autoLevelCapping')
  })
  it('preserves manual level and HLS across embedded/full mode and late mirror collection', () => {
    const view = render(<VideoPlayer {...props} />)
    const hls = parse(); const video = view.container.querySelector('video')!
    act(() => state.controls.onLevelChange(1))
    view.rerender(<VideoPlayer {...props} embedded />)
    expect(view.container.querySelector('video')).toBe(video)
    view.rerender(<VideoPlayer {...props} allStreams={[{ providerId: 'late', providerName: 'Late', streams: [] }]} sourceStatuses={[]} />)
    expect(view.container.querySelector('video')).toBe(video)
    expect(state.instances).toHaveLength(1)
    expect(hls.currentLevel).toBe(1)
    expect(screen.getByTestId('quality').textContent).toBe('1')
  })
  it('keeps AUTO intent during ABR level reports and fullscreen', () => {
    render(<VideoPlayer {...props} />)
    const hls = parse()
    act(() => hls.emit('level', { level: 1 }))
    fireEvent.click(screen.getByText('Fullscreen'))
    expect(screen.getByTestId('quality').textContent).toBe('-1')
    expect(hls.currentLevel).toBe(-1)
    expect(state.instances).toHaveLength(1)
  })
  it('preserves direct media source, position and element across DOM fullscreen', () => {
    const view = render(<VideoPlayer {...props} session={{ ...session, manifestUrl: 'https://fixture.invalid/video.mp4' }} />)
    const video = view.container.querySelector('video')!; video.currentTime = 24
    fireEvent.click(screen.getByText('Fullscreen'))
    act(() => window.dispatchEvent(new Event('resize')))
    fireEvent.click(screen.getByText('Fullscreen'))
    expect(view.container.querySelector('video')).toBe(video)
    expect(video.src).toBe('https://fixture.invalid/video.mp4')
    expect(video.currentTime).toBe(24)
    expect(state.instances).toHaveLength(0)
  })

  it('cancels an in-flight source switch without triggering streamError and resumes playback', async () => {
    let resolvePending!: (value: { error?: string }) => void
    const cancelResolve = vi.fn().mockResolvedValue({ ok: true })
    ;(torrentApi as any).resolve = vi.fn(() => new Promise((resolve) => { resolvePending = resolve }))
    ;(torrentApi as any).cancelResolve = cancelResolve

    try {
      const view = render(
        <VideoPlayer
          {...props}
          allStreams={[{
            providerId: 'p2p-es',
            providerName: 'Torrent - Spanish-1080P',
            streams: [{ url: 'magnet:?xt=urn:btih:0123456789abcdef', quality: '1080p', audioLangs: ['es'] }],
          }]}
        />,
      )
      const video = view.container.querySelector('video')!
      const playSpy = vi.mocked(HTMLMediaElement.prototype.play)
      playSpy.mockClear()

      act(() => { void state.controls.onSourceChange('p2p-es') })
      const cancelBtn = await screen.findByRole('button', { name: 'common.cancel' })
      fireEvent.click(cancelBtn)

      expect(cancelResolve).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('player.streamError')).toBeNull()
      expect(view.container.querySelector('video')).toBe(video)
      expect(playSpy).toHaveBeenCalled()

      await act(async () => { resolvePending({ error: 'cancelled' }) })
    } finally {
      delete (torrentApi as any).resolve
      delete (torrentApi as any).cancelResolve
    }
  })

  it('re-initializes HLS and media playback when recovering from hlsError via Choose Another Source', () => {
    const view = render(<VideoPlayer {...props} />)
    const firstHls = state.instances[0]
    const firstVideo = view.container.querySelector('video')!

    act(() => firstHls.emit('error', { fatal: true, type: 'fatal' }))
    fireEvent.error(firstVideo)

    expect(screen.getByText('player.streamError')).toBeTruthy()
    expect(view.container.querySelector('video')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /player\.chooseAnotherSource/ }))

    expect(screen.queryByText('player.streamError')).toBeNull()
    const recoveredVideo = view.container.querySelector('video')!
    expect(recoveredVideo).not.toBe(firstVideo)
    expect(state.instances).toHaveLength(2)
    expect(state.instances[1].media).toBe(recoveredVideo)
    expect(state.instances[1].url).toBe(session.manifestUrl)

    const playSpy = vi.mocked(HTMLMediaElement.prototype.play)
    playSpy.mockClear()
    Object.defineProperty(recoveredVideo, 'paused', { configurable: true, value: true })
    act(() => state.controls.onPlayPause())
    expect(playSpy).toHaveBeenCalledTimes(1)
  })

  it('recognizes und track name "Español Latino" as Spanish and preserves explicit track selection across AUDIO_TRACKS_UPDATED', () => {
    render(<VideoPlayer {...props} />)
    const hls = state.instances[0]
    const tracks = [
      { lang: 'eng', name: 'English' },
      { lang: 'und', name: 'Español Latino' },
    ]

    act(() => hls.emit('audio', { audioTracks: tracks }))
    expect(state.controls.audioTracks).toEqual([
      { id: 0, name: 'English', lang: 'en' },
      { id: 1, name: 'Español Latino', lang: 'es' },
    ])
    expect(hls.audioTrack).toBe(0)

    act(() => state.controls.onAudioTrackChange(1))
    expect(hls.audioTrack).toBe(1)
    expect(state.controls.currentAudioTrack).toBe(1)

    act(() => hls.emit('audio', { audioTracks: tracks }))
    expect(hls.audioTrack).toBe(1)
    expect(state.controls.currentAudioTrack).toBe(1)
  })

  it('prefers non-P2P HLS embed over P2P torrent for the same language in crossSourceAudio', () => {
    render(
      <VideoPlayer
        {...props}
        initialProviderId="vidsrc"
        allStreams={[
          {
            providerId: 'vidsrc',
            providerName: 'VidSrc',
            streams: [{ url: 'https://fixture.invalid/en.m3u8', quality: '1080p', audioLangs: ['en'] }],
          },
          {
            providerId: 'p2p-es',
            providerName: 'Torrent - Spanish-1080P',
            streams: [{ url: 'magnet:?xt=urn:btih:abc', quality: '1080p', audioLangs: ['es'] }],
          },
          {
            providerId: 'vixsrc',
            providerName: 'VixSrc',
            streams: [{ url: 'https://fixture.invalid/multi.m3u8', quality: '1080p', audioLangs: ['en', 'es'] }],
          },
        ]}
      />,
    )

    expect(state.controls.crossSourceAudio).toEqual([
      { lang: 'es', label: 'Spanish', sourceId: 'vixsrc', sourceName: 'VixSrc' },
    ])
  })

  it('skips a single-audio vixsrc response with audioLangs: [] in tryPlayDub and proceeds to Spanish P2P candidate', async () => {
    const getStreamSpy = vi.fn().mockResolvedValue({
      providerId: 'vixsrc',
      providerName: 'VixSrc',
      streams: [{ url: 'https://fixture.invalid/en-only.m3u8', quality: '1080p', audioLangs: [] }],
    })
    const resolveSpy = vi.fn().mockResolvedValue({
      url: 'http://localhost:9999/t/spanish-0.mp4',
      transcoded: true,
      audioLang: 'es',
    })
    ;(providersApi as any).getStream = getStreamSpy
    ;(torrentApi as any).resolve = resolveSpy

    try {
      const view = render(
        <VideoPlayer
          {...props}
          content={{ ...content, tmdbId: 12 }}
          initialProviderId="vidsrc"
          allStreams={[
            {
              providerId: 'vidsrc',
              providerName: 'VidSrc',
              streams: [{ url: 'https://fixture.invalid/en.m3u8', quality: '1080p', audioLangs: ['en'] }],
            },
            {
              providerId: 'p2p-es',
              providerName: 'Torrent - Spanish-1080P',
              streams: [{ url: 'magnet:?xt=urn:btih:spanish1080p', quality: '1080p', audioLangs: ['es'] }],
            },
          ]}
        />,
      )

      act(() => {
        state.controls.onCrossSourceAudio('es', 'p2p-es')
      })

      await waitFor(() => {
        expect(view.container.querySelector('video')!.src).toBe('http://localhost:9999/t/spanish-0.mp4')
      })
      expect(getStreamSpy).toHaveBeenCalledTimes(1)
      expect(getStreamSpy).toHaveBeenCalledWith('vixsrc', expect.objectContaining({ audioLang: 'es' }))
      expect(resolveSpy).toHaveBeenCalledTimes(1)
      expect(resolveSpy).toHaveBeenCalledWith('magnet:?xt=urn:btih:spanish1080p', 'es')
    } finally {
      delete (providersApi as any).getStream
      delete (torrentApi as any).resolve
    }
  })

  it('restores the previous working source when switching a series episode to a provider with a fatal manifest error', () => {
    const episode = { id: 'ep-1', contentId: 'series-1', seasonId: 's-1', episodeNumber: 1, title: 'Pilot', description: null, durationMins: 42, s3HlsKey: null, s3ThumbnailKey: null, introStartSecs: null, introEndSecs: null, creditsStartSecs: null, airDate: null }
    const seriesContent = { id: 'series-1', type: 'series', title: 'Test Series', durationMins: 42, seasons: [{ id: 's-1', contentId: 'series-1', seasonNumber: 1, title: null, overview: null, episodes: [episode] }], genres: [], cast: [] } as any
    const workingUrl = 'https://fixture.invalid/working-ep1.m3u8'
    const deadUrl = 'https://fixture.invalid/dead-ep1.m3u8'

    const view = render(
      <VideoPlayer
        {...props}
        content={seriesContent}
        episode={episode}
        session={{ ...session, manifestUrl: workingUrl }}
        initialProviderId="vidsrc"
        allStreams={[
          { providerId: 'vidsrc', providerName: 'VidSrc', streams: [{ url: workingUrl, quality: '1080p' }] },
          { providerId: 'moviesapi', providerName: 'MoviesAPI', streams: [{ url: deadUrl, quality: '1080p' }] },
        ]}
      />,
    )

    const video = view.container.querySelector('video')!
    fireEvent.playing(video)
    expect(screen.queryByText('player.loadingVideo')).toBeNull()

    act(() => { void state.controls.onSourceChange('moviesapi') })
    expect(state.instances).toHaveLength(2)
    expect(state.instances[1].url).toBe(deadUrl)
    expect(screen.getByText('player.loadingVideo')).toBeTruthy()

    act(() => {
      state.instances[1].emit('error', {
        fatal: true,
        type: 'networkError',
        details: 'manifestLoadError',
        response: { code: 404, text: 'Not Found' },
      })
    })

    expect(state.instances).toHaveLength(3)
    expect(state.instances[2].url).toBe(workingUrl)
    expect(screen.getByText('player.sourceFailedRestored')).toBeTruthy()

    fireEvent.playing(video)
    expect(screen.queryByText('player.loadingVideo')).toBeNull()
  })

  it('restores the previous working source after the 15s initial-load timeout when a switched series provider hangs', () => {
    vi.useFakeTimers()
    const episode = { id: 'ep-2', contentId: 'series-1', seasonId: 's-1', episodeNumber: 2, title: 'Episode 2', description: null, durationMins: 44, s3HlsKey: null, s3ThumbnailKey: null, introStartSecs: null, introEndSecs: null, creditsStartSecs: null, airDate: null }
    const seriesContent = { id: 'series-1', type: 'series', title: 'Test Series', durationMins: 44, seasons: [{ id: 's-1', contentId: 'series-1', seasonNumber: 1, title: null, overview: null, episodes: [episode] }], genres: [], cast: [] } as any
    const workingUrl = 'https://fixture.invalid/working-ep2.m3u8'
    const hangingUrl = 'https://fixture.invalid/hanging-ep2.m3u8'

    const view = render(
      <VideoPlayer
        {...props}
        content={seriesContent}
        episode={episode}
        session={{ ...session, manifestUrl: workingUrl }}
        initialProviderId="vidsrc"
        allStreams={[
          { providerId: 'vidsrc', providerName: 'VidSrc', streams: [{ url: workingUrl, quality: '1080p' }] },
          { providerId: 'vixsrc', providerName: 'VixSrc', streams: [{ url: hangingUrl, quality: '1080p' }] },
        ]}
      />,
    )

    const video = view.container.querySelector('video')!
    fireEvent.playing(video)
    expect(screen.queryByText('player.loadingVideo')).toBeNull()

    act(() => { void state.controls.onSourceChange('vixsrc') })
    expect(state.instances).toHaveLength(2)
    expect(state.instances[1].url).toBe(hangingUrl)
    expect(screen.getByText('player.loadingVideo')).toBeTruthy()

    act(() => { vi.advanceTimersByTime(15000) })

    expect(state.instances).toHaveLength(3)
    expect(state.instances[2].url).toBe(workingUrl)
    expect(screen.getByText('player.sourceFailedRestored')).toBeTruthy()

    fireEvent.playing(video)
    expect(screen.queryByText('player.loadingVideo')).toBeNull()
  })

  it('falls back to another mirror or shows player.streamError instead of infinite loading when no prior source played', () => {
    const first = render(
      <VideoPlayer
        {...props}
        session={{ ...session, manifestUrl: 'https://fixture.invalid/dead-1.m3u8' }}
        initialProviderId="dead1"
        allStreams={[
          { providerId: 'dead2', providerName: 'Dead2', streams: [{ url: 'https://fixture.invalid/dead-2.m3u8', quality: '1080p' }] },
          { providerId: 'vidlink', providerName: 'VidLink', streams: [{ url: 'https://fixture.invalid/mirror.m3u8', quality: '1080p' }] },
        ]}
      />,
    )

    // User selects dead2 before any stream rendered a frame -> unpins and tries vidlink mirror.
    act(() => { void state.controls.onSourceChange('dead2') })
    expect(state.instances).toHaveLength(2)
    expect(state.instances[1].url).toBe('https://fixture.invalid/dead-2.m3u8')

    act(() => {
      state.instances[1].emit('error', {
        fatal: true,
        type: 'networkError',
        response: { code: 403, text: 'Forbidden' },
      })
    })
    expect(state.instances).toHaveLength(3)
    expect(state.instances[2].url).toBe('https://fixture.invalid/mirror.m3u8')

    first.unmount()
    state.instances = []

    render(
      <VideoPlayer
        {...props}
        session={{ ...session, manifestUrl: 'https://fixture.invalid/only-dead.m3u8' }}
        initialProviderId="vidsrc"
        allStreams={[{ providerId: 'vidsrc', providerName: 'VidSrc', streams: [{ url: 'https://fixture.invalid/only-dead.m3u8', quality: '1080p' }] }]}
        sourceStatuses={[{ providerId: 'vidsrc', providerName: 'VidSrc', state: 'available' }]}
      />,
    )

    act(() => {
      state.instances[0].emit('error', {
        fatal: true,
        type: 'networkError',
        details: 'manifestParsingError',
      })
    })
    expect(screen.queryByText('player.loadingVideo')).toBeNull()
    expect(screen.getByText('player.streamError')).toBeTruthy()
  })

  it('escalates fatal MEDIA_ERROR after 2 recoveries instead of looping indefinitely', () => {
    render(
      <VideoPlayer
        {...props}
        session={{ ...session, manifestUrl: 'https://fixture.invalid/broken-codec.m3u8' }}
        initialProviderId="vidsrc"
        allStreams={[
          { providerId: 'vidsrc', providerName: 'VidSrc', streams: [{ url: 'https://fixture.invalid/broken-codec.m3u8', quality: '1080p' }] },
          { providerId: 'vidlink', providerName: 'VidLink', streams: [{ url: 'https://fixture.invalid/healthy-mirror.m3u8', quality: '1080p' }] },
        ]}
      />,
    )

    const hls0 = state.instances[0]
    act(() => hls0.emit('error', { fatal: true, type: 'mediaError' }))
    expect(hls0.recoverMediaError).toHaveBeenCalledTimes(1)
    expect(state.instances).toHaveLength(1)

    act(() => hls0.emit('error', { fatal: true, type: 'mediaError' }))
    expect(hls0.recoverMediaError).toHaveBeenCalledTimes(2)
    expect(state.instances).toHaveLength(1)

    act(() => hls0.emit('error', { fatal: true, type: 'mediaError' }))
    expect(hls0.recoverMediaError).toHaveBeenCalledTimes(2)
    expect(state.instances).toHaveLength(2)
    expect(state.instances[1].url).toBe('https://fixture.invalid/healthy-mirror.m3u8')
  })

  it('aborts in-flight source switch and clears autoSync timers on unmount', async () => {
    let resolveList!: (list: Awaited<ReturnType<typeof providersApi.list>>) => void
    let resolveStream!: (res: any) => void
    vi.mocked(providersApi.list).mockImplementationOnce(() => new Promise((resolve) => { resolveList = resolve }))
    const previousGetStream = (providersApi as any).getStream
    ;(providersApi as any).getStream = vi.fn(() => new Promise((resolve) => { resolveStream = resolve }))
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')

    try {
      const view = render(
        <VideoPlayer
          {...props}
          content={{ ...content, tmdbId: 603 }}
          initialProviderId="vidsrc"
        />,
      )

      act(() => { void state.controls.onSourceChange('vidlink') })
      clearTimeoutSpy.mockClear()
      view.unmount()

      // Unmounting must clear the 20s getStream timeout immediately and ignore late IPC resolutions.
      expect(clearTimeoutSpy).toHaveBeenCalled()
      await act(async () => {
        resolveList([{ id: 'vidlink', name: 'VidLink', enabled: true, failures: 0, circuitOpen: false }])
        resolveStream({
          providerId: 'vidlink',
          providerName: 'VidLink',
          streams: [{ url: 'https://fixture.invalid/late.m3u8', headers: { Referer: 'https://fixture.invalid' } }],
        })
      })
      expect(providersApi.registerStreamHeaders).not.toHaveBeenCalledWith('https://fixture.invalid/late.m3u8', expect.anything())
    } finally {
      if (previousGetStream === undefined) delete (providersApi as any).getStream
      else (providersApi as any).getStream = previousGetStream
    }
  })

  it('clears pending autoSync status reset timer on unmount', () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'textTracks', {
      configurable: true,
      get: () => ({ length: 1, 0: { id: '1000', label: 'English', cues: [] }, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    })
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const view = render(
      <VideoPlayer
        {...props}
        offlineSubtitles={[{ id: 1000, name: 'English', lang: 'en', url: 'offline://dl-1/sub.vtt' }]}
      />,
    )

    act(() => { state.controls.onSubtitleChange(1000) })
    act(() => { void state.controls.onAutoSync() })
    clearTimeoutSpy.mockClear()
    view.unmount()
    expect(clearTimeoutSpy).toHaveBeenCalled()
  })
})
