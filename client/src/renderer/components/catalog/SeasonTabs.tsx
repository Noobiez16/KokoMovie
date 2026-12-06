import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Season } from '../../api/catalog'
import { FloatingNotchTabBar } from '../ui/FloatingNotchTabBar'

export function SeasonTabs({ seasons, selectedIndex, onSelect }: { seasons: Season[]; selectedIndex: number; onSelect: (index: number) => void }) {
  const { t } = useTranslation()
  const id = useId()
  if (!seasons.length) return null
  const items = seasons.map((season) => {
    const redundant = season.title?.toLowerCase().trim() === `season ${season.seasonNumber}`
    return {
      id: season.id,
      label: `${t('detail.season', { number: season.seasonNumber })}${season.title && !redundant ? ` — ${season.title}` : ''}`,
      ariaControls: `season-panel-${season.contentId}-${season.id}`,
      elementId: `${id}-${season.id}`,
    }
  })
  const activeId = seasons[selectedIndex]?.id ?? seasons[0].id
  return (
    <FloatingNotchTabBar
      items={items}
      activeId={activeId}
      onSelect={(seasonId) => {
        const index = seasons.findIndex((season) => season.id === seasonId)
        if (index >= 0) onSelect(index)
      }}
      semantics="tablist"
      ariaLabel={t('detail.episodes')}
      className="mb-6"
    />
  )
}
