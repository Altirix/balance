// First, as in the app (src/main.tsx).
import '../../styles/text.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from '../../app/router';
import { Parts } from './Parts';
import '../../styles/fonts.css';
import '../../styles/tokens.css';
import '../../styles/base.css';
import '../../styles/components.css';
import '../../styles/forms.css';
import '../../styles/theme.css';
import './parts.css';

// `?part=<id>` draws one part only; `?asset=1` frames each part as a standalone asset (docs pictures); `?theme=dark` draws the dark tokens, as the member's own pick does (features/theme).
const query = new URLSearchParams(location.search);
const theme = query.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <MemoryRouter>
      <Parts only={query.get('part')} asset={query.has('asset')} />
    </MemoryRouter>
  </StrictMode>,
);
