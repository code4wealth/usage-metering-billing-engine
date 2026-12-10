import { StrictMode, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import type { ApiMode } from './api/contracts';
import { openingSnapshot } from './api/contracts';
import { OnboardingSplitLayout } from './components/OnboardingSplitLayout';
import { DashboardWorkspace } from './components/DashboardWorkspace';
import { workspacePages } from './components/DashboardShell';
import type { WorkspacePage } from './components/DashboardShell';
import type { Workspace } from './api/overview';
import './styles.css';
import './dashboard.css';
import './workspace.css';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
function App() {
  const route = useSyncExternalStore(subscribe, () => window.location.hash);
  const [mode, setMode] = useState<ApiMode>(import.meta.env.VITE_API_MODE === 'live' ? 'live' : 'mock');
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [snapshot, setSnapshot] = useState(openingSnapshot);
  const page = route.slice(2) as WorkspacePage;
  return <MotionConfig reducedMotion="user">{route.startsWith('#/') && Object.hasOwn(workspacePages, page)
    ? <DashboardWorkspace key={`${mode}:${workspace?.id ?? ''}`} page={page} mode={mode} onModeChange={setMode} workspace={workspace} onSnapshot={setSnapshot} />
    : <main><OnboardingSplitLayout mode={mode} onModeChange={setMode} readyTenant={workspace?.id ?? null} onReady={setWorkspace} snapshot={snapshot} onSnapshot={setSnapshot} /></main>}</MotionConfig>;
}

function mount() {
  const root = createRoot(document.getElementById('root')!);
  root.render(<StrictMode><App /></StrictMode>);
  // A browser history snapshot must not restore the one-time reveal or password fields.
  window.addEventListener('pagehide', () => root.unmount(), { once: true });
}
mount();
window.addEventListener('pageshow', (event) => { if (event.persisted) mount(); });
