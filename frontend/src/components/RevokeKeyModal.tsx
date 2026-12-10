import type { PublicKey } from '../api/overview';
import { maskedPrefix } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { WorkspaceDialog } from './WorkspaceControls';

export function RevokeKeyModal({ item, close }: { item: PublicKey; close: () => void }) {
  const { client, perform, reloadAfterWrite, disconnect, busy } = useTenantWorkspace(), self = item.prefix === client.keyPrefix;
  return <WorkspaceDialog title="Permanently revoke key?" close={close} locked={busy}><code className="code-block">{maskedPrefix(item.prefix)}</code>
    <p>{item.label || 'This key'} will immediately receive <code>401 invalid_api_key</code>. Existing usage records are preserved. This cannot be undone.</p>
    {self && <p className="work-note">This is your connected key. You will need another active key to reconnect.</p>}
    <div className="dialog-actions"><button className="dash-button secondary" onClick={close} disabled={busy}>Keep key</button><button className="dash-button danger" disabled={busy} onClick={() => perform(async (signal) => {
      await client.revokeKey(item.id, signal); signal.throwIfAborted(); close(); if (self) disconnect(); else await reloadAfterWrite(signal);
    })}>Permanently revoke</button></div></WorkspaceDialog>;
}
