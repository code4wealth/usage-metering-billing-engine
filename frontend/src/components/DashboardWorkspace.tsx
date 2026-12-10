import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, FlaskConical, KeyRound, LockKeyhole, RefreshCw } from 'lucide-react';
import { connectWorkspace } from '../api/dashboard';
import { mockConnection, mockReport, previewAccount } from '../api/dashboardMock';
import { ApiError, errorMessage, keyFormat } from '../api/contracts';
import type { ApiMode, MeteredCall, UsageSnapshot } from '../api/contracts';
import { previewStates } from '../api/overview';
import type { DashboardConnection, DashboardReport, PreviewState, Workspace } from '../api/overview';
import { DashboardShell } from './DashboardShell';
import type { WorkspacePage } from './DashboardShell';
import { OverviewDashboard } from './OverviewDashboard';
import { BillingView, KeysView, LedgerView, SimulatorView } from './WorkspaceViews';
import { PrimaryButton, useRequest } from './ui';

interface Props {
  page: WorkspacePage; mode: ApiMode; workspace: Workspace | null; onModeChange: (mode: ApiMode) => void;
  onSnapshot: (value: UsageSnapshot) => void;
}

export function DashboardWorkspace({ page, mode, workspace, onModeChange, onSnapshot }: Props) {
  const demo = mode === 'mock' && !workspace;
  const [seed] = useState(() => demo ? previewAccount('healthy') : null);
  const [scenario, setScenario] = useState<PreviewState>('healthy');
  const [report, setReport] = useState<DashboardReport | null>(() => seed && mockReport(seed));
  const session = useRef<DashboardConnection | null>(null);
  const demoSession = useRef<DashboardConnection | null>(null);
  if (seed && !demoSession.current) demoSession.current = mockConnection(seed);
  const connection = demoSession.current ?? session.current;
  const password = useRef<HTMLInputElement>(null);
  const attempt = useRef('');
  const [call, setCall] = useState<MeteredCall | null>(null);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const lastRollover = useRef('');
  const { run, busy } = useRequest();
  useEffect(() => () => { session.current = null; }, []);

  function disconnect() {
    session.current = null; attempt.current = ''; setReport(null); setCall(null);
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
    demoSession.current = mockConnection(account); attempt.current = ''; setScenario(value); setReport(mockReport(account));
    setError(''); setMessage(''); setCall(null); setNeedsRefresh(false);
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

  async function meter(client: DashboardConnection, signal: AbortSignal) {
    attempt.current ||= crypto.randomUUID();
    let result: MeteredCall;
    try { result = await client.simulate(attempt.current, signal); }
    catch (reason) {
      // The subscription or quota may have changed since the last report. 402 and quota 429 allow reads.
      if (reason instanceof ApiError && (reason.status === 402 || reason.code.startsWith('quota_'))) {
        await read(client, signal).catch(() => {});
      }
      throw reason;
    }
    signal.throwIfAborted(); attempt.current = '';
    setNeedsRefresh(true); // A failed follow-up read is retried without submitting a second call.
    try { await read(client, signal); }
    finally {
      if (!signal.aborted) {
        setCall(result);
        setMessage(`Request ${result.request_id.slice(0, 8)}… succeeded · ${result.total_tokens} tokens · ${result.cost_micro_usd.toLocaleString('en-US')} µ$.`);
      }
    }
  }
  function simulate() {
    if (!connection || needsRefresh) return;
    setError(''); setMessage(''); setCall(null);
    void run((signal) => meter(connection, signal), failed);
  }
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
      if (page === 'playground') await meter(client, signal);
    }, failed);
  }
  function upgrade() {
    if (!connection || report?.subscription.plan !== 'free') return;
    setError(''); setMessage('');
    void run(async (signal) => {
      const url = await connection.upgrade(signal); signal.throwIfAborted();
      if (url) window.location.assign(url);
      else setMessage('Checkout preview: Pro is $49/month. No payment was taken. Your workspace is still on Free.');
    }, failed);
  }

  return <DashboardShell page={page} workspace={connection?.workspace ?? workspace} mode={mode} report={report} modeLocked={!!workspace || !!session.current}
    busy={busy} onModeChange={onModeChange} onUpgrade={upgrade}>
    {error && <p id="dashboard-error" className="dash-message error" role="alert">{error}{needsRefresh && ' Refresh reports to see the accepted call.'}</p>}
    {message && !(page === 'playground' && call && message.startsWith('Request ')) && <p className="dash-message" role="status">{message}</p>}
    {report && connection ? <>
      {page === 'dashboard' && <OverviewDashboard report={report} workspace={connection.workspace} keyPrefix={connection.keyPrefix} busy={busy || needsRefresh} onSimulate={simulate} />}
      {page === 'playground' && <SimulatorView call={call} onSimulate={simulate} busy={busy || needsRefresh} />}
      {page === 'ledger' && <LedgerView key={report.history.items[0]?.id ?? 'empty'} first={report.history} load={connection.history} onError={failed} />}
      {page === 'keys' && <KeysView report={report} />}{page === 'billing' && <BillingView report={report} />}
      <footer className="report-tools"><button onClick={refresh} disabled={busy}><RefreshCw size={13} />Refresh reports</button>
        {!demo && <button onClick={disconnect} disabled={busy}><LockKeyhole size={13} />Disconnect key</button>}</footer>
    </> : <section className="dash-card workspace-view connect-view"><div className="connect-mark"><KeyRound size={22} /></div><h2>Connect your saved key</h2>
      <p>{page === 'playground' ? 'Send a metered call with 120 input and 380 output tokens.' : 'Read the current UTC month’s usage and billing reports.'} Your key stays in memory until you leave the workspace.</p>
      <form onSubmit={authenticate} className="tenant-form"><div className="field"><label htmlFor="dashboard-key">Saved API key</label><div className="input-shell"><KeyRound size={16} /><input id="dashboard-key" ref={password} type="password" autoComplete="off" spellCheck={false} required disabled={busy} placeholder="ume_…" aria-describedby={error ? 'dashboard-error' : undefined} /></div></div>
        <PrimaryButton busy={busy}>{page === 'playground' ? 'Send metered call' : 'Read current quota'}</PrimaryButton></form></section>}
    {demo && <label className="preview-switch"><FlaskConical size={14} /><span>Preview State:</span><select value={scenario} aria-label="Preview State" disabled={busy} onChange={(e) => selectScenario(e.target.value as PreviewState)}>
      {Object.entries(previewStates).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select><ChevronDown size={13} /></label>}
  </DashboardShell>;
}
