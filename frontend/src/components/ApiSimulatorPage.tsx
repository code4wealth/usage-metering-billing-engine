import { useRef, useState } from 'react';
import { ArrowRight, Layers, RotateCcw, Shuffle } from 'lucide-react';
import { keyFormat, sampleTokens } from '../api/contracts';
import { billingPaused, dollars, integer, maskedPrefix } from '../api/overview';
import { roundedCost, validTokens } from '../api/workspace';
import type { AuditEntry, Composition, Tokens } from '../api/workspace';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { PanelTitle } from './WorkspaceControls';
import { Pipeline, RequestInspector } from './RequestInspector';

const presets = ['200 Normal Call', '200 Idempotent Replay', '422 Payload Mismatch', '429 Quota Exhausted', '402 Billing Blocked'] as const;
type Preset = typeof presets[number];
export function ApiSimulatorPage() {
  const { client, report, runs, pending, send, lastCommitted, busy, stale, selectFixture } = useTenantWorkspace();
  const { usage, subscription } = report, plan = report.plans.find((p) => p.code === subscription.plan)!;
  const blocked = billingPaused(subscription.status);
  const [preset, setPreset] = useState<Preset>(blocked ? presets[4] : usage.api_calls_used >= usage.api_calls_limit ? presets[3] : presets[0]);
  const [key, setKey] = useState<string>(() => crypto.randomUUID()), [tokens, setTokens] = useState<Tokens>({ ...sampleTokens });
  const [credential, setCredential] = useState('Session key'), [pasted, setPasted] = useState(false), secret = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(''), [burst, setBurst] = useState('distinct'), [hint, setHint] = useState('');
  const active = runs.find((r) => r.id === selected) ?? runs[0];
  const recent = report.history.items[0] as Partial<AuditEntry> | undefined;
  const prior = lastCommitted ?? (selectFixture && recent?.idempotency_key && Date.now() - Date.parse(recent.requested_at!) < 86400_000
    ? { key: recent.idempotency_key, tokens: { input_tokens: recent.input_tokens!, output_tokens: recent.output_tokens! } } : null);
  function replay(mismatch: boolean) {
    if (!prior) { setHint('Send a normal call first to commit an idempotency key.'); return; }
    setKey(prior.key); setTokens(mismatch ? { ...prior.tokens, output_tokens: prior.tokens.output_tokens === 1_000_000 ? 999_999 : prior.tokens.output_tokens + 1 } : { ...prior.tokens });
  }
  function choose(value: Preset) {
    setHint(''); setPreset(value);
    if (value === presets[1] || value === presets[2]) { replay(value === presets[2]); return; }
    setKey(crypto.randomUUID()); setTokens({ ...sampleTokens });
    if (value === presets[4] && !blocked) {
      if (selectFixture) selectFixture('past_due'); else setHint('A past_due or unpaid entitlement is required. Check Plans & Billing.');
    } else if (value === presets[3] && blocked) {
      if (selectFixture) selectFixture('exhausted'); else setHint('Resolve the billing block first. Quota checks run after the billing gate.');
    } else if (value === presets[3] && usage.api_calls_used < usage.api_calls_limit) {
      const needed = Math.max(1, usage.tokens_limit - usage.tokens_used + 1);
      if (needed <= 2_000_000) setTokens({ input_tokens: Math.min(needed, 1_000_000), output_tokens: Math.max(0, needed - 1_000_000) });
      else if (selectFixture) selectFixture('exhausted'); else setHint('This workspace has more tokens remaining than one request can consume.');
    } else if (value === presets[0] && selectFixture && (blocked || usage.api_calls_used >= usage.api_calls_limit || usage.tokens_limit - usage.tokens_used < 500)) selectFixture('healthy');
  }
  const valid = validTokens(tokens), total = tokens.input_tokens + tokens.output_tokens;
  const priced = valid && Number.isSafeInteger(plan.input_rate_micro_per_million) && Number.isSafeInteger(plan.output_rate_micro_per_million);
  const cost = priced ? roundedCost(tokens, plan) : null;
  const keyValid = /^[\x20-\x7e]{8,128}$/.test(key) && key === key.trim() && !keyFormat.test(key);
  const ready = !busy && !stale && (credential !== 'Pasted test key' || pasted);
  const known = key === prior?.key ? prior : runs.find((run) => run.status === 200 && run.key === key);
  const commitExpected = keyValid && valid && !blocked && credential !== 'Invalid / revoked key' && usage.api_calls_used < usage.api_calls_limit && usage.tokens_used + total <= usage.tokens_limit && !known;
  const mismatch = known && (tokens.input_tokens !== known.tokens.input_tokens || tokens.output_tokens !== known.tokens.output_tokens);
  function dispatch(count: number) {
    const override = credential === 'Pasted test key' ? secret.current!.value.trim() : credential === 'Invalid / revoked key' ? 'invalid-test-key' : undefined;
    const credentialLabel = credential === 'Pasted test key' && keyFormat.test(override ?? '') ? `Pasted · ${maskedPrefix(override!.slice(4, 12))}` : credential;
    if (pending && pending.credential !== credentialLabel) { setHint('Use the same credential as the uncertain run.'); return; }
    const requests: Composition[] = Array.from({ length: count }, (_, i) => ({ key: i && burst === 'distinct' ? crypto.randomUUID() : key, tokens: { ...tokens } }));
    setSelected(''); setHint(''); send(pending ?? { requests, credential: credentialLabel }, override);
    if (secret.current) { secret.current.value = ''; setPasted(false); }
  }
  return <div className="work-page"><Pipeline run={active} /><div className="simulation-layout"><section className="dash-card composer">
    <PanelTitle title="Request composer"><button className="dash-button primary" disabled={!ready || (!pending && (!keyValid || !valid || !!hint && preset !== presets[0]))} onClick={() => dispatch(1)}>
      {pending ? 'Retry original request' : 'Send Metered Request'} <ArrowRight size={16} /></button></PanelTitle><div className="composer-body"><fieldset disabled={busy || !!pending}><legend>Presets</legend>
      <div className="preset-list">{presets.map((p) => <button key={p} aria-pressed={p === preset} onClick={() => choose(p)}>{p}</button>)}</div></fieldset>
    <label className="work-field">X-API-Key<select value={credential} disabled={busy} onChange={(e) => { setCredential(e.target.value); setPasted(false); }}>
      <option value="Session key">Session key · {maskedPrefix(client.keyPrefix)}</option><option>Pasted test key</option><option>Invalid / revoked key</option></select></label>
    {credential === 'Pasted test key' && <label className="work-field">Test credential<input ref={secret} type="password" autoComplete="off" spellCheck={false} placeholder="ume_…" onChange={(e) => setPasted(!!e.target.value.trim())} /></label>}
    <fieldset disabled={busy || !!pending}><label htmlFor="attempt-key" className="work-field">Idempotency-Key</label><input id="attempt-key" className="mono" value={key} onChange={(e) => setKey(e.target.value)} maxLength={128} spellCheck={false} />
      <div className="inline-actions"><button onClick={() => { setKey(crypto.randomUUID()); setHint(''); }}><Shuffle size={13} />Generate New</button>
        <button onClick={() => { setHint(''); replay(false); }}><RotateCcw size={13} />Replay Last Key</button></div>
      {!keyValid && <p className="inline-error">{keyFormat.test(key) ? 'Use a separate idempotency key. API credentials belong in X-API-Key.' : 'Use 8–128 printable header characters without surrounding spaces.'}</p>}</fieldset>
    <fieldset disabled={busy || !!pending}><legend>Token payload</legend><div className="token-grid">{(['input_tokens', 'output_tokens'] as const).map((field) => {
      const name = field === 'input_tokens' ? 'Input tokens' : 'Output tokens';
      const update = (n: number) => setTokens({ ...tokens, [field]: n });
      return <div key={field}><label className="work-field">{name}<input type="number" min={0} max={1_000_000} step={1} value={Number.isFinite(tokens[field]) ? tokens[field] : ''} onChange={(e) => update(e.target.valueAsNumber)} /></label>
        <label className="range-control"><span>{name} slider</span><input type="range" min={0} max={1_000_000} value={tokens[field] || 0} onChange={(e) => update(e.target.valueAsNumber)} /></label></div>;
    })}</div>{!valid && <p className="inline-error">Use whole numbers from 0 to 1,000,000. At least one must be positive.</p>}</fieldset>
    <div className="projection"><div><span>Payload price · half-up</span><strong>{cost === null ? '—' : `${integer(cost)} µ$`}</strong><small>{cost === null ? 'Rates or payload unavailable' : dollars(cost)}</small></div>
      <div><span>Projected monthly usage</span><b>{integer(usage.api_calls_used + Number(commitExpected))} / {integer(usage.api_calls_limit)} calls</b>
        <b>{integer(usage.tokens_used + (commitExpected ? total : 0))} / {integer(usage.tokens_limit)} tokens</b><small>{mismatch ? 'Key already committed to a different payload' : commitExpected ? 'If the request commits' : 'No increment expected'}</small></div></div>
    {hint && <p className="work-note">{hint}</p>}{pending && <p className="work-note">Pending confirmation: {pending.requests.length} request(s), using {pending.credential}. Retry preserves the original keys and payloads.</p>}
    <div className="burst-controls"><label className="work-field">Concurrent keys<select value={burst} disabled={busy || !!pending} onChange={(e) => setBurst(e.target.value)}><option value="distinct">5 distinct keys · TC011</option><option value="same">1 shared key · TC011b</option></select></label>
      <button className="dash-button secondary" onClick={() => dispatch(5)} disabled={!ready || !!pending || !valid || !keyValid || !!hint}><Layers size={15} />Fire 5x Concurrent Burst</button></div>
    </div></section><RequestInspector run={active} runs={runs} select={setSelected} /></div></div>;
}
