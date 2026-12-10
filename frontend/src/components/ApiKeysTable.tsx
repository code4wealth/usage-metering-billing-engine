import { useState } from 'react';
import { Plus } from 'lucide-react';
import { maskedPrefix } from '../api/overview';
import type { PublicKey } from '../api/overview';
import { utcStamp } from '../api/workspace';
import { PanelTitle } from './WorkspaceControls';

export function ApiKeysTable({ keys, connected, disabled, create, revoke }: { keys: PublicKey[]; connected: string; disabled: boolean; create: () => void; revoke: (key: PublicKey) => void }) {
  const [filter, setFilter] = useState('all'), [search, setSearch] = useState('');
  const visible = keys.filter((k) => (filter === 'all' || filter === k.status) && `${k.label} ume_${k.prefix}_`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="dash-card"><PanelTitle title="Credential inventory" detail="Only the prefix is visible after creation."><button className="dash-button primary" disabled={disabled} onClick={create}><Plus size={15} />Create API key</button></PanelTitle>
    <div className="inventory-filters"><div className="tab-strip" aria-label="Credential status">{['all', 'active', 'revoked'].map((s) => <button key={s} aria-pressed={s === filter} onClick={() => setFilter(s)}>{s} ({keys.filter((k) => s === 'all' || k.status === s).length})</button>)}</div>
      <label className="work-field">Filter keys<input type="search" value={search} placeholder="Label or prefix" onChange={(e) => setSearch(e.target.value)} /></label></div>
    <div className="work-table-wrap"><table className="work-table key-list"><thead><tr>{['Label / prefix', 'Status', 'Created (UTC)', 'Last used (UTC)', 'Revoked (UTC)', 'Action'].map((x) => <th scope="col" key={x}>{x}</th>)}</tr></thead><tbody>
      {visible.map((k) => <tr key={k.id}><td data-col="Credential"><b>{k.label || 'Unlabeled key'}</b><small>{maskedPrefix(k.prefix)}</small>{k.prefix === connected && <small>Connected</small>}</td>
        <td data-col="Status"><span className="status-chip" data-bad={k.status === 'revoked'}>{k.status}</span></td><td data-col="Created">{k.created_at ? utcStamp(k.created_at) : 'Not recorded'}</td>
        <td data-col="Last used">{k.last_used_at ? utcStamp(k.last_used_at) : 'No recorded use'}</td><td data-col="Revoked">{k.revoked_at ? utcStamp(k.revoked_at) : '—'}</td>
        <td data-col="Action">{k.status === 'active' ? <button className="danger-link" onClick={() => revoke(k)} disabled={disabled} aria-label={`Revoke ${k.label || k.prefix}`}>Revoke</button> : '—'}</td></tr>)}</tbody></table></div>
    {!visible.length && <p className="empty-line">No matching credentials.</p>}</section>;
}
