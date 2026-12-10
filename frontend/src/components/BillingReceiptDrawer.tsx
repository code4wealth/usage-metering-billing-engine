import { Download } from 'lucide-react';
import { dollars, integer, planName } from '../api/overview';
import { downloadFile, utcStamp } from '../api/workspace';
import type { Statement } from '../api/workspace';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { WorkspaceDialog } from './WorkspaceControls';

export function BillingReceiptDrawer({ statement: s, close }: { statement: Statement; close: () => void }) {
  const { report, mode } = useTenantWorkspace(), total = s.base_fee_micro_usd + s.usage_cost_micro_usd;
  const due = s.receipts.reduce((n, r) => n + r.amount_due_micro_usd, 0), paid = s.receipts.reduce((n, r) => n + r.amount_paid_micro_usd, 0);
  const receipt = { tenant_id: report.profile.tenant_id, tenant_name: report.profile.name, source: mode, ...s, audit_total_micro_usd: total, provider_amount_due_micro_usd: due, provider_amount_paid_micro_usd: paid };
  return <WorkspaceDialog drawer title="Statement receipt" close={close}><span className="panel-marker">{mode === 'mock' ? 'Mock statement' : 'UTC monthly statement'}</span>
    <h3>{report.profile.name} · {planName(s.plan)}</h3><dl className="detail-list"><div><dt>Tenant</dt><dd>{report.profile.tenant_id}</dd></div>
      <div><dt>Statement ID</dt><dd>{s.id ?? 'Not issued · current draft'}</dd></div><div><dt>UTC period</dt><dd>{s.period_start} → {s.period_end} (exclusive)</dd></div>
      <div><dt>Base fee</dt><dd>{dollars(s.base_fee_micro_usd)}</dd></div><div><dt>Audited usage</dt><dd>{dollars(s.usage_cost_micro_usd)}</dd></div>
      <div><dt>Base + usage audit total</dt><dd>{dollars(total)}</dd></div><div><dt>{s.legacy_total ? 'Preserved legacy assessment' : 'Flat fee assessed'}</dt><dd>{dollars(s.total_micro_usd)}</dd></div></dl>
    <h3>Ledger reconciliation</h3><p>{s.ledger_cost_micro_usd === s.usage_cost_micro_usd ? 'Matches' : 'Discrepancy'}: {integer(s.ledger_cost_micro_usd)} µ$ in ledger rows; {integer(s.usage_cost_micro_usd)} µ$ on this statement.</p>
    <h3>{mode === 'mock' ? 'Simulated provider invoices' : 'Stripe invoices'}</h3>{s.receipts.length ? <p>Provider totals: {dollars(due)} billed · {dollars(paid)} paid.</p> : <p>No provider invoice recorded.</p>}
    {s.receipts.map((r) => <section className="provider-receipt" key={r.id}><code>{r.stripe_invoice_id}</code><p>{r.status} · {dollars(r.amount_due_micro_usd)} due · {dollars(r.amount_paid_micro_usd)} paid</p></section>)}
    <h3>Recorded payments</h3>{s.payments.length ? s.payments.map((p) => <p key={p.id}><code>{p.id}</code><br />{dollars(p.amount_micro_usd)} · {p.status}{p.paid_at && ` · ${utcStamp(p.paid_at)} UTC`}</p>) : <p>No payment recorded.</p>}
    <button className="dash-button secondary" onClick={() => downloadFile(`statement-${s.period_start}.json`, JSON.stringify(receipt, null, 2))}><Download size={14} />Download receipt JSON</button></WorkspaceDialog>;
}
