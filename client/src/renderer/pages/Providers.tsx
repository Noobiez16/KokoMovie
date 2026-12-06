import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { providersApi } from '../api/providers'
import { AppLayout } from '../components/layout/AppLayout'
import { EmptyState } from '../components/ui/EmptyState'
import { ToggleSwitch } from '../components/ui/ToggleSwitch'
import { ListRowSkeleton } from '../components/ui/Skeleton'

type Provider = Awaited<ReturnType<typeof providersApi.list>>[number]
const PROVIDERS_KEY = ['providers'] as const
const RECOMMENDED = ['vidbinge', 'vidsrc', 'vidsrc-su']

export function ProvidersPage() {
  const { t } = useTranslation()
  const { data: providers, isLoading, isError, refetch } = useQuery({
    queryKey: PROVIDERS_KEY,
    queryFn: providersApi.list,
    staleTime: 60 * 1000,
  })

  return (
    <AppLayout>
      <div className="km-page">
        <h1 className="mb-8 text-3xl font-semibold tracking-tight sm:text-4xl">{t('providers.title')}</h1>

        {isError && <EmptyState title={t('ui.providersLoadError')} action={<button className="km-button-secondary" onClick={() => void refetch()}>{t('common.retry')}</button>} />}
        {isLoading && <ListRowSkeleton count={4} ariaLabel={t('providers.loading')} />}
        {providers && providers.length > 0 && (
          <ul className="divide-y divide-[var(--km-control)] overflow-hidden rounded-xl bg-[var(--km-panel)] px-5 sm:px-6">
            {providers.map((provider) => <ProviderRow key={provider.id} provider={provider} />)}
          </ul>
        )}
        {providers?.length === 0 && <EmptyState title={t('providers.empty')} />}

      </div>
    </AppLayout>
  )
}

function ProviderRow({ provider }: { provider: Provider }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { isPending, isError, mutate } = useMutation({
    mutationFn: async (enabled: boolean) => {
      const result = await providersApi.toggle(provider.id, enabled)
      if (!result.ok) throw new Error('Provider preference was not saved')
      return enabled
    },
    onSuccess: async (enabled) => {
      await qc.cancelQueries({ queryKey: PROVIDERS_KEY })
      qc.setQueryData<Provider[]>(PROVIDERS_KEY, (current) =>
        current?.map((item) => item.id === provider.id ? { ...item, enabled } : item),
      )
    },
  })

  return (
    <li className="py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-semibold">{provider.name}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {provider.circuitOpen && <span className="mt-1 text-amber-300">{t('providers.temporarilyUnavailable')}</span>}
            {RECOMMENDED.includes(provider.id) && <span className="mt-1 text-[var(--km-accent-hover)]">{t('providers.recommended')}</span>}
          </div>
        </div>
        <div className="shrink-0">
          <ToggleSwitch checked={provider.enabled} onChange={mutate} disabled={isPending} label={provider.name} />
        </div>
      </div>
      {isPending && <p role="status" className="mt-2 text-xs text-[var(--km-text-muted)]">{t('common.saving')}</p>}
      {isError && <p role="alert" className="mt-2 text-xs text-red-300">{t('common.failedToSave')}</p>}
    </li>
  )
}
