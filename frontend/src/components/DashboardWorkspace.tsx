import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, FlaskConical, KeyRound, LockKeyhole, RefreshCw } from 'lucide-react';
import { connectWorkspace } from '../api/dashboard';
import { mockConnection, mockReport, previewAccount, previewProActiveAccount } from '../api/dashboardMock';
import type { MockBillingPreview } from './ThreeTierPlanModal';
import { ApiError, errorMessage, keyFormat } from '../api/contracts';
import type { ApiMode, UsageSnapshot } from '../api/contracts';
import { dollars, previewStates } from '../api/overview';
import type { DashboardConnection, DashboardReport, PreviewState, Workspace } from '../api/overview';
import { DashboardShell } from './DashboardShell';
import type { WorkspacePage } from './DashboardShell';
import { TokenCostOverview } from './TokenCostOverview';
import { KeysView } from './WorkspaceViews';
import { PrimaryButton, useRequest } from './ui';
import { TenantWorkspaceContext } from './TenantWorkspaceContext';
import { TelemetryAuditLogView } from './TelemetryAuditLogView';
import { MeteringCommandLauncher } from './MeteringCommandLauncher';
const MeteringPipelineCanvas = lazy(() => import('./MeteringPipelineCanvas').then((module) => ({ default: module.MeteringPipelineCanvas })));
const MeteringOperationsGrid = lazy(() => import('./MeteringOperationsGrid').then((module) => ({ default: module.MeteringOperationsGrid })));
const DeveloperQuotaOverview = lazy(() => import('./DeveloperQuotaOverview').then((module) => ({ default: module.DeveloperQuotaOverview })));
const MeteringAnalyticsBento = lazy(() => import('./MeteringAnalyticsBento').then(module => ({ default: module.MeteringAnalyticsBento })));
const FrostedWorkspaceOverview = lazy(() => import('./FrostedWorkspaceOverview').then((module) => ({ default: module.FrostedWorkspaceOverview })));
const TenantSettingsPage = lazy(() => import('./TenantSettingsPage').then((module) => ({ default: module.TenantSettingsPage })));
const MeterUsageActionCard = lazy(() => import('./MeterUsageActionCard').then((module) => ({ default: module.MeterUsageActionCard })));
const PlansBillingPage = lazy(() => import('./PlansBillingPage').then((module) => ({ default: module.PlansBillingPage })));
const ThreeTierPlanModal = lazy(() => import('./ThreeTierPlanModal').then((module) => ({ default: module.ThreeTierPlanModal })));

interface Props {
  page: WorkspacePage; mode: ApiMode; workspace: Workspace | null; onModeChange: (mode: ApiMode) => void;
  onSnapshot: (value: UsageSnapshot) => void;
}

