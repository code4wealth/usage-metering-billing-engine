import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Check, Gauge, KeyRound, Layers, X, Zap } from 'lucide-react';
import { checkout } from '../api/client';
import { errorMessage, keyFormat } from '../api/contracts';
import type { ApiMode, Usage } from '../api/contracts';
import { PrimaryButton, StepHeading, useRequest } from './ui';

function CheckoutDialog({ mode, tenantId, onClose }: { mode: ApiMode; tenantId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [simulated, setSimulated] = useState(false);
  const { busy, run } = useRequest();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    const key = input.current!.value.trim();
    input.current!.value = '';
    if (!keyFormat.test(key)) return setError('Enter the complete ume_ key you saved.');
    setError('');
    void run(async (signal) => {
      const url = await checkout(mode, key, tenantId, signal);
      if (signal.aborted) return;
      if (url) window.location.assign(url);
      else setSimulated(true);
    }, (reason) => setError(errorMessage(reason)));
  }
  return <dialog ref={dialog} className="checkout-dialog" aria-labelledby="checkout-heading" onCancel={onClose}>
    <div className="dialog-bar"><span className="eyebrow">{mode === 'mock' ? 'Mock API' : 'Stripe test mode'}</span><button onClick={onClose} aria-label="Close Checkout"><X size={18} /></button></div>
    <h2 id="checkout-heading">{simulated ? 'Checkout preview' : 'Upgrade to Pro'}</h2>
    {simulated ? <><p role="status">Pro is $49 per month. No payment was taken in mock mode. Your workspace is still on Free.</p>
      <PrimaryButton onClick={onClose}>Return to Workspace</PrimaryButton></> : <form onSubmit={submit}>
      <p>Pro includes 50,000 calls and 5M tokens per month for $49. Enter your saved key to open Checkout for this workspace.</p>
      <div className="field"><label htmlFor="checkout-key">Saved API key</label><div className="input-shell"><KeyRound size={16} />
        <input id="checkout-key" ref={input} type="password" autoComplete="off" spellCheck={false} placeholder="ume_…" required
          disabled={busy} aria-invalid={!!error} aria-describedby={error ? 'checkout-error' : undefined} /></div></div>
      {error && <p role="alert" id="checkout-error" className="field-error">{error}</p>}
      <PrimaryButton busy={busy}>{mode === 'mock' ? 'Preview Checkout' : 'Open Stripe Checkout'}</PrimaryButton>
    </form>}
  </dialog>;
}

export function StepWorkspaceReady({ mode, tenantId, usage }: { mode: ApiMode; tenantId: string; usage: Usage }) {
  const [upgrading, setUpgrading] = useState(false);
  return <>
    <StepHeading eyebrow="Workspace ready" focus description="Your Free plan quota is active for the current UTC calendar month.">Your tenant workspace is live</StepHeading>
    <div className="launch-actions"><a className="btn btn-primary" href="#/playground">Open API Playground<ArrowRight size={17} /></a>
      <a className="btn btn-secondary" href="#/dashboard"><Gauge size={16} />Go to Quota Dashboard</a></div>
    <div className="plan-grid">
      <div className="plan-card"><div className="plan-label"><Layers size={15} />Free tier allowance</div>
        <p><strong>{(usage.api_calls_limit - usage.api_calls_used).toLocaleString('en-US')}</strong> API calls<br /><strong>{(usage.tokens_limit - usage.tokens_used).toLocaleString('en-US')}</strong> tokens</p>
        <span className="plan-foot"><Check size={13} />Remaining this UTC month</span></div>
      <div className="plan-card pro-card"><div className="plan-label"><Zap size={15} />Upgrade to Pro</div>
        <p><strong>50,000</strong> calls<br /><strong>5M</strong> tokens / mo</p>
        <button className="upgrade-link" onClick={() => setUpgrading(true)}>Upgrade via Stripe<ArrowUpRight size={14} /></button></div>
    </div>
    {upgrading && <CheckoutDialog mode={mode} tenantId={tenantId} onClose={() => setUpgrading(false)} />}
  </>;
}
