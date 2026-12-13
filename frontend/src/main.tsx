// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './styles/tokens.css';
import './styles/global.css';
import './styles/app.css';
import './styles/mobile-cocodot.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isNativeApp } from './local/amapKeys';
import { initWebAppIcon } from './utils/appIcon';
import { initLiquidGlassPointer } from './utils/liquidGlass';

initLiquidGlassPointer();
initWebAppIcon();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </ErrorBoundary>
  </StrictMode>,
);

if (
  import.meta.env.PROD &&
  !isNativeApp() &&
  window.isSecureContext &&
  'serviceWorker' in navigator
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((failure: unknown) => {
      console.warn('Unable to register the offline page', failure);
    });
  }, { once: true });
}
