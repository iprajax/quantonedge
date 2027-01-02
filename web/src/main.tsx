import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PageGuard } from './components/CrashPage';
import './styles/theme.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PageGuard>
      <App />
    </PageGuard>
  </React.StrictMode>,
);
