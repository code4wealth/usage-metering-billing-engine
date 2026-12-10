import { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { CopyButton, WorkspaceDialog } from './WorkspaceControls';

export function CreateKeyModal({ close }: { close: () => void }) {
  const { client, perform, reloadAfterWrite, busy } = useTenantWorkspace();
  const [label, setLabel] = useState(''), [revealed, setRevealed] = useState(false), [copied, setCopied] = useState(false), [backedUp, setBackedUp] = useState(false);
  const locked = busy || (revealed && !copied && !backedUp);
  const secret = useRef<string | null>(null), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; secret.current = null; }; }, []);
  function dismiss() { secret.current = null; close(); }
  return <WorkspaceDialog title={revealed ? 'Save your API key' : 'Create an API key'} close={dismiss} locked={locked}>
    {revealed && secret.current ? <><span className="panel-marker"><KeyRound size={14} />Step 2 of 2 · one-time reveal</span><p>Save this credential now. The inventory will only show its prefix.</p>
      <code className="secret-reveal">{secret.current}</code><CopyButton label="Copy API key" value={secret.current} onCopy={() => setCopied(true)} />
      <label className="backup-line"><input type="checkbox" checked={backedUp} onChange={(e) => setBackedUp(e.target.checked)} />I have backed up this key.</label>
       <button className="dash-button primary" onClick={dismiss} disabled={locked}>Done</button></> : <form className="dialog-form" onSubmit={(e) => { e.preventDefault(); perform(async (signal) => {
        const key = await client.createKey(label.trim(), signal); signal.throwIfAborted();
        if (mounted.current) { secret.current = key.api_key; setRevealed(true); }
        await reloadAfterWrite(signal);
      }); }}><span className="panel-marker">Step 1 of 2 · credential label</span><label className="work-field">Key label<input autoFocus value={label} placeholder="e.g. Staging worker" onChange={(e) => setLabel(e.target.value)} /></label>
      <button className="dash-button primary" disabled={busy}>Generate API key →</button></form>}
    </WorkspaceDialog>;
}
