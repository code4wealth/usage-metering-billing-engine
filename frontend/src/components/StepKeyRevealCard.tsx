import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useIsPresent } from 'framer-motion';
import { Check, Copy, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import { PrimaryButton, StepHeading } from './ui';

interface Props {
  secret: RefObject<string | null>;
  masked: boolean;
  toggleMask: () => void;
  copiedOnce: boolean;
  onCopy: () => void;
  onContinue: () => void;
  notify: (message: string) => void;
}

export function StepKeyRevealCard({ secret, masked, toggleMask, copiedOnce, onCopy, onContinue, notify }: Props) {
  const present = useIsPresent();
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    if (!secret.current) return;
    try {
      await navigator.clipboard.writeText(secret.current);
      if (!secret.current) return;
      onCopy();
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2_000);
    } catch {
      if (secret.current) notify('Clipboard unavailable. Reveal and select the key, then confirm your backup.');
    }
  }
  const key = present ? secret.current : null;
  return <>
    <StepHeading eyebrow="Security checkpoint" focus>Save your root API key</StepHeading>
    <div className="security-notice bg-amber-50 border-amber-200 text-amber-900"><ShieldAlert size={18} />
      <p>For security, this key will only be shown once. Store it in a safe place—we only store its SHA-256 hash.</p>
    </div>
    <div className="key-card bg-slate-50 border border-slate-200 rounded-xl p-4">
      <div className="key-label"><KeyRound size={15} /><span>Root API Key <span className="font-mono">(X-API-Key)</span></span></div>
      <code className="key-value">{key && (masked ? key.slice(0, 13) + '•'.repeat(43) : key)}</code>
      <div className="key-actions"><button type="button" aria-label={masked ? 'Show secret' : 'Hide secret'} aria-pressed={masked} onClick={toggleMask}>
        {masked ? <Eye size={15} /> : <EyeOff size={15} />}{masked ? 'Show' : 'Hide'}</button>
        <button type="button" className={`copy-key ${copied ? 'is-copied' : ''}`} onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </button></div>
    </div>
    <label className="confirmation"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I have backed up my secret key.</label>
    <PrimaryButton onClick={onContinue} disabled={!confirmed && !copiedOnce}>Continue to Workspace</PrimaryButton>
  </>;
}
