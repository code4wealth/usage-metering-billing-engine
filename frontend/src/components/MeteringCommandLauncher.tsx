import { useContext, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowRight, ArrowUp, Check, ChevronDown, CreditCard, Gauge, KeyRound, Layers3, LoaderCircle, Plus, RotateCcw, Settings, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, Terminal, Zap } from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import { parseTokenCommand } from '../api/command';
import type { ApiMode, MeteredCall } from '../api/contracts';
import { dollars, integer, planName } from '../api/overview';
import { TenantWorkspaceContext } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './metering-command.css';

type Tokens = { input_tokens: number; output_tokens: number };
type Attempt = { key: string; tokens: Tokens };
type Outcome = { key: string; call?: MeteredCall; replayed?: boolean; error?: unknown };


const routes = [
  { name: 'Onboarding & Key Reveal', href: '#/', icon: KeyRound },
  { name: 'Overview & Quota', href: '#/dashboard', icon: Gauge },
  { name: 'Command & Simulator', href: '#/playground', icon: Terminal },
  { name: 'Usage Ledger', href: '#/ledger', icon: Activity },
  { name: 'API Keys', href: '#/keys', icon: ShieldCheck },
  { name: 'Plans & Billing', href: '#/billing', icon: CreditCard },
  { name: 'Settings', href: '#/settings', icon: Settings },
];

