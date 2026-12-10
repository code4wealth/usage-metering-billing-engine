import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { currentSnapshot } from '../api/client';
import type { ApiMode, Registration, Step, TenantDetails, UsageSnapshot } from '../api/contracts';
import { probeBackendHealth } from '../api/health';
import type { BackendHealth } from '../api/health';
import type { Workspace } from '../api/overview';
import { LiveTerminalPreview } from './LiveTerminalPreview';
import { StepKeyRevealCard } from './StepKeyRevealCard';
import { StepTenantForm } from './StepTenantForm';
import { StepWorkspaceReady } from './StepWorkspaceReady';
import { Brand, ModeSelect, Stepper, Toast, useRequest } from './ui';

interface Props {
  mode: ApiMode; onModeChange: (mode: ApiMode) => void;
  readyTenant: string | null; onReady: (workspace: Workspace) => void;
  snapshot: UsageSnapshot; onSnapshot: (snapshot: UsageSnapshot) => void;
}
const emptyDetails: TenantDetails = { name: '', email: '' };

export function OnboardingSplitLayout({ mode, onModeChange, readyTenant, onReady, snapshot, onSnapshot }: Props) {
  const [details, setDetails] = useState(emptyDetails);
  const [issuedTo, setIssuedTo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [masked, setMasked] = useState(false);
  const [notice, setNotice] = useState('');
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [healthProbeTick, setHealthProbeTick] = useState(0);
  const [requestId] = useState(() => crypto.randomUUID());
  const dismiss = useCallback(() => setNotice(''), []);
  const submission = useRequest();
  const reduced = useReducedMotion();
  const step: Step = readyTenant ? 3 : issuedTo ? 2 : 1;

  // AnimatePresence retains exiting elements. Give them a revocable reference,
  // never a key string in their props or in router / application state.
  const secret = useRef<string | null>(null);
  const snapshotRead = useRef<AbortController | null>(null);
  useEffect(() => () => {
    secret.current = null;
    snapshotRead.current?.abort();
  }, []);
  useEffect(() => {
    if (mode !== 'live') {
      setHealth(null);
      return;
    }
    const controller = new AbortController();
    setHealth({ status: 'checking', label: 'Checking API & DB…', detail: 'Probing /api/health/ready' });
    void probeBackendHealth(controller.signal).then((result) => {
      if (!controller.signal.aborted) setHealth(result);
    });
    return () => controller.abort();
  }, [mode, healthProbeTick]);
  function registered(result: Registration) {
    secret.current = result.api_key;
    setIssuedTo(result.tenant_id);
    dismiss();
  }
  function finishReveal() {
    if (!issuedTo || !secret.current) return;
    // The user may have run the snippet already. Dispatch both reads before
    // discarding the key; only their nonsecret results can reach the ready step.
    const controller = new AbortController();
    snapshotRead.current = controller;
    const pending = currentSnapshot(mode, secret.current, controller.signal);
    const workspace = { id: issuedTo, name: details.name.trim(), rootPrefix: secret.current.slice(4, 12) };
    secret.current = null;
    setCopied(false);
    setMasked(true);
    setDetails(emptyDetails);
    setIssuedTo(null);
    dismiss();
    onReady(workspace);
    void pending.then((value) => {
      if (!controller.signal.aborted) onSnapshot(value);
    }, () => {
      if (!controller.signal.aborted) setNotice('Live usage is unavailable. Showing the opening allowance until you refresh the Quota Dashboard.');
    });
  }
  return <section className="screen-shell hero hero--split" data-enter aria-label="Tenant onboarding">
    <motion.div className="wrap w-full max-w-[1280px]" initial={{ opacity: .7, y: reduced ? 0 : 7 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .25 }}>
      <div className="frame hero-text split-frame overflow-hidden rounded-2xl border border-slate-200">
        <div className="workspace-pane">
          <Brand />
          <Stepper step={step} />
          <div className="step-stage" id="workspace-content">
            <AnimatePresence mode="wait">
              <motion.div key={step} initial={{ opacity: 0, x: reduced ? 0 : 16 }} animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: reduced ? 0 : -8 }} transition={{ duration: reduced ? 0 : .16, ease: 'easeOut' }}>
                {step === 1 && <StepTenantForm key={mode} mode={mode} details={details} onChange={setDetails}
                  submission={submission} onRegistered={registered} notify={setNotice} />}
                {step === 2 && <StepKeyRevealCard secret={secret} masked={masked} toggleMask={() => setMasked(!masked)}
                  copiedOnce={copied} onCopy={() => setCopied(true)} onContinue={finishReveal} notify={setNotice} />}
                {step === 3 && readyTenant && <StepWorkspaceReady mode={mode} tenantId={readyTenant} usage={snapshot.usage} />}
              </motion.div>
            </AnimatePresence>
          </div>
          <footer className="workspace-footer">
            <div className="workspace-footer-meta">
              <span><ShieldCheck size={15} />SHA-256 key storage</span>
              {mode === 'live' && health && (
                <button
                  type="button"
                  className={`health-pill is-${health.status}`}
                  title={health.detail}
                  onClick={() => setHealthProbeTick((n) => n + 1)}
                >
                  <i aria-hidden="true" />
                  <span>{health.label}</span>
                  {health.status !== 'ready' && <RefreshCw size={11} aria-hidden="true" />}
                </button>
              )}
            </div>
            <ModeSelect mode={mode} disabled={step !== 1 || submission.busy} onChange={(next) => { dismiss(); onModeChange(next); }} />
          </footer>
        </div>
        <LiveTerminalPreview step={step} details={details} secret={secret} showInSnippet={copied && !masked}
          requestId={requestId} mode={mode} snapshot={snapshot} />
      </div>
    </motion.div>
    {notice && <Toast message={notice} onClose={dismiss} />}
  </section>;
}
