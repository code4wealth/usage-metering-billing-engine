import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, FlaskConical, KeyRound, LockKeyhole, RefreshCw } from 'lucide-react';
import { connectWorkspace } from '../api/dashboard';
import { mockConnection, mockReport, previewAccount } from '../api/dashboardMock';
import { mockAccount } from '../api/mock';
import { ApiError, errorMessage, keyFormat, sampleTokens } from '../api/contracts';
import type { ApiMode, UsageSnapshot } from '../api/contracts';
import { dollars, previewStates } from '../api/overview';
import type { DashboardConnection, DashboardReport, PreviewState, Workspace } from '../api/overview';
import type { Composition, Run } from '../api/workspace';
import { DashboardShell } from './DashboardShell';
import type { WorkspacePage } from './DashboardShell';
import { TenantWorkspaceContext } from './TenantWorkspaceContext';
import type { Batch } from './TenantWorkspaceContext';
import { OverviewDashboard } from './OverviewDashboard';
import { ApiSimulatorPage } from './ApiSimulatorPage';
import { UsageLedgerPage } from './UsageLedgerPage';
import { ApiKeysPage } from './ApiKeysPage';
import { PlansBillingPage } from './PlansBillingPage';
import { WorkspaceDialog } from './WorkspaceControls';
import { PrimaryButton, useRequest } from './ui';

interface Props {
  page: WorkspacePage; mode: ApiMode; workspace: Workspace | null; onModeChange: (mode: ApiMode) => void; onSnapshot: (value: UsageSnapshot) => void;
}
const sampleBatch = (): Batch => ({ requests: [{ key: crypto.randomUUID(), tokens: sampleTokens }], credential: 'Session key' });

