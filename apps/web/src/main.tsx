import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { consumeLinkToken, watchLinkToken } from './app/link-token';
import { registerServiceWorker } from './app/pwa';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

// Strip the group token from the address bar before anything renders.
void consumeLinkToken();
watchLinkToken();
registerServiceWorker();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
