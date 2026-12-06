import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Episode } from '../../api/catalog'

interface Props {
  nextEpisode: Episode
  onPlay: () => void
  onDismiss: () => void
  autoplayDelaySecs?: number
  autoplayEnabled?: boolean
}

export function NextEpisodeOverlay({ nextEpisode, onPlay, onDismiss, autoplayDelaySecs = 10, autoplayEnabled = true }: Props) {
  const { t } = useTranslation()
  const [remaining, setRemaining] = useState(autoplayDelaySecs)
  const onPlayRef = useRef(onPlay)

  useEffect(() => {
    onPlayRef.current = onPlay
  }, [onPlay])

  useEffect(() => {
    setRemaining(autoplayDelaySecs)
    if (!autoplayEnabled) return
    let next = autoplayDelaySecs
    const timer = setInterval(() => {
      next = Math.max(0, next - 1)
      setRemaining(next)
      if (next === 0) {
        clearInterval(timer)
        onPlayRef.current()
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [autoplayDelaySecs, autoplayEnabled, nextEpisode.id])

  return (
    <div role="group" aria-label={t('player.nextEpisode')} className="absolute bottom-28 right-3 z-20 w-[min(18rem,calc(100%-1.5rem))] rounded-xl border border-white/15 bg-black/85 p-4 shadow-lg backdrop-blur-md sm:right-6">
      <p className="mb-1.5 text-xs font-semibold text-white/75">{t('player.nextEpisode')}</p>
      <p className="text-white font-semibold text-sm mb-3 line-clamp-2">{nextEpisode.title}</p>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onPlay}
          className="flex-1 cursor-pointer rounded-lg bg-violet-300 px-4 py-2 text-sm font-semibold text-violet-950 hover:bg-violet-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        >
          {t('common.play')}{autoplayEnabled ? ` (${remaining}s)` : ''}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('common.close')}
          title={t('common.close')}
          className="cursor-pointer rounded-lg bg-white/10 px-3.5 py-2 text-sm text-white hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        >
          ✕
        </button>
      </div>

      {/* Progress bar */}
      {autoplayEnabled && <div className="h-1 bg-white/15 rounded-full mt-3 overflow-hidden">
        <div
          className="h-full rounded-full bg-violet-300 motion-safe:transition-all motion-safe:duration-1000"
          style={{ width: `${((autoplayDelaySecs - remaining) / autoplayDelaySecs) * 100}%` }}
        />
      </div>}
    </div>
  )
}
