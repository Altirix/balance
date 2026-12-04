import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { consumeLinkToken } from './app/link-token';
import { registerServiceWorker } from './app/pwa';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/forms.css';

// Strip the group token from the address bar before anything renders.
void consumeLinkToken();
registerServiceWorker();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