export function DashboardWorkspace({ page, mode, workspace, onModeChange, onSnapshot }: Props) {
  const demo = mode === 'mock' && !workspace;
  const [seed] = useState(() => demo ? previewAccount('healthy') : null);
  const [overviewView, setOverviewView] = useState<'analytics' | 'developer' | 'bento' | 'frosted'>('analytics');
  const [simulatorView, setSimulatorView] = useState<'command' | 'pipeline' | 'operations' | 'meter'>('command');
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [scenario, setScenario] = useState<PreviewState>('healthy');
  const [report, setReport] = useState<DashboardReport | null>(() => seed && mockReport(seed));
  const session = useRef<DashboardConnection | null>(null);
  const demoSession = useRef<DashboardConnection | null>(null);
  if (seed && !demoSession.current) demoSession.current = mockConnection(seed);
  const connection = demoSession.current ?? session.current;
  const password = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const lastRollover = useRef('');
  const { run, busy } = useRequest();
  useEffect(() => () => { session.current = null; }, []);

  function disconnect() {
    session.current = null; setReport(null);
    setMessage(''); setError(''); setNeedsRefresh(false);
  }
  function failed(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) disconnect();
    const code = reason instanceof ApiError ? `${reason.status} ${reason.code} · ` : '';
    const retry = reason instanceof ApiError && reason.code.startsWith('quota_') && reason.retryAfter ? ` Retry-After: ${reason.retryAfter}s.` : '';
    setError(`${code}${errorMessage(reason)}${retry}`);
  }
  function selectScenario(value: PreviewState) {
    const account = previewAccount(value);
    demoSession.current = mockConnection(account); setScenario(value); setReport(mockReport(account));
    setError(''); setMessage(''); setNeedsRefresh(false);
  }
  function previewMockBilling(next: MockBillingPreview) {
    if (!demo) return;
    if (next === 'pro_active') {
      const account = previewProActiveAccount();
      demoSession.current = mockConnection(account);
      setScenario('warning');
      setReport(mockReport(account));
      setError(''); setMessage(''); setNeedsRefresh(false);
      return;
    }
    selectScenario(next);
  }
  async function read(client: DashboardConnection, signal: AbortSignal) {
    const next = await client.report(signal);
    signal.throwIfAborted(); setReport(next); setNeedsRefresh(false);
    if (workspace?.id === client.workspace.id) onSnapshot({ usage: next.usage, costMicroUsd: next.billing.usage_cost_micro_usd });
  }
  function refresh() {
    if (!connection) return;
    setError(''); setMessage('');
    void run((signal) => read(connection, signal), failed);
  }
  useEffect(() => {
    const end = report?.usage.period_end;
    if (!end || busy || lastRollover.current === end) return;
    let timer: number;
    function schedule() {
      const delay = Date.parse(end!) - Date.now();
      if (delay <= 0) { lastRollover.current = end!; refresh(); }
      else timer = window.setTimeout(schedule, Math.min(delay, 2_000_000_000));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [report, busy]);

  function authenticate(e: FormEvent) {
    e.preventDefault();
    const key = password.current!.value.trim(); password.current!.value = '';
    if (!keyFormat.test(key)) { setError('Enter the complete ume_ key you saved.'); return; }
    setError('');
    void run(async (signal) => {
      const client = await connectWorkspace(mode, key, workspace, signal);
      await read(client, signal);
      signal.throwIfAborted();
      session.current = client;
      // Connecting is read-only; a metered call requires an explicit Send action.
    }, failed);
  }
  function upgrade() {
    if (!connection || report?.subscription.plan !== 'free') return;
    setError(''); setMessage('');
    void run(async (signal) => {
      const url = await connection.upgrade(signal); signal.throwIfAborted();
      if (url) window.location.assign(url);
      else {
        const price = dollars(report.proOffer?.base_price_micro_usd ?? 49_000_000, true);
        setMessage(`Checkout preview: Pro is ${price}/month. No payment was taken. Your workspace is still on Free.`);
      }
    }, failed);
  }

  return <TenantWorkspaceContext.Provider value={report && connection ? { report, connection, onError: failed, writesPaused: busy || needsRefresh, previewQuota: demo ? () => selectScenario('exhausted') : undefined, syncUsage: async (signal) => { setNeedsRefresh(true); await read(connection, signal); } } : null}><DashboardShell page={page} workspace={connection?.workspace ?? workspace} mode={mode} report={report} modeLocked={!!workspace || !!session.current}
    busy={busy} onModeChange={onModeChange} onUpgrade={upgrade}>
    {error && <p id="dashboard-error" className="dash-message error" role="alert">{error}{needsRefresh && ' Refresh reports to see the accepted call.'}</p>}
    {message && page !== 'billing' && <p className="dash-message" role="status">{message}</p>}
    {report && connection ? <>
      {page === 'dashboard' && (overviewView === 'frosted'
        ? <Suspense fallback={<p role="status">Loading frosted workspace…</p>}><FrostedWorkspaceOverview mock={mode === 'mock'} onAnalytics={() => setOverviewView('analytics')} /></Suspense>
        : overviewView === 'bento'
          ? <Suspense fallback={<p role="status">Loading metering analytics…</p>}><MeteringAnalyticsBento onBack={() => setOverviewView('analytics')} /></Suspense>
          : overviewView === 'developer'
            ? <Suspense fallback={<p role="status">Loading developer overview…</p>}><DeveloperQuotaOverview mock={mode === 'mock'} onAnalytics={() => setOverviewView('analytics')} /></Suspense>
            : <TokenCostOverview onFrosted={() => setOverviewView('frosted')} onBento={() => setOverviewView('bento')} onDeveloper={() => setOverviewView('developer')} />)}
      {page === 'playground' && (simulatorView === 'meter'
        ? <Suspense fallback={<p role="status">Loading metering card…</p>}><MeterUsageActionCard mock={mode === 'mock'} onCommandHub={() => setSimulatorView('command')} /></Suspense>
        : simulatorView === 'operations'
          ? <Suspense fallback={<p role="status">Loading operations grid…</p>}><MeteringOperationsGrid mock={mode === 'mock'} onCommandHub={() => setSimulatorView('command')} /></Suspense>
          : simulatorView === 'pipeline'
            ? <Suspense fallback={<p role="status">Loading pipeline canvas…</p>}><MeteringPipelineCanvas mock={mode === 'mock'} onCommandHub={() => setSimulatorView('command')} /></Suspense>
            : <MeteringCommandLauncher mock={mode === 'mock'} onOpenMeter={() => setSimulatorView('meter')} onOpenPipeline={() => setSimulatorView('pipeline')} onOpenOperations={() => setSimulatorView('operations')} />)}
      {page === 'ledger' && <TelemetryAuditLogView key={connection.workspace.id} />}
      {page === 'keys' && <KeysView key={connection.workspace.id} report={report} connection={connection} mock={mode === 'mock'} onKeyCreated={refresh} />}
      {page === 'billing' && <Suspense fallback={<p role="status">Loading plans &amp; billing…</p>}><PlansBillingPage mock={mode === 'mock'} busy={busy} statusMessage={message} onUpgrade={upgrade} onOpenModal={() => setPlanModalOpen(true)} /></Suspense>}
      {page === 'settings' && <Suspense fallback={<p role="status">Loading tenant settings…</p>}><TenantSettingsPage mock={mode === 'mock'} onDisconnect={disconnect} /></Suspense>}
      {planModalOpen && <Suspense fallback={null}><ThreeTierPlanModal mock={mode === 'mock'} onClose={() => setPlanModalOpen(false)} onPreviewMockBilling={demo ? previewMockBilling : undefined} /></Suspense>}
      <footer className="report-tools"><button onClick={refresh} disabled={busy}><RefreshCw size={13} />Refresh reports</button>
        {!demo && <button onClick={disconnect} disabled={busy}><LockKeyhole size={13} />Disconnect key</button>}</footer>
    </> : <>{page === 'playground' && <MeteringCommandLauncher mock={mode === 'mock'} onModeChange={onModeChange} onConnect={() => { password.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); password.current?.focus(); }} />}<section className="dash-card workspace-view connect-view"><div className="connect-mark"><KeyRound size={22} /></div><h2>Connect your saved key</h2>
      <p>{page === 'playground' ? 'Connect first, then explicitly send a token-count command.' : 'Read the current UTC month’s usage and billing reports.'} Your key stays in memory until you leave the workspace.</p>
      <form onSubmit={authenticate} className="tenant-form"><div className="field"><label htmlFor="dashboard-key">Saved API key</label><div className="input-shell"><KeyRound size={16} /><input id="dashboard-key" ref={password} type="password" autoComplete="off" spellCheck={false} required disabled={busy} placeholder="ume_…" aria-describedby={error ? 'dashboard-error' : undefined} /></div></div>
        <PrimaryButton busy={busy}>Read current quota</PrimaryButton></form></section></>}
    {demo && <label className="preview-switch"><FlaskConical size={14} /><span>Preview State:</span><select value={scenario} aria-label="Preview State" disabled={busy} onChange={(e) => selectScenario(e.target.value as PreviewState)}>
      {Object.entries(previewStates).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select><ChevronDown size={13} /></label>}
  </DashboardShell></TenantWorkspaceContext.Provider>;
}
