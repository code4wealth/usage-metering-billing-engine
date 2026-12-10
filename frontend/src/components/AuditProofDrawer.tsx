import { dollars, integer, maskedPrefix } from '../api/overview';
import { roundedCost, utcStamp } from '../api/workspace';
import type { AuditEntry } from '../api/workspace';
import { CopyButton, WorkspaceDialog } from './WorkspaceControls';

export function AuditProofDrawer({ row, close }: { row: AuditEntry; close: () => void }) {
  const raw = JSON.stringify(row, null, 2), input = row.input_rate_micro_per_million, output = row.output_rate_micro_per_million;
  return <WorkspaceDialog drawer title="Audit proof" close={close}><span className="panel-marker">Immutable usage record</span><p><code>{row.request_id}</code></p>
    <h3>Per-record pricing</h3>{input != null && output != null ? <><dl className="detail-list"><div><dt>Input</dt><dd>{integer(row.input_tokens)} × {integer(input)}</dd></div>
      <div><dt>Output</dt><dd>{integer(row.output_tokens)} × {integer(output)}</dd></div></dl>
      <p>Rates are µ$ per million tokens. Add both products, then round half-up once.</p><pre className="code-block">{`floor((${BigInt(row.input_tokens) * BigInt(input) + BigInt(row.output_tokens) * BigInt(output)} + 500000) / 1000000)\n= ${roundedCost(row, { input_rate_micro_per_million: input, output_rate_micro_per_million: output })} µ$`}</pre></> : <p>Historical rates were not recorded for this row. Its stored charge is preserved.</p>}
    <dl className="detail-list"><div><dt>Recorded cost</dt><dd>{integer(row.cost_micro_usd)} µ$ · {dollars(row.cost_micro_usd)}</dd></div><div><dt>Tenant</dt><dd>{row.tenant_id}</dd></div>
      <div><dt>Key prefix</dt><dd>{maskedPrefix(row.api_key_prefix)}</dd></div><div><dt>Idempotency-Key</dt><dd>{row.idempotency_key ?? 'Not recorded'}</dd></div>
      <div><dt>Requested at</dt><dd>{utcStamp(row.requested_at)} UTC</dd></div><div><dt>Endpoint</dt><dd>{row.endpoint}</dd></div></dl><h3>Raw ledger JSON</h3><pre className="code-block">{raw}</pre><CopyButton label="Copy raw JSON" value={raw} /></WorkspaceDialog>;
}
