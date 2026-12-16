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

// `?theme=dark` draws the dark tokens, as the member's own pick does (features/theme).
const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <MemoryRouter>
      <Parts />
    </MemoryRouter>
  </StrictMode>,
);
