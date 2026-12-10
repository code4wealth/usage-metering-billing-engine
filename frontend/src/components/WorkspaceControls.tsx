import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, X } from 'lucide-react';

export function PanelTitle({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <header className="panel-title"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{children}</header>;
}
export function CopyButton({ value, label, onCopy, compact = false }: { value: string; label: string; onCopy?: () => void; compact?: boolean }) {
  const [state, setState] = useState<'ready' | 'copied' | 'denied'>('ready');
  useEffect(() => { if (state !== 'ready') { const timer = setTimeout(() => setState('ready'), 2600); return () => clearTimeout(timer); } }, [state]);
  return <button type="button" className="copy-control" aria-label={label} title={state === 'denied' ? 'Clipboard unavailable; select the text to copy.' : label} onClick={async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); onCopy?.(); } catch { setState('denied'); }
  }}>{state === 'copied' ? <Check size={14} /> : <Copy size={14} />}{(!compact || state === 'denied') && (state === 'copied' ? 'Copied' : state === 'denied' ? 'Select text to copy' : label)}</button>;
}
export function WorkspaceDialog({ title, drawer, children, close, locked = false }: { title: string; drawer?: boolean; children: ReactNode; close: () => void; locked?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close(); }, []);
  return <dialog ref={dialog} aria-labelledby={id} className={`workspace-dialog ${drawer ? 'drawer' : ''}`}
    onCancel={(e) => { e.preventDefault(); if (!locked) close(); }} onClick={(e) => { if (!locked && e.target === e.currentTarget) close(); }}>
    <motion.div className="dialog-inner" initial={drawer ? { x: 22, opacity: .65 } : { y: 8, opacity: .7 }} animate={{ x: 0, y: 0, opacity: 1 }} transition={{ duration: .18 }}>
      <header><h2 id={id}>{title}</h2><button type="button" aria-label="Close dialog" disabled={locked} onClick={close} className="icon-action"><X size={19} /></button></header>{children}
    </motion.div></dialog>;
}