/** Context is optional so the disconnected hub can link to the saved-key form. */
export function MeteringCommandLauncher({ mock = false, onConnect, onModeChange, onOpenPipeline, onOpenOperations, onOpenMeter }: { mock?: boolean; onConnect?: () => void; onModeChange?: (mode: ApiMode) => void; onOpenPipeline?: () => void; onOpenOperations?: () => void; onOpenMeter?: () => void }) {
  const context = useContext(TenantWorkspaceContext);
  const [command, setCommand] = useState('120 input, 380 output');
  const [mode, setMode] = useState<'single' | 'burst' | 'checkout'>('single');
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [notice, setNotice] = useState('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef<Attempt[] | null>(null);
  const last = useRef<Attempt | null>(null);
  const inFlight = useRef(false);
  const { run, busy } = useRequest();
  const reduced = useReducedMotion();
  const report = context?.report;
  // Forget replay targets across mock fixture changes, not across ordinary report refreshes.
  const workspaceConnection = context?.connection;
  useEffect(() => { pending.current = null; last.current = null; setOutcomes([]); setUncertain(false); setRefreshFailed(false); }, [workspaceConnection]);

  async function synchronize(signal: AbortSignal) {
    if (!context) return;
    try { await context.syncUsage(signal); setRefreshFailed(false); }
    catch (error) { if (!signal.aborted) { setRefreshFailed(true); setNotice('Report refresh failed. Refresh reports below; no additional write is needed for accepted requests.'); context.onError(error); } }
  }
  function submit(replay = false) {
    if (!context) { onConnect?.(); return; }
    if (busy || inFlight.current || context.writesPaused || refreshFailed) return;
    if (mode === 'checkout' && !replay) {
      setNotice('');
      void run(async (signal) => {
        const url = await context.connection.upgrade(signal);
        signal.throwIfAborted();
        if (!url) { setNotice('Mock Checkout only. No Stripe session or payment was created; your plan is unchanged.'); return; }
        const redirect = new URL(url);
        if (redirect.protocol !== 'https:') throw new Error('Invalid Checkout URL');
        window.location.assign(redirect.href);
      }, (error) => { setNotice(errorMessage(error)); context.onError(error); });
      return;
    }
    const tokens = parseTokenCommand(command);
    if (!replay && !tokens && !pending.current) { setNotice('Use “120 input, 380 output”. Each count must be 0–1,000,000, with at least one token in total.'); return; }
    if (replay && !last.current) { setNotice('Send a successful request first, then replay its exact saved key and payload.'); return; }
    const jobs = pending.current ?? (replay ? [last.current!] : Array.from({ length: mode === 'burst' ? 5 : 1 }, () => ({ key: crypto.randomUUID(), tokens: tokens! })));
    pending.current = jobs;
    inFlight.current = true;
    setNotice(''); setOutcomes([]);
    void run(async (signal) => {
      try {
        const results: Outcome[] = await Promise.all(jobs.map(async (job) => {
          try { const result = await context.connection.execute(job.key, job.tokens, signal); return { key: job.key, ...result }; }
          catch (error) { return { key: job.key, error }; }
        }));
        signal.throwIfAborted();
        setOutcomes(results);
        // Unknown/5xx outcomes may have committed. Retain only uncertain attempts.
        const unknown = results.filter((result) => result.error && (!(result.error instanceof ApiError) || result.error.status >= 500));
        pending.current = unknown.length ? jobs.filter((job) => unknown.some((row) => row.key === job.key)) : null;
        setUncertain(unknown.length > 0);
        const accepted = results.find((result) => result.call);
        if (accepted) last.current = jobs.find((job) => job.key === accepted.key)!;
        const denied = results.find((result) => result.error instanceof ApiError && result.error.status === 401);
        if (denied) { context.onError(denied.error); return; }
        await synchronize(signal);
      } finally { inFlight.current = false; }
    }, (error) => { inFlight.current = false; if (!signalAborted(error)) { setNotice(errorMessage(error)); context.onError(error); } });
  }
  function scenarioQuota() {
    if (!context) { onConnect?.(); return; }
    if (context.previewQuota) { context.previewQuota(); pending.current = null; last.current = null; setOutcomes([]); setNotice('Isolated mock quota preview selected. Send one request to inspect its 429 / Retry-After response. No live quota was changed.'); }
    else setNotice('Live quota safety: inspect remaining quota in Overview. This action will not exhaust your account or automatically open Checkout.');
  }
  const disabled = busy || !!context?.writesPaused || refreshFailed;
  return <section className="command-hub">
    <aside className="command-rail"><a className="command-brand" href="#/dashboard" aria-label="UME overview"><Layers3 size={21} /><span>UME</span></a><nav aria-label="Command workflow">{routes.map(({ name, href, icon: Icon }) => <a key={name} href={href} title={href === '#/' ? 'Onboarding (disconnects workspace)' : name} aria-label={name} aria-current={href === '#/playground' ? 'page' : undefined}><Icon size={19} /></a>)}</nav><span className="command-secure" title="Tenant-scoped metering"><ShieldCheck size={17} /></span></aside>
    <div className="command-canvas"><header className="command-top">{!context && onModeChange && <label className="command-api-mode">API mode<select aria-label="Launcher API mode" value={mock ? 'mock' : 'live'} onChange={(event) => onModeChange(event.target.value as ApiMode)}><option value="mock">Mock API</option><option value="live">FastAPI</option></select></label>}<span>{mock ? 'MOCK SANDBOX · NO LIVE PAYMENTS' : 'TENANT METERING CONSOLE'}</span>{context && onOpenMeter && <button className="command-pipeline-link" onClick={onOpenMeter}><SlidersHorizontal size={13} />Meter Card</button>}{context && onOpenOperations && <button className="command-pipeline-link" onClick={onOpenOperations}><Layers3 size={13} />Operations Grid</button>}{context && onOpenPipeline && <button className="command-pipeline-link" onClick={onOpenPipeline}><Activity size={13} />Pipeline Canvas</button>}<button className="command-connect" onClick={() => context ? setNotice('Connected credential. Use Disconnect key below to change accounts. Only the public prefix is shown.') : onConnect?.()}>{context ? <><span className="command-online" /><code>ume_{context.connection.keyPrefix}</code><span>· {planName(context.report.subscription.plan)} ({integer(context.report.usage.api_calls_used)}/{integer(context.report.usage.api_calls_limit)})</span></> : <><Plus size={16} />Connect API Key</>}</button></header>
      <div className="command-stage"><AnimatePresence mode="wait" initial={false}>
        {!outcomes.length ? <motion.div className="command-welcome" key="welcome" initial={{ opacity: 0, y: reduced ? 0 : 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -8 }} transition={{ duration: .2 }}>
          <div className="command-emblem"><Sparkles size={43} strokeWidth={1.2} /></div><p className="command-eyebrow">Usage Metering &amp; Billing Engine · {context ? 'UTC Period Active' : 'Connect your workspace'}</p><h1>What would you like to meter?</h1><p className="command-intro">One request. Exact cost. A ledger you can inspect.</p>
          <div className="command-scenarios"><button className="command-scenario violet" disabled={disabled || uncertain} onClick={() => { setMode('single'); setCommand('120 input, 380 output'); setNotice('500-token preset selected. Press Send to meter one call. Cost uses your configured plan rates.'); }}><Zap size={22} /><strong>Meter a 500-token API call</strong><span>120 in · 380 out</span><small>4,100 µ$ at approved demo rates <ArrowRight size={13} /></small></button><button className="command-scenario cyan" disabled={disabled || uncertain} onClick={() => submit(true)}><RotateCcw size={22} /><strong>Test idempotent key replay</strong><span>Same key. Same payload.</span><small>Inspect the actual replay header <ArrowRight size={13} /></small></button><button className="command-scenario coral" disabled={disabled || uncertain} onClick={scenarioQuota}><ShieldAlert size={22} /><strong>Test quota &amp; explore Pro</strong><span>429 guardrails · Stripe Checkout</span><small>{context?.previewQuota ? 'Isolated mock quota preview' : 'Safe inspection · no auto-payment'} <ArrowRight size={13} /></small></button></div>
        </motion.div> : <motion.div className="command-results" key="results" initial={{ opacity: 0, y: reduced ? 0 : 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: .2 }}>
          <div className="command-result-heading"><span><Activity size={17} />EXECUTION RECEIPT</span><button disabled={busy || uncertain} onClick={() => setOutcomes([])}>Back to scenarios</button></div><h1>{outcomes.length > 1 ? 'Burst completed' : outcomes[0].replayed ? 'Same request. No second charge.' : outcomes[0].call ? 'Request committed.' : uncertain ? 'Request outcome unknown.' : 'Request not accepted.'}</h1>
          <div className="command-receipts" role="status">{outcomes.map((outcome) => <div className="command-receipt" key={outcome.key}>{outcome.call ? <><span className={`command-status ${outcome.replayed ? 'replay' : 'success'}`}><Check size={13} />{outcome.replayed ? '200 REPLAYED' : '200 OK'}</span><strong>{integer(outcome.call.cost_micro_usd)} µ$</strong><small>{outcome.replayed ? 'Original request cost · no new charge' : `${integer(outcome.call.total_tokens)} tokens · ${dollars(outcome.call.cost_micro_usd)}`}</small><code>{outcome.call.request_id}</code></> : <><span className="command-status failure"><ShieldAlert size={13} />{outcome.error instanceof ApiError ? `${outcome.error.status} ${outcome.error.code}` : 'Outcome unknown'}</span><p>{errorMessage(outcome.error)}</p>{outcome.error instanceof ApiError && outcome.error.retryAfter && <small>Retry-After: {outcome.error.retryAfter} seconds</small>}</>}</div>)}</div>
          {report && <div className="command-quota"><div><span>Current monthly calls {refreshFailed && '(report may be stale)'}</span><code>{integer(report.usage.api_calls_used)} / {integer(report.usage.api_calls_limit)}</code></div><progress aria-label="Current monthly call quota" value={report.usage.api_calls_used} max={report.usage.api_calls_limit} /><small>Replay snapshots are historical; this meter uses the refreshed usage report.</small></div>}
          <div className="command-next"><a href="#/ledger">Inspect in Usage Ledger <ArrowRight size={14} /></a><a href="#/billing">View Billing Summary <ArrowRight size={14} /></a></div>
        </motion.div>}
      </AnimatePresence></div>
      <div className="command-dock"><div className="command-mode"><span>{mock ? 'Mock execution' : 'Authenticated API execution'}</span><label><span className="sr-only">Execution mode</span><select value={mode} disabled={disabled || uncertain} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="single">POST /v1/usage/simulate · Single call</option><option value="burst">POST /v1/usage/simulate · 5× concurrent</option><option value="checkout">POST /subscriptions · Stripe Pro Checkout</option></select><ChevronDown size={12} /></label></div>
        <form className="command-composer" onSubmit={(e) => { e.preventDefault(); submit(); }}><label className="sr-only" htmlFor="metering-command">Token command</label><textarea id="metering-command" rows={2} value={command} disabled={disabled || uncertain || mode === 'checkout'} onChange={(e) => setCommand(e.target.value)} placeholder="120 input, 380 output" /><div className="command-dock-bottom"><div className="command-chips"><button type="button" disabled={disabled || uncertain} onClick={() => setCommand('120 input, 380 output')}>500 tok</button><button type="button" disabled={disabled || uncertain} onClick={() => setCommand('1200 input, 3800 output')}>5,000 tok</button><button type="button" disabled={disabled || uncertain || !last.current} onClick={() => submit(true)}>Replay Last Key</button></div><button className="command-send" type="submit" aria-label={uncertain ? 'Retry uncertain requests with same keys' : mode === 'checkout' ? 'Open Stripe Checkout' : 'Send metered command'} disabled={disabled}>{busy ? <LoaderCircle size={19} className="spinner" /> : <ArrowUp size={20} />}</button></div><div className="command-idem"><KeyRound size={11} /><span>{uncertain ? 'Uncertain outcome: keep this launcher open; retry retains original keys and payloads.' : mode === 'burst' ? '5 concurrent writes · 5 distinct Idempotency-Keys' : 'Idempotency-Key · generated per new request'}</span></div></form>
        {mode === 'burst' && <p className="command-hint">A burst can consume up to five calls and five times the entered tokens. Each result is shown separately.</p>}{mode === 'checkout' && <p className="command-hint">Opens hosted Checkout only. Pro access requires a verified Stripe webhook.</p>}
        {notice && <p className="command-notice" role="status">{notice}</p>}
        {refreshFailed && <button className="command-refresh" disabled={busy} onClick={() => void run(synchronize, (error) => context?.onError(error))}>Refresh reports only · no new write</button>}
        <p className="command-disclaimer">Token-count simulator—not AI inference. {context ? `${context.report.usage.period_start} → ${context.report.usage.period_end} UTC` : 'Your secret never goes into a URL or browser storage.'}</p>
      </div>
    </div>
  </section>;
}
function signalAborted(error: unknown) { return error instanceof DOMException && error.name === 'AbortError'; }