export function DashboardWorkspace({ page, mode, workspace, onModeChange, onSnapshot }: Props) {
  const demo = mode === 'mock' && !workspace;
  const [seed] = useState(() => demo ? previewAccount('healthy') : null);
  const fixtures = useRef(new Map<PreviewState, ReturnType<typeof previewAccount>>());
  if (seed) fixtures.current.set('healthy', seed);
  const [scenario, setScenario] = useState<PreviewState>('healthy');
  const [client, setClient] = useState<DashboardConnection | null>(() => seed && mockConnection(seed));
  const [report, setReport] = useState<DashboardReport | null>(() => seed && mockReport(seed));
  const [runs, setRuns] = useState<Run[]>([]), [lastCommitted, setCommitted] = useState<Composition | null>(null);
  const [pending, setPending] = useState<Batch | null>(null), [stale, setStale] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [provider, setProvider] = useState<{ action: 'checkout' | 'portal'; url: string | null } | null>(null);
  const password = useRef<HTMLInputElement>(null), lastRollover = useRef('');
  const { run, busy } = useRequest();

  function clearSessionData() {
    setCommitted(null); setRuns([]); setPending(null); setStale(false); setProvider(null); setError(''); setMessage(''); lastRollover.current = '';
  }
  function disconnect() { setClient(null); setReport(null); clearSessionData(); }
  function failed(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) disconnect();
    const code = reason instanceof ApiError ? `${reason.status} ${reason.code} · ` : '';
    const retry = reason instanceof ApiError && reason.code.startsWith('quota_') && reason.retryAfter ? ` Retry-After: ${reason.retryAfter}s.` : '';
    setError(`${code}${errorMessage(reason)}${retry}`);
  }
  function perform(task: (signal: AbortSignal) => Promise<void>, onError = failed) {
    setError(''); setMessage(''); void run(task, onError);
  }
  function selectScenario(value: PreviewState) {
    const account = fixtures.current.get(value) ?? previewAccount(value); fixtures.current.set(value, account);
    clearSessionData(); setScenario(value);
    if (account.keys.some((k) => k.prefix === account.rootPrefix && k.status === 'active')) {
      setClient(mockConnection(account)); setReport(mockReport(account));
    } else disconnect();
  }
  async function read(connection: DashboardConnection, signal: AbortSignal) {
    const next = await connection.report(signal); signal.throwIfAborted(); setReport(next); setStale(false);
    if (workspace?.id === connection.workspace.id) onSnapshot({ usage: next.usage, costMicroUsd: next.billing.usage_cost_micro_usd });
  }
  async function reloadAfterWrite(signal: AbortSignal) {
    if (client) { setStale(true); await read(client, signal); }
  }
  function refresh() { if (client) perform((signal) => read(client, signal)); }
  useEffect(() => {
    const end = report?.usage.period_end;
    if (!end || busy || lastRollover.current === end) return;
    let timer: number;
    function schedule() {
      const delay = Date.parse(end!) - Date.now();
      if (delay <= 0) { lastRollover.current = end!; refresh(); }
      else timer = window.setTimeout(schedule, Math.min(delay, 2_000_000_000));
    }
    schedule(); return () => clearTimeout(timer);
  }, [report, busy]);
  useEffect(() => {
    if (mode !== 'live' || !client || busy) return;
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', visible); return () => document.removeEventListener('visibilitychange', visible);
  }, [client, busy]);

  async function sendBatch(connection: DashboardConnection, batch: Batch, override: string | undefined, signal: AbortSignal, overview = false) {
    // Verify a pasted key once, before any writes or latency measurements in this batch.
    if (override !== undefined) await connection.checkCredential?.(override, signal);
    setPending(batch);
    const results = await Promise.allSettled(batch.requests.map(async (composition): Promise<Run> => {
      const started = performance.now(), at = new Date().toISOString();
      const result = await connection.send(composition, override, signal);
      return { ...result, ...composition, at, id: crypto.randomUUID(), latency: performance.now() - started, credential: batch.credential };
    }));
    signal.throwIfAborted();
    const received = results.flatMap((r) => r.status === 'fulfilled' ? [r.value] : []);
    const success = received.filter((r) => r.status === 200).at(-1);
    if (success) setCommitted({ key: success.key, tokens: success.tokens });
    const unknown = batch.requests.filter((_, i) => {
      const result = results[i];
      return result.status === 'rejected' || result.value.status >= 500;
    });
    setPending(unknown.length ? { ...batch, requests: unknown } : null);
    const first = received[0];
    try {
      if (success || received.some((r) => r.status === 402 || (r.status === 429 && 'error' in r.body && r.body.error.code.startsWith('quota_')))) {
        if (success) setStale(true);
        await read(connection, signal);
      }
    } finally {
      // The launchpad can be revisited as soon as the response is shown. Publish its snapshot first.
      if (!signal.aborted) setRuns((old) => [...received.slice().reverse(), ...old].slice(0, 5));
    }
    if (unknown.length) {
      setError('The write outcome is uncertain. Retry with the same idempotency key and payload.'); return;
    }
    if (first && overview) {
      if ('error' in first.body) throw new ApiError(first.status, first.body.error.code, first.headers['retry-after']);
      setMessage(`Request ${first.body.request_id.slice(0, 8)}… succeeded · ${first.body.total_tokens} tokens · ${first.body.cost_micro_usd.toLocaleString('en-US')} µ$.`);
    }
  }
  function send(batch: Batch, override?: string) { if (client && !stale) perform((signal) => sendBatch(client, batch, override, signal)); }
  function simulate() { if (client && !stale) perform((signal) => sendBatch(client, pending ?? sampleBatch(), undefined, signal, true)); }
  function authenticate(e: FormEvent) {
    e.preventDefault(); const key = password.current!.value.trim(); password.current!.value = '';
    if (!keyFormat.test(key)) { setError('Enter the complete ume_ key you saved.'); return; }
    perform(async (signal) => {
      const connection = demo ? mockConnection(await mockAccount(key, signal, fixtures.current.get(scenario)), key.slice(4, 12)) : await connectWorkspace(mode, key, workspace, signal);
      await read(connection, signal); setClient(connection);
      if (page === 'playground') await sendBatch(connection, sampleBatch(), undefined, signal);
    });
  }
  function openProvider(action: 'checkout' | 'portal') {
    if (!client) return;
    perform(async (signal) => {
      const url = await (action === 'checkout' ? client.upgrade(signal) : client.portal(signal)); signal.throwIfAborted();
      if (page === 'dashboard' && action === 'checkout') {
        if (url) window.location.assign(url);
        else setMessage(`Checkout preview: Pro is ${dollars(report!.plans.find((p) => p.code === 'pro')!.base_price_micro_usd, true)}/month. No payment was taken. Your workspace is still on Free.`);
      } else setProvider({ action, url });
    });
  }
  const identity = client && report ? { ...client.workspace, name: report.profile.name } : workspace;
  return <DashboardShell page={page} workspace={identity} mode={mode} report={report} modeLocked={!!workspace || (!!client && !demo)}
    busy={busy} onModeChange={onModeChange} onUpgrade={() => openProvider('checkout')} onResolve={() => openProvider('portal')}
    controls={demo && <label className="preview-switch"><FlaskConical size={14} /><span>Preview State:</span><select value={scenario} aria-label="Preview State" disabled={busy} onChange={(e) => selectScenario(e.target.value as PreviewState)}>
      {Object.entries(previewStates).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select><ChevronDown size={13} /></label>}>
    {error && <p id="dashboard-error" className="dash-message error" role="alert">{error}{stale && ' Refresh reports to see the accepted change.'}</p>}
    {message && <p className="dash-message" role="status">{message}</p>}
    {report && client ? <TenantWorkspaceContext.Provider value={{ client, report, mode, busy, stale, lastCommitted, pending, runs, send, perform, reloadAfterWrite,
      fail: failed, disconnect, openProvider, selectFixture: demo ? selectScenario : undefined }}>
      <motion.div key={`${page}:${scenario}`} initial={{ opacity: .7, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .16 }}>
        {page === 'dashboard' && <OverviewDashboard report={report} workspace={identity!} keyPrefix={client.keyPrefix} busy={busy || stale || (!!pending && pending.credential !== 'Session key')} onSimulate={simulate} />}
        {page === 'playground' && <ApiSimulatorPage />}{page === 'ledger' && <UsageLedgerPage />}{page === 'keys' && <ApiKeysPage />}{page === 'billing' && <PlansBillingPage />}
      </motion.div>
      <footer className="report-tools"><button onClick={refresh} disabled={busy}><RefreshCw size={13} />Refresh reports</button>
        {!demo && <button onClick={disconnect} disabled={busy}><LockKeyhole size={13} />Disconnect key</button>}</footer>
    </TenantWorkspaceContext.Provider> : <section className="dash-card workspace-view connect-view"><div className="connect-mark"><KeyRound size={22} /></div><h2>Connect your saved key</h2>
      <p>{page === 'playground' ? 'Send a metered call with 120 input and 380 output tokens.' : 'Read the current UTC month’s usage and billing reports.'} Your key stays in memory until you leave the workspace.</p>
      <form onSubmit={authenticate} className="tenant-form"><div className="field"><label htmlFor="dashboard-key">Saved API key</label><div className="input-shell"><KeyRound size={16} /><input id="dashboard-key" ref={password} type="password" autoComplete="off" spellCheck={false} required disabled={busy} placeholder="ume_…" aria-describedby={error ? 'dashboard-error' : undefined} /></div></div>
        <PrimaryButton busy={busy}>{page === 'playground' ? 'Send metered call' : 'Read current quota'}</PrimaryButton></form></section>}
    {provider && <WorkspaceDialog title={provider.action === 'checkout' ? 'Hosted Stripe Checkout' : 'Stripe customer portal'} close={() => setProvider(null)}>
      {provider.url ? <><p>Your hosted session is ready. Stripe confirms any changes by webhook.</p><code className="code-block">{provider.url}</code>
        <a className="dash-button primary" href={provider.url}>Continue to Stripe →</a></> : <><p>Local preview. No Stripe session was created and no payment was taken.</p>
        <p>{provider.action === 'checkout' ? 'Preview checkout.session.completed in Plans & Billing to activate Pro.' : 'Use the invoice.paid preview in Plans & Billing to resolve the payment.'}</p>
        <a className="dash-button secondary" href="#/billing" onClick={() => setProvider(null)}>Go to billing →</a></>}
    </WorkspaceDialog>}
  </DashboardShell>;
}
