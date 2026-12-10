import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Code2, CreditCard, KeyRound, Layers3, LoaderCircle, Maximize2, MessageSquare, Play, Plus, RotateCcw, ShieldCheck, Sparkles, Terminal, Webhook, X } from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import type { MeteredCall } from '../api/contracts';
import { dollars, integer, planName } from '../api/overview';
import { meteringSteps, previewNodeStates, responseNodeStates, webhookSteps } from '../api/pipeline';
import type { NodeState } from '../api/pipeline';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './metering-pipeline.css';

type Attempt = { key: string; tokens: { input_tokens: number; output_tokens: number } };
type Receipt = { kind: 'actual'; call?: MeteredCall; replayed?: boolean; error?: unknown } | { kind: 'preview'; code: string; detail: string };
const idle = (): NodeState[] => Array<NodeState>(5).fill('idle');

function pause(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', aborted); resolve(); }, milliseconds);
    function aborted() { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }
    signal.addEventListener('abort', aborted, { once: true });
  });
}

export function MeteringPipelineCanvas({ mock = false, onCommandHub }: { mock?: boolean; onCommandHub: () => void }) {
  const context = useTenantWorkspace();
  const { connection, report } = context;
  const [pipeline, setPipeline] = useState<'metering' | 'webhook'>('metering');
  const [view, setView] = useState<'spec' | 'live'>('spec');
  const [input, setInput] = useState('120');
  const [output, setOutput] = useState('380');
  const [idem, setIdem] = useState<string>(() => crypto.randomUUID());
  const [states, setStates] = useState<NodeState[]>(idle);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [notice, setNotice] = useState('Select a node to inspect its contract. Failure previews never submit a request.');
  const [selected, setSelected] = useState<number | null>(null);
  const [copilot, setCopilot] = useState(true);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [copied, setCopied] = useState(false);
  const last = useRef<Attempt | null>(null);
  const pending = useRef<Attempt | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<(HTMLElement | null)[]>([]);
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();
  const steps = pipeline === 'metering' ? meteringSteps : webhookSteps;
  const blocked = busy || context.writesPaused || refreshFailed;
  useEffect(() => {
    last.current = null; pending.current = null; setReceipt(null); setStates(idle()); setUncertain(false); setRefreshFailed(false);
  }, [connection]);
  function switchPipeline() {
    if (busy || uncertain) return;
    setPipeline((current) => current === 'metering' ? 'webhook' : 'metering'); setReceipt(null); setStates(idle()); setSelected(null); setView('spec');
    setNotice('Webhook mode is a contract walkthrough only. Signed Stripe delivery must originate from the provider/CLI; no signing secret belongs in the browser.');
  }
  async function synchronize(signal: AbortSignal) {
    try { await context.syncUsage(signal); if (!signal.aborted) setRefreshFailed(false); }
    catch (error) { if (!signal.aborted) { setRefreshFailed(true); setNotice('Report refresh failed. Retry reports only; do not repeat an accepted write.'); context.onError(error); } }
  }
  async function illustrate(target: NodeState[], signal: AbortSignal) {
    setStates(idle());
    for (let i = 0; i < target.length; i++) {
      if (!reduced) await pause(130, signal);
      signal.throwIfAborted();
      setStates((previous) => previous.map((state, index) => index === i ? target[i] : state));
    }
  }
  function execute(replay = false) {
    if (blocked) return;
    if (pipeline === 'webhook') { setNotice('No webhook is submitted from this browser. Use Stripe CLI with your private listener secret and inspect provider deliveries; then refresh workspace reports.'); return; }
    if (replay && !last.current) { setNotice('Fire a successful request first. Replay uses that exact key and payload.'); return; }
    const body = { input_tokens: Number(input), output_tokens: Number(output) };
    if (!pending.current && !replay && (!/^\d+$/.test(input) || !/^\d+$/.test(output) || !Object.values(body).every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000) || body.input_tokens + body.output_tokens === 0 || idem.length < 8 || idem.length > 128 || idem.includes('\0'))) {
      setNotice('Enter whole token counts from 0 to 1,000,000 (at least one token total), and an 8–128 character Idempotency-Key without NUL.'); return;
    }
    const attempt = pending.current ?? (replay ? last.current! : { key: idem, tokens: body });
    pending.current = attempt; setCopied(false); setView('live'); setReceipt(null); setStates(idle()); setNotice('Request in flight. Internal server stages are not streamed; the sequence will be illustrated after the response.');
    void run(async (signal) => {
      let outcome: Extract<Receipt, { kind: 'actual' }>;
      try {
        const result = await connection.execute(attempt.key, attempt.tokens, signal);
        signal.throwIfAborted();
        outcome = { kind: 'actual', ...result };
        last.current = attempt; pending.current = null; setUncertain(false);
      } catch (error) {
        signal.throwIfAborted();
        outcome = { kind: 'actual', error };
        const unknown = !(error instanceof ApiError) || error.status >= 500;
        pending.current = unknown ? attempt : null; setUncertain(unknown);
      }
      setReceipt(outcome);
      await illustrate(responseNodeStates(!!outcome.replayed, outcome.error), signal);
      setNotice(outcome.error ? 'Response-derived illustration only. No server span timing or database rollback proof is available from this API.' : outcome.replayed ? 'Replay confirmed by response header. Quota and ledger stages are skipped in this illustration; the original cost is not a new charge.' : 'Success response received. Nodes illustrate the documented path, not measured server spans.');
      if (outcome.error instanceof ApiError && outcome.error.status === 401) { context.onError(outcome.error); return; }
      await synchronize(signal);
    }, (error) => { setNotice(errorMessage(error)); context.onError(error); });
  }
  function inject(index: number) {
    if (blocked || uncertain) return;
    const codes = pipeline === 'metering' ? ['401 invalid_api_key', '402 billing_past_due', '422 idempotency_key_reuse', '429 quota_calls_exceeded', '500 write failure'] : ['400 invalid_signature', 'Duplicate delivery', 'Provider unavailable', 'Binding mismatch', 'Receipt write failure'];
    setView('spec'); setSelected(index); setStates(previewNodeStates(index));
    setReceipt({ kind: 'preview', code: codes[index], detail: 'Local illustration only. No HTTP request, database change, subscription transition or verified rollback occurred.' });
    setNotice(index >= 2 && pipeline === 'metering' ? 'Expected contract: a failed usage transaction leaves no committed claim, reservation or ledger row. This local preview does not prove the server executed that rollback.' : 'Local failure walkthrough. Downstream nodes are visually skipped; workspace reports are unchanged.');
  }
  function inspect(index: number) {
    setSelected(index);
    setNotice(`Contract review: ${steps[index].invariant}. Verify Step opens the documented rule; it does not execute or certify an individual database stage.`);
  }
  async function copyTrace() {
    if (receipt?.kind !== 'actual' || !receipt.call) return;
    try { await navigator.clipboard.writeText(receipt.call.request_id); setCopied(true); }
    catch { setNotice('Clipboard unavailable. Select the request ID manually in Active Run Trace.'); }
  }
  function focusNode(index: number) {
    nodeRefs.current[index]?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest', inline: 'center' });
    nodeRefs.current[index]?.focus({ preventScroll: true });
  }
  const trace = receipt?.kind === 'preview' ? `PREVIEW · ${receipt.code}` : receipt?.kind === 'actual' ? receipt.error instanceof ApiError ? `${receipt.error.status} ${receipt.error.code}` : receipt.error ? 'Outcome unknown' : receipt.replayed ? '200 Replayed' : '200 OK' : busy ? 'Awaiting response' : 'No run yet';
  return <section className="pipeline-studio">
    <header className="pipeline-header"><div className="pipeline-heading"><a href="#/dashboard" aria-label="Return to Overview"><ArrowLeft size={17} /></a><span className="pipeline-brand"><Layers3 size={20} /></span><div><h1>Metering &amp; Billing Pipeline</h1><span>{connection.workspace.name} · {planName(report.subscription.plan)} Plan</span></div></div><div className="pipeline-header-actions"><button onClick={onCommandHub}><Terminal size={13} />Command Hub</button><a href="#/billing"><CreditCard size={13} />Upgrade Pro</a><button disabled={busy || uncertain} onClick={switchPipeline}><Webhook size={13} />{pipeline === 'metering' ? 'Stripe Webhooks' : 'Usage Metering'}</button><button className="pipeline-primary" disabled={blocked || pipeline === 'webhook'} onClick={() => execute()}><Plus size={14} />{busy ? 'Running…' : uncertain ? 'Retry Same Request' : 'Fire Request'}</button></div></header>
    <div className="pipeline-layout"><aside className="pipeline-inspector"><div className="pipeline-mode" role="group" aria-label="Pipeline display mode"><button aria-pressed={view === 'spec'} onClick={() => setView('spec')}><Code2 size={12} />Spec View</button><button aria-pressed={view === 'live'} onClick={() => setView('live')}><Activity size={12} />Live Run</button></div><p className="pipeline-inspector-label">{mock ? 'MOCK WORKSPACE · IN-MEMORY' : 'AUTHENTICATED TENANT WORKSPACE'}</p>
      <details open><summary>Active Run Trace <ChevronDown size={12} /></summary><span className={`pipeline-trace-badge ${receipt?.kind === 'preview' ? 'preview' : receipt?.kind === 'actual' && receipt.error ? 'error' : ''}`}>{busy && <LoaderCircle size={12} className="spinner" />}{trace}</span>{receipt?.kind === 'actual' && receipt.call && <><code className="pipeline-trace-id">{receipt.call.request_id}</code><button className="pipeline-copy" onClick={() => void copyTrace()}>{copied ? 'Copied' : 'Copy request ID'}</button><p>{integer(receipt.call.total_tokens)} tokens · {integer(receipt.call.cost_micro_usd)} µ$<br />{dollars(receipt.call.cost_micro_usd)}{receipt.replayed && <><br />Original cost · no new charge</>}</p></>}{receipt?.kind === 'actual' && !!receipt.error && <p>{errorMessage(receipt.error)}{receipt.error instanceof ApiError && receipt.error.retryAfter && <><br />Retry-After: {receipt.error.retryAfter}s</>}</p>}{receipt?.kind === 'preview' && <p>{receipt.detail}</p>}<p>Response-derived illustration. Not a live server span trace.</p></details>
      <details open><summary>Payload &amp; Headers <ChevronDown size={12} /></summary><div className="pipeline-token-fields"><label>input_tokens<input aria-label="Pipeline input tokens" inputMode="numeric" value={input} disabled={busy || uncertain} onChange={(e) => setInput(e.target.value)} /></label><label>output_tokens<input aria-label="Pipeline output tokens" inputMode="numeric" value={output} disabled={busy || uncertain} onChange={(e) => setOutput(e.target.value)} /></label></div><label className="pipeline-idem-label">Idempotency-Key<input aria-label="Pipeline idempotency key" value={idem} disabled={busy || uncertain} onChange={(e) => setIdem(e.target.value)} /></label><button className="pipeline-new-key" disabled={busy || uncertain} onClick={() => { setIdem(crypto.randomUUID()); setCopied(false); }}><RotateCcw size={11} />New request key</button><p>No secret credential is displayed. Tenant identity is fixed by the authenticated session.</p></details>
      <details><summary>Pricing &amp; Quota Rules <ChevronDown size={12} /></summary><dl><dt>Input µ$ / 1M</dt><dd>{report.pricing ? integer(report.pricing.input_rate_micro_per_million) : 'Unavailable'}</dd><dt>Output µ$ / 1M</dt><dd>{report.pricing ? integer(report.pricing.output_rate_micro_per_million) : 'Unavailable'}</dd><dt>Monthly calls</dt><dd>{integer(report.usage.api_calls_used)} / {integer(report.usage.api_calls_limit)}</dd><dt>Monthly tokens</dt><dd>{integer(report.usage.tokens_used)} / {integer(report.usage.tokens_limit)}</dd></dl><p>Configured current rates. Historical replay costs come from the stored snapshot.</p></details>
      <details><summary>6-Screen Quick Jump <ChevronDown size={12} /></summary><nav aria-label="Pipeline tenant journey">{[['Onboarding', '#/'], ['Overview', '#/dashboard'], ['Simulator', '#/playground'], ['Usage Ledger', '#/ledger'], ['API Keys', '#/keys'], ['Billing', '#/billing']].map(([name, href], i) => <a key={name} href={href} title={i === 0 ? 'Return to onboarding and disconnect' : name}>{i + 1}. {name}<ArrowRight size={11} /></a>)}</nav></details>
      {selected !== null && <div className="pipeline-selected"><header><span>CONTRACT INSPECTION</span><button aria-label="Close node inspection" onClick={() => setSelected(null)}><X size={13} /></button></header><strong>{steps[selected].title}</strong><code>{steps[selected].contract}</code><p>{steps[selected].invariant} · Source-backed specification, not a runtime verification result.</p></div>}
    </aside>
    <main className="pipeline-canvas-area"><div className="pipeline-canvas-label"><span><i />{pipeline === 'metering' ? 'POST /v1/usage/simulate' : 'POST /webhooks/stripe'}</span><button onClick={() => { if (viewport.current) viewport.current.scrollTo({ left: 0, top: 0, behavior: reduced ? 'auto' : 'smooth' }); }}><Maximize2 size={12} />Reset view</button></div><div className="pipeline-evidence-banner"><ShieldCheck size={12} />{view === 'spec' ? 'Specification mode · Simulate Fail is a no-write local preview.' : pipeline === 'webhook' ? 'Webhook inspection only · signed delivery requires Stripe CLI/provider.' : 'Live request mode · node sequence is illustrated after the response, not instrumented timing.'}</div>
      <div className="pipeline-scroll" ref={viewport} tabIndex={0} role="region" aria-label="Scrollable metering pipeline"><div className="pipeline-graph"><svg className="pipeline-connectors" viewBox="0 0 1600 850" aria-hidden="true"><defs><marker id="pipeline-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#6366f1" /></marker></defs>{[0, 1, 2, 3].map((i) => {
        const x = 285 + i * 310, y = 165 + i * 74;
        return <g key={i}><path d={`M${x},${y} C${x + 26},${y} ${x + 29},${y + 74} ${x + 55},${y + 74}`} fill="none" stroke="#6366f1" strokeWidth="1.5" markerEnd="url(#pipeline-arrow)" opacity={states[i + 1] === 'skipped' ? .2 : .75} />{busy && !reduced && <motion.path d={`M${x},${y} C${x + 26},${y} ${x + 29},${y + 74} ${x + 55},${y + 74}`} fill="none" stroke="#b1b5ff" strokeWidth="2" strokeDasharray="4 8" animate={{ strokeDashoffset: [24, 0] }} transition={{ duration: 1, repeat: Infinity, ease: 'linear' }} />}</g>;
      })}</svg>
      {steps.map((step, i) => <motion.article key={`${pipeline}-${i}`} ref={(node) => { nodeRefs.current[i] = node; }} tabIndex={0} aria-label={`Step ${i + 1}: ${step.title}, ${states[i]}`} className={`pipeline-node ${states[i]} ${selected === i ? 'selected' : ''}`} style={{ left: 30 + i * 310, top: 45 + i * 74 }} initial={{ opacity: 0, y: reduced ? 0 : 8 }} animate={{ opacity: states[i] === 'skipped' ? .35 : 1, y: 0 }} transition={{ duration: .2, delay: reduced ? 0 : i * .035 }}><i className="pipeline-port in" /><i className="pipeline-port out" /><header><span>0{i + 1} / {step.invariant}</span><button aria-label={`Inspect ${step.title}`} onClick={() => inspect(i)}><Code2 size={12} /></button></header><h2>{step.title}</h2><span className={`pipeline-node-state ${states[i]}`}>{states[i] === 'passed' ? <Check size={10} /> : states[i] === 'stopped' ? <X size={10} /> : <span className="pipeline-state-dot" />}{states[i] === 'passed' ? receipt?.kind === 'preview' ? 'Preview pass' : 'Response-inferred' : states[i]}</span><h3>Description</h3><p>{step.description}</p>{view === 'spec' && <code className="pipeline-node-contract">{step.contract}</code>}<h3>Output</h3><p className="pipeline-node-output">{step.output}</p><footer><button disabled={blocked || uncertain} onClick={() => inject(i)}>Simulate Fail</button><button className="pipeline-primary" onClick={() => inspect(i)}>Verify Step</button></footer></motion.article>)}
      </div></div>
      <div className="pipeline-bottom-bar"><span>Scroll or use keyboard to explore the canvas</span><div>{steps.map((step, i) => <button key={step.title} aria-label={`Focus node ${i + 1}`} onClick={() => focusNode(i)}>{i + 1}</button>)}</div><span>{mock ? 'Mock workspace' : 'Live tenant'} · no trace timings</span></div>
    </main></div>
    <aside className={`pipeline-copilot ${copilot ? 'expanded' : ''}`} aria-label="Pipeline Trace Copilot"><header><span><Sparkles size={14} />Pipeline Trace Copilot</span><button aria-label={copilot ? 'Collapse pipeline copilot' : 'Expand pipeline copilot'} aria-expanded={copilot} onClick={() => setCopilot(!copilot)}>{copilot ? <ChevronDown size={15} /> : <ChevronUp size={15} />}</button></header><AnimatePresence initial={false}>{copilot && <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: reduced ? 0 : .18 }}><div className="pipeline-chat"><span><MessageSquare size={12} />Scenario guide · not an AI agent</span><p>Want to inspect idempotency and atomic quota rules?</p><small>Real requests can consume quota. Local failure previews do not.</small></div><div className="pipeline-copilot-actions"><button className="pipeline-primary" disabled={blocked || pipeline === 'webhook'} onClick={() => execute()}><Play size={12} />{uncertain ? 'Retry same key & payload' : 'Run all 5 steps'}</button><button disabled={blocked || uncertain || !last.current || pipeline === 'webhook'} onClick={() => execute(true)}><RotateCcw size={12} />Test Duplicate Key Replay</button></div><p className="pipeline-copilot-notice" role="status">{notice}</p>{uncertain && <p className="pipeline-uncertain">Outcome uncertain: keep this view open to retry the retained key and payload. Navigating away loses this retry state.</p>}{refreshFailed && <button className="pipeline-report-retry" disabled={busy} onClick={() => void run(synchronize, context.onError)}>Refresh reports only · no write</button>}<div className="pipeline-copilot-links"><a href="#/ledger">Inspect ledger <ArrowRight size={11} /></a><a href="#/billing">Billing <ArrowRight size={11} /></a></div></motion.div>}</AnimatePresence></aside>
  </section>;
}
