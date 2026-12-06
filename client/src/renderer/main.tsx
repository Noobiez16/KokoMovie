import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import { DesktopRequired } from './components/DesktopRequired'
import { queryClient } from './api/queryClient'
import { LocaleBootstrap } from './i18n/LocaleBootstrap'
import { createDevBrowserElectronApi } from './lib/dev-browser-bridge'
import './i18n'
import './styles/globals.css'

if (
  typeof window !== 'undefined' &&
  !window.electronAPI &&
  import.meta.env.DEV &&
  window.location?.port === '5173'
) {
  window.electronAPI = createDevBrowserElectronApi()
}


const root = document.getElementById('root')
if (!root) throw new Error('#root element not found')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LocaleBootstrap queryClient={queryClient}>
        <HashRouter>
          {window.electronAPI ? <App /> : <DesktopRequired />}
        </HashRouter>
      </LocaleBootstrap>
    </QueryClientProvider>
  </StrictMode>,
)
