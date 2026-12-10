import { Fingerprint, KeyRound } from 'lucide-react';
import { maskedPrefix, spotlightKey } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { CopyButton } from './WorkspaceControls';

export function KeySpotlightStrip() {
  const { client, report } = useTenantWorkspace();
  const { key, isRoot } = spotlightKey(report.keys, client.workspace.rootPrefix, client.keyPrefix);
  return <section className="key-spotlight"><div><span className="panel-marker"><KeyRound size={14} />{isRoot ? 'Primary workspace credential' : 'Connected API key'}</span>
    <h2><code>{key ? maskedPrefix(key.prefix) : 'No active key'}</code></h2><p>{key?.label || (isRoot ? 'Root key' : 'Session credential')} · SHA-256 verification</p>
    <div className="inline-actions">{key && /^[a-z0-9]{8}$/.test(key.prefix) && <CopyButton value={`ume_${key.prefix}_`} label="Copy safe prefix" />}<CopyButton value="X-API-Key: $UME_API_KEY" label="Copy header example" /></div></div>
    <Fingerprint size={79} strokeWidth={1} aria-hidden="true" /></section>;
}
