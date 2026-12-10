import { ChevronRight } from 'lucide-react';
import { dollars, integer } from '../api/overview';
import { utcStamp } from '../api/workspace';
import type { AuditEntry } from '../api/workspace';
import { CopyButton } from './WorkspaceControls';

function relative(stamp: string) {
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(stamp)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}
export function UsageLedgerTable({ rows, inspect }: { rows: AuditEntry[]; inspect: (row: AuditEntry) => void }) {
  return <div className="work-table-wrap"><table className="work-table audit-table"><thead><tr>{['Timestamp (UTC)', 'Request ID / endpoint', 'Tokens · in / out', 'Cost', 'Status', 'Audit'].map((x) => <th scope="col" key={x}>{x}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id}><td data-col="Timestamp (UTC)"><time dateTime={row.requested_at}>{utcStamp(row.requested_at)}</time><small>{relative(row.requested_at)}</small></td>
      <td data-col="Request"><span className="id-line"><code title={row.request_id}>{row.request_id.slice(0, 8)}…</code><CopyButton compact value={row.request_id} label={`Copy request ID ${row.request_id}`} /></span><small>{row.endpoint}</small></td>
      <td data-col="Tokens">{integer(row.input_tokens)} / {integer(row.output_tokens)}<small>{integer(row.total_tokens)} total</small></td>
      <td data-col="Cost">{integer(row.cost_micro_usd)} µ$<small>{dollars(row.cost_micro_usd)}</small></td><td data-col="Status"><span className="status-chip" data-bad={row.status !== 'succeeded'}>{row.status}</span></td>
      <td data-col="Audit"><button className="inspect-row" aria-label={`Inspect request ${row.request_id}`} onClick={() => inspect(row)}>Proof <ChevronRight size={13} /></button></td></tr>)}</tbody></table></div>;
}
