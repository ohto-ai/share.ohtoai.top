import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SiteProvider } from './context/SiteContext';
import { ToastProvider } from './context/ToastContext';
import './styles/base.css';
import './styles/public.css';
import './styles/admin.css';

const queryTheme = new URLSearchParams(window.location.search).get('theme');
const storedTheme = window.localStorage.getItem('share-theme');
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

document.documentElement.dataset.theme =
  queryTheme === 'light' || queryTheme === 'dark'
    ? queryTheme
    : storedTheme === 'light' || storedTheme === 'dark'
      ? storedTheme
      : prefersDark
        ? 'dark'
        : 'light';

if (queryTheme === 'light' || queryTheme === 'dark') {
  const url = new URL(window.location.href);
  url.searchParams.delete('theme');
  window.history.replaceState(null, '', url);
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element');
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <SiteProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SiteProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);