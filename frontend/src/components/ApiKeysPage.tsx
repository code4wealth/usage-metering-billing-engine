import { useState } from 'react';
import type { PublicKey } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { ApiKeysTable } from './ApiKeysTable';
import { KeySpotlightStrip } from './KeySpotlightStrip';
import { TenantProfileCard } from './TenantProfileCard';
import { CreateKeyModal } from './CreateKeyModal';
import { RevokeKeyModal } from './RevokeKeyModal';

export function ApiKeysPage() {
  const { client, report, busy, stale } = useTenantWorkspace(), [create, setCreate] = useState(false), [revoke, setRevoke] = useState<PublicKey | null>(null);
  return <div className="work-page"><KeySpotlightStrip /><ApiKeysTable keys={report.keys} connected={client.keyPrefix} disabled={busy || stale} create={() => setCreate(true)} revoke={setRevoke} />
    <TenantProfileCard />{create && <CreateKeyModal close={() => setCreate(false)} />}{revoke && <RevokeKeyModal item={revoke} close={() => setRevoke(null)} />}</div>;
}
