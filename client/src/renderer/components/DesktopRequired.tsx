import { useTranslation } from 'react-i18next'
import kokoLogoMark from '../assets/koko-logo-mark.png'

export function DesktopRequired() {
  const { t } = useTranslation()
  return (
    <main className="min-h-screen bg-km-bg flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-lg p-8 text-center">
        <img
          src={kokoLogoMark}
          alt="KokoMovie"
          className="mx-auto mb-6 h-20 w-auto object-contain drop-shadow-[0_2px_16px_rgba(111,214,255,0.28)]"
        />
        <h1 className="text-2xl font-semibold text-km-text">{t('ui.desktopRequiredTitle')}</h1>
        <p className="mt-4 text-sm leading-6 text-km-text-muted">{t('ui.desktopRequiredDescription')}</p>
        <p className="mt-6 text-sm leading-6 text-km-text">{t('ui.desktopRequiredDevHint', { command: 'npm run dev' })}</p>
      </div>
    </main>
  )
}
