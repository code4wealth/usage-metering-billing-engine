import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, Copy, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import { errorMessage, keyFormat } from '../api/contracts';
import type { PublicKey, Workspace } from '../api/overview';
import { simulateUrl } from '../api/client';
import './secret-key-modal.css';

export interface CreateSecretKeyModalProps {
  workspace: Workspace;
  plan: string;
  callLimit: number;
  tokenLimit: number;
  rateLimit: number;
  createKey: (label: string, signal: AbortSignal) => Promise<PublicKey & { api_key: string }>;
  onCreated: (key: PublicKey) => void;
  onClose: () => void;
  appearance?: 'dark' | 'light';
  mock?: boolean;
}

/** Mount only while open. No credential is passed to the parent or browser storage. */
export function CreateSecretKeyModal({ workspace, plan, callLimit, tokenLimit, rateLimit, createKey, onCreated, onClose, appearance = 'dark', mock = false }: CreateSecretKeyModalProps) {
  const [issued, setIssued] = useState<(PublicKey & { api_key: string }) | null>(null);
  const [label, setLabel] = useState('');
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const [preview, setPreview] = useState(false);
  const [endpointCopied, setEndpointCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const closeRef = useRef<() => void>(() => {});
  const id = useId();
  const reduced = useReducedMotion();
  const gate = copied || backedUp;
  const snippet = `curl -X POST '${simulateUrl}' \\\n  -H 'X-API-Key: YOUR_SAVED_KEY' \\\n  -H 'Idempotency-Key: REPLACE_WITH_UNIQUE_UUID' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"input_tokens":120,"output_tokens":380}'`;

  function close() {
    if (busy || issued && !gate) return;
    const safe = issued && { id: issued.id, prefix: issued.prefix, label: issued.label, status: issued.status };
    setIssued(null); setVisible(false); setCopied(false); setBackedUp(false);
    if (safe) onCreated(safe);
    onClose();
  }
  closeRef.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []);
      const first = controls[0], last = controls.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', keyboard);
    const restored = () => { active.current?.abort(); setIssued(null); onClose(); };
    window.addEventListener('pagehide', restored);
    return () => {
      active.current?.abort(); document.body.style.overflow = overflow;
      document.removeEventListener('keydown', keyboard); window.removeEventListener('pagehide', restored);
      previous?.focus();
    };
  }, []);
  useEffect(() => { dialog.current?.focus(); }, [!!issued]);

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (active.current) return;
    const controller = new AbortController(); active.current = controller; setBusy(true); setError('');
    try {
      const result = await createKey(label.trim(), controller.signal);
      if (!controller.signal.aborted) {
        if (!keyFormat.test(result.api_key) || !/^[a-z0-9]{8}$/.test(result.prefix)) throw new Error('Unexpected credential response');
        setIssued(result);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(`${errorMessage(reason)} If the response was lost, check the key list before creating another key.`);
    } finally { active.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  async function copy(secret: boolean) {
    try {
      await navigator.clipboard.writeText(secret && issued ? issued.api_key : simulateUrl);
      if (secret) setCopied(true); else setEndpointCopied(true);
      setError('');
    } catch { setError('Clipboard unavailable. Reveal and manually save the key, then confirm your backup.'); }
  }

  return createPortal(<div className={`key-modal-overlay ${appearance}`} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <motion.div role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} tabIndex={-1} ref={dialog}
      className="key-modal" initial={{ opacity: 0, scale: reduced ? 1 : .98 }} animate={{ opacity: 1, scale: 1 }}>
      <div className="key-modal-glow" aria-hidden="true" />
      <button className="key-modal-close" type="button" aria-label="Close create key dialog" disabled={busy || !!issued && !gate} onClick={close}><X size={18} /></button>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={issued ? 'reveal' : 'configure'} initial={{ opacity: 0, y: reduced ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -8 }} transition={{ duration: reduced ? 0 : .2 }}>
          <header className="key-modal-header">
            <span className="key-modal-eyebrow"><ShieldCheck size={14} />WORKSPACE CREDENTIALS</span>
            <h2 id={`${id}-title`}>{issued ? appearance === 'light' ? 'Save your secret key' : 'Secret Key Generated' : appearance === 'light' ? 'Create API key' : 'Create Secret Key'} {issued && <span className="key-created">{mock ? 'Demo key' : '201 Created'}</span>}</h2>
            <p id={`${id}-description`}>{issued ? 'Copy and store this key now—it cannot be retrieved once this window closes.' : 'Generate a tenant-scoped X-API-Key credential for your workspace.'}</p>
          </header>
          {mock && <p className="key-demo-note">Mock preview · No server credential is created. Demo keys are display-only.</p>}
          {!issued ? <form onSubmit={generate}>
            <div className="key-modal-body">
              <div className="key-identity"><span><KeyRound size={17} /></span>New API credential</div>
              <label className="key-field" htmlFor={`${id}-label`}>Key label / name<input id={`${id}-label`} value={label} onChange={(e) => setLabel(e.target.value)} disabled={busy} placeholder="e.g., Production Inference Worker" /></label>
              {appearance === 'dark' && <label className="key-field">Description / service note <small>Not saved</small><textarea disabled={busy} placeholder="Describe which backend service or CI runner will use this key…" rows={2} /></label>}
              <div className="key-parameter-grid">
                <div className="key-field"><span>Tenant scope · read-only</span><div className="key-readonly"><LockKeyhole size={13} /><span>{workspace.name}<small className="key-mono">{workspace.id}</small></span></div></div>
                <div className="key-field"><span>Active plan</span><div className="key-readonly"><span>{plan === 'pro' ? 'Pro' : 'Free'} Plan<small>{callLimit.toLocaleString('en-US')} calls / {tokenLimit.toLocaleString('en-US')} tokens</small></span></div></div>
                {appearance === 'dark' && <><div className="key-field"><span>Rate limit guardrail</span><div className="key-readonly key-mono">{rateLimit} req / min</div></div><div className="key-field"><span>Key format</span><div className="key-readonly key-mono">ume_&lt;8&gt;_&lt;43&gt;</div></div><label className="key-field">Environment tag <small>Not saved</small><select disabled={busy} defaultValue="Production"><option>Production</option><option>Staging</option><option>Local CLI</option></select></label><div className="key-field"><span>Hashing policy</span><div className="key-readonly">256-bit · Hash only</div></div></>}
              </div>
              <div className="key-endpoint"><span>Metered endpoint</span><small>Send X-API-Key &amp; Idempotency-Key headers</small><div className="key-readonly"><code>{simulateUrl}</code><button type="button" aria-label="Copy metered endpoint" onClick={() => void copy(false)}>{endpointCopied ? <Check size={16} /> : <Copy size={16} />}</button></div></div>
              <div className="key-security"><ShieldCheck size={21} /><strong>One-time secret reveal</strong><p>Plaintext keys are hashed with SHA-256 on creation and never stored in PostgreSQL or retrievable later. Save your token on the next step.</p><button type="button" onClick={() => setPreview(!preview)} aria-expanded={preview}>Preview cURL example</button></div>
              {preview && <pre className="key-snippet">{snippet}</pre>}
            </div>
            <footer className="key-modal-footer"><button className="key-secondary" type="button" onClick={close} disabled={busy}>Cancel</button><button className="key-primary" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={15} className="spinner" />Generating…</> : appearance === 'light' ? 'Create Secret Key' : 'Generate Secret Key'}</button></footer>
          </form> : <>
            <div className="key-modal-body">
              <div className="key-token-box"><span className="key-modal-eyebrow">YOUR SECRET KEY</span><code className="key-token">{visible ? issued.api_key : `ume_${issued.prefix}_${'•'.repeat(24)}`}</code><div className="key-token-actions"><button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide secret key' : 'Reveal secret key'}>{visible ? <EyeOff size={15} /> : <Eye size={15} />}{visible ? 'Hide' : 'Reveal'}</button><button type="button" onClick={() => void copy(true)}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied ✓' : 'Copy'}</button></div></div>
              <pre className="key-snippet">{snippet}</pre>
              <label className="key-backup"><input type="checkbox" checked={backedUp} onChange={(e) => setBackedUp(e.target.checked)} /><span>I have backed up my secret key in a secure vault or private .env file.</span></label>
              <p className="key-prefix-note">Only <code>ume_{issued.prefix}</code> and its label remain in the key list. The clipboard is outside this app; clear it when finished.</p>
            </div>
            <footer className="key-modal-footer"><button type="button" className="key-secondary" onClick={() => void copy(true)}><Copy size={15} />Copy Key</button><button type="button" className="key-primary" disabled={!gate} onClick={close}>Done <Check size={15} /></button></footer>
          </>}
        </motion.div>
      </AnimatePresence>
      {error && <p role="alert" className="key-modal-error">{error}</p>}
    </motion.div>
  </div>, document.body);
}
