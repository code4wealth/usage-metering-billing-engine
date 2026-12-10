import { CreateSecretKeyModal } from './CreateSecretKeyModal';
import { LightCreateKeyModal } from './LightCreateKeyModal';
import { useState } from 'react';
import { ArrowRight, CreditCard, KeyRound, Play, ShieldAlert, Trash2 } from 'lucide-react';
import { errorMessage, sampleTokens } from '../api/contracts';
import type { MeteredCall } from '../api/contracts';
import { billingPaused, dollars, maskedPrefix, planName } from '../api/overview';
import type { DashboardConnection, DashboardReport, HistoryPage, PublicKey } from '../api/overview';
import { LedgerTable } from './OverviewDashboard';
import { useRequest } from './ui';

export function LedgerView({ first, load, onError }: { first: HistoryPage; load: DashboardConnection['history']; onError: (reason: unknown) => void }) {
  const [history, setHistory] = useState(first);
  const { run, busy } = useRequest();
  function more() {
    const cursor = history.next_cursor;
    if (!cursor) return;
    void run(async (signal) => {
      const next = await load(cursor, signal);
      if (!signal.aborted) setHistory({ items: [...history.items, ...next.items], next_cursor: next.next_cursor });
    }, onError);
  }
  return <section className="activity-panel dash-card"><header><h2>Metered requests</h2><span className="view-meta">Newest first · UTC</span></header>
    <LedgerTable rows={history.items} />
    {history.next_cursor && <div className="view-footer"><button className="dash-button secondary" onClick={more} disabled={busy}>Load older requests <ArrowRight size={14} /></button></div>}</section>;
}

export function SimulatorView({ call, onSimulate, busy }: { call: MeteredCall | null; onSimulate: () => void; busy: boolean }) {
  return <section className="dash-card workspace-view"><span className="view-meta">POST /v1/usage/simulate</span><h2>500-token test call</h2>
    <p>This preset meters 120 input tokens and 380 output tokens against your current quota.</p><pre className="request-code">{JSON.stringify(sampleTokens, null, 2)}</pre>
    <button className="dash-button primary" onClick={onSimulate} disabled={busy}><Play size={14} />Send metered call</button>
    {call && <div className="tool-result" role="status"><div className="console-label">Response <span>200 OK</span></div><pre>{JSON.stringify(call, null, 2)}</pre></div>}</section>;
}

export function KeysView({ report, connection, mock, onKeyCreated, onError }: {
  report: DashboardReport;
  connection: DashboardConnection;
  mock: boolean;
  onKeyCreated?: () => void;
  onError?: (reason: unknown) => void;
}) {
  const [appearance, setAppearance] = useState<'dark' | 'light'>('light');
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<PublicKey[]>([]);
  const [revokedIds, setRevokedIds] = useState<string[]>([]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const { run, busy } = useRequest();

  const keys = [...report.keys, ...created.filter((key) => !report.keys.some((row) => row.id === key.id))]
    .map((key) => (revokedIds.includes(key.id) ? { ...key, status: 'revoked' as const } : key));
  const activeCount = keys.filter((key) => key.status === 'active').length;
  const Modal = appearance === 'dark' ? CreateSecretKeyModal : LightCreateKeyModal;

  function revoke(key: PublicKey) {
    if (key.status !== 'active') return;
    if (key.prefix === connection.keyPrefix && confirmId !== key.id) {
      setConfirmId(key.id);
      setStatusNote(`Revoking ${maskedPrefix(key.prefix)} invalidates your current active session on the next API request.`);
      return;
    }
    setConfirmId(null);
    setStatusNote('');
    void run(async (signal) => {
      await connection.revokeKey(key.id, signal);
      if (signal.aborted) return;
      setRevokedIds((ids) => (ids.includes(key.id) ? ids : [...ids, key.id]));
      setStatusNote(`Revoked key ${maskedPrefix(key.prefix)}.`);
      onKeyCreated?.();
    }, (reason) => {
      setStatusNote(errorMessage(reason));
      onError?.(reason);
    });
  }

  return (
    <section className="dash-card workspace-view keys-panel" aria-label="Workspace API keys">
      <div className="keys-header">
        <div>
          <span className="view-meta">X-API-Key authentication · SHA-256 hashed</span>
          <h2>Workspace key prefixes</h2>
          <p>Only public prefixes are listed ({activeCount} active of {keys.length}). Secrets are shown once when issued.</p>
        </div>
        <div className="keys-toolbar">
          <label className="keys-style-picker">
            <span>Modal style</span>
            <select aria-label="Key modal style" value={appearance} onChange={(e) => setAppearance(e.target.value as 'dark' | 'light')}>
              <option value="light">Clean light</option>
              <option value="dark">Obsidian violet</option>
            </select>
          </label>
          <button type="button" className="dash-button primary" onClick={() => setOpen(true)}>
            <KeyRound size={14} />Create Secret Key
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="keys-inline-note" role="status">
          <ShieldAlert size={15} aria-hidden="true" />
          <span>{statusNote}</span>
        </div>
      )}

      {open && (
        <Modal
          workspace={connection.workspace}
          plan={report.subscription.plan}
          callLimit={report.usage.api_calls_limit}
          tokenLimit={report.usage.tokens_limit}
          rateLimit={report.usage.rate_limit_per_minute}
          mock={mock}
          createKey={connection.createKey}
          onCreated={(key) => {
            setCreated((rows) => [...rows, key]);
            onKeyCreated?.();
          }}
          onClose={() => setOpen(false)}
        />
      )}

      <ul className="key-list">
        {keys.map((key) => {
          const isCurrent = key.prefix === connection.keyPrefix;
          const isActive = key.status === 'active';
          const confirming = confirmId === key.id;
          return (
            <li key={key.id} className={isActive ? undefined : 'is-revoked'}>
              <KeyRound size={16} aria-hidden="true" />
              <div>
                <div className="key-prefix-row">
                  <code>{maskedPrefix(key.prefix)}</code>
                  {isCurrent && <span className="key-session-tag">Current session</span>}
                </div>
                {key.label && <p>{key.label}</p>}
              </div>
              <div className="key-row-actions">
                <span className={`key-status-pill is-${key.status}`}>{key.status}</span>
                {isActive && (
                  <button
                    type="button"
                    className={`key-revoke-btn${confirming ? ' is-confirm' : ''}`}
                    disabled={busy}
                    onClick={() => revoke(key)}
                    aria-label={confirming ? `Confirm revoke ${key.prefix}` : `Revoke key ${key.prefix}`}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    {confirming ? 'Confirm revoke' : 'Revoke'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!keys.length && <p className="keys-empty">No keys listed.</p>}
    </section>
  );
}

export function BillingView({ report }: { report: DashboardReport }) {
  return <section className="dash-card workspace-view"><span className="view-meta"><CreditCard size={15} />Current subscription</span><h2>{planName(report.subscription.plan)} plan · {report.subscription.status}</h2>
    <dl className="billing-breakdown"><div><dt>Monthly plan price</dt><dd>{dollars(report.monthlyPrice, true)}</dd></div><div><dt>Current period flat fee</dt><dd>{dollars(report.billing.base_fee_micro_usd)}</dd></div>
      <div><dt>Metered usage · audit only</dt><dd>{dollars(report.billing.usage_cost_micro_usd)}</dd></div></dl>
    {billingPaused(report.subscription.status) && <p>Settle the outstanding Stripe invoice for this subscription. After Stripe confirms payment, refresh reports to check your metering status.</p>}</section>;
}
