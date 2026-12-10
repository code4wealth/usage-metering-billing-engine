import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown, CircleAlert, LoaderCircle, Plug, X } from 'lucide-react';
import type { ApiMode, Step } from '../api/contracts';

export function Brand({ loading }: { loading?: 'lazy' | 'eager' }) {
  return <div className="brand"><img src="/ume.svg" width="36" height="36" loading={loading} alt="" />
    <strong>UME</strong><span className="brand-slash">//</span><span>Metering Engine</span></div>;
}

export function Stepper({ step }: { step: Step }) {
  return <nav aria-label="Workspace setup progress"><ol className="stepper">
    {['Tenant Details', 'Secret Key', 'Ready to Meter'].map((label, i) => {
      const number = i + 1;
      const done = step > number || step === 3;
      return <li key={label} aria-current={number === step ? 'step' : undefined} className={done ? 'done' : undefined}>
        <span className="step-pill"><span className="step-number">{done ? <Check size={12} aria-label={`Step ${number} complete`} /> : number}</span>{label}</span>
      </li>;
    })}
  </ol></nav>;
}

export function StepHeading({ eyebrow, children, description, focus = false }: {
  eyebrow: string; children: ReactNode; description?: string; focus?: boolean;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) title.current?.focus({ preventScroll: true }); }, [focus]);
  return <header className="step-heading">
    <p className="eyebrow"><span aria-hidden="true" />{eyebrow}</p>
    <h1 id="step-title" ref={title} tabIndex={-1}>{children}</h1>
    {description && <p className="lead">{description}</p>}
  </header>;
}

export function PrimaryButton({ children, busy = false, disabled, onClick }: {
  children: ReactNode; busy?: boolean; disabled?: boolean; onClick?: () => void;
}) {
  return <button type={onClick ? 'button' : 'submit'} className="btn btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
    disabled={disabled || busy} aria-busy={busy} onClick={onClick}>
    {children}{busy ? <LoaderCircle size={17} className="spinner" /> : <ArrowRight size={17} />}
  </button>;
}

export function ModeSelect({ mode, onChange, disabled }: { mode: ApiMode; onChange: (v: ApiMode) => void; disabled?: boolean }) {
  return <label className="mode-select"><Plug size={13} />
    <select aria-label="API mode" value={mode} disabled={disabled} onChange={(e) => onChange(e.target.value as ApiMode)}>
      <option value="mock">Mock API</option><option value="live">FastAPI</option>
    </select>{!disabled && <ChevronDown size={12} />}
  </label>;
}

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => { const timer = setTimeout(onClose, 8_000); return () => clearTimeout(timer); }, [message, onClose]);
  return <div role="alert" className="toast"><CircleAlert size={18} /><span>{message}</span>
    <button aria-label="Dismiss notification" onClick={onClose}><X size={16} /></button></div>;
}

/** Prevent duplicate submits and cancel work, including late responses, when leaving a form. */
export function useRequest() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  async function run(task: (signal: AbortSignal) => Promise<void>, failed: (error: unknown) => void) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try { await task(controller.signal); }
    catch (error) { if (!controller.signal.aborted) failed(error); }
    finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, run };
}
