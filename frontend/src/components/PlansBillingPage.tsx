import { motion } from 'framer-motion';
import { BadgeCheck, Check, CreditCard, Info, Layers, ShieldAlert, X } from 'lucide-react';
import { formatAllowanceLabel, resolvePlanCards } from '../api/billingPlan';
import { dollars, planName } from '../api/overview';
import { workspaceHref } from './DashboardShell';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import './plans-billing.css';

interface Props {
  mock: boolean;
  busy: boolean;
  statusMessage?: string;
  onUpgrade: () => void;
  onOpenModal?: () => void;
}

export function PlansBillingPage({ mock, busy, statusMessage, onUpgrade, onOpenModal }: Props) {
  const { report } = useTenantWorkspace();
  const resolved = resolvePlanCards(report);
  const { free, pro, activePlan, status, paused } = resolved;

  const freeFeatures = [
    formatAllowanceLabel(free.callLimit, 'metered API calls per UTC month', 'Monthly API call limit set by /plans'),
    formatAllowanceLabel(free.tokenLimit, 'total tokens per UTC month', 'Monthly token allowance set by /plans'),
    free.inputRate != null && free.outputRate != null
      ? `Rates: ${dollars(free.inputRate, true)} in · ${dollars(free.outputRate, true)} out per 1M tokens`
      : 'Configured token rates loaded from GET /plans',
    'Idempotent request metering & read-only UTC audit reports',
  ];

  const proFeatures = [
    formatAllowanceLabel(pro.callLimit, 'metered API calls per billing period', 'Expanded monthly API calls via /plans'),
    formatAllowanceLabel(pro.tokenLimit, 'total tokens per billing period', 'Expanded monthly token allowance via /plans'),
    'Flat monthly invoice fee — metered usage logged for audit only',
    pro.inputRate != null && pro.outputRate != null
      ? `Rates: ${dollars(pro.inputRate, true)} in · ${dollars(pro.outputRate, true)} out · Hosted Stripe Checkout`
      : 'Hosted Stripe Checkout activation & webhook reconciliation',
  ];

  return (
    <section className="billing-stage" aria-label="Plans & Billing">
      <div className="billing-backdrop-shapes" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <div className="billing-stage-inner">
        <header className="billing-stage-head">
          <h2>Upgrade Plan</h2>
          <div className="billing-stage-actions">
            {onOpenModal && (
              <button
                type="button"
                className="billing-compare-btn"
                onClick={onOpenModal}
              >
                <Layers size={14} aria-hidden="true" />
                3-Tier Plan Modal
              </button>
            )}
            <a
              href={workspaceHref('dashboard')}
              className="billing-close"
              aria-label="Return to Overview"
            >
              <X size={19} />
            </a>
          </div>
        </header>

        <div className="billing-plan-grid">
          <motion.article
            className={`billing-glass-card${free.isCurrent ? ' is-current' : ''}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            aria-label="Free plan"
          >
            <div className="plan-card-top">
              <span className="plan-tier-label">{free.title}</span>
              {free.isCurrent && (
                <span className="plan-active-seal" title="Current active plan">
                  <BadgeCheck size={20} aria-label="Current plan badge" />
                </span>
              )}
            </div>

            <div className="plan-hero-price">
              <strong>{free.priceText ?? '—'}</strong>
              <span>/ month</span>
            </div>

            <button
              type="button"
              className="plan-cta is-muted"
              disabled
              aria-disabled="true"
            >
              {free.isCurrent ? 'Current Plan' : 'Base Free Tier'}
            </button>

            <ul className="plan-feature-list">
              {freeFeatures.map((line) => (
                <li key={line}>
                  <Check size={14} aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </motion.article>

          <motion.article
            className={`billing-glass-card${pro.isCurrent ? ' is-current' : ''}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.04 }}
            aria-label="Pro plan"
          >
            <div className="plan-card-top">
              <span className="plan-tier-label">{pro.title}</span>
              {pro.isCurrent && (
                <span className="plan-active-seal" title={`Current plan (${status})`}>
                  <BadgeCheck size={20} aria-label="Current plan badge" />
                </span>
              )}
            </div>

            <div className="plan-hero-price">
              <strong>{pro.priceText ?? 'Configured'}</strong>
              <span>/ month</span>
            </div>

            {pro.isCurrent ? (
              <button
                type="button"
                className="plan-cta is-muted"
                disabled
                aria-disabled="true"
              >
                {paused ? `Current Plan · ${status}` : 'Current Plan'}
              </button>
            ) : (
              <button
                type="button"
                className="plan-cta is-white"
                disabled={busy || !pro.priceText}
                onClick={onUpgrade}
              >
                {busy ? 'Opening Checkout…' : 'Upgrade'}
              </button>
            )}

            <ul className="plan-feature-list">
              {proFeatures.map((line) => (
                <li key={line}>
                  <Check size={14} aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </motion.article>
        </div>

        {statusMessage && (
          <div className="billing-inline-status" role="status">
            <Info size={15} aria-hidden="true" />
            <span>{statusMessage}</span>
          </div>
        )}

        <section className="billing-summary-glass" aria-label="Current billing summary">
          <div className="billing-summary-head">
            <span className="billing-summary-title">
              <CreditCard size={14} aria-hidden="true" />
              <h3>{planName(report.subscription.plan)} plan · {status}</h3>
            </span>
            <span className="billing-summary-period">
              {report.usage.period_start} → {report.usage.period_end} UTC
            </span>
          </div>

          <dl className="billing-summary-grid">
            <div>
              <dt>Monthly plan price</dt>
              <dd>{dollars(report.monthlyPrice, true)}</dd>
            </div>
            <div>
              <dt>Current period flat fee</dt>
              <dd>{dollars(report.billing.base_fee_micro_usd)}</dd>
            </div>
            <div>
              <dt>Metered usage · audit only</dt>
              <dd>{dollars(report.billing.usage_cost_micro_usd)}</dd>
            </div>
          </dl>

          {paused && (
            <div className="billing-paused-note" role="alert">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>
                Settle the outstanding Stripe invoice for this subscription. After Stripe confirms payment, refresh reports to check your metering status.
              </span>
            </div>
          )}

          <div className="billing-summary-foot">
            <p>
              {mock
                ? `Mock API mode previews Pro (${pro.priceText ?? 'configured rate'}/month) without invoking Stripe Checkout or activating Pro.`
                : activePlan === 'pro'
                  ? 'Cancelling or downgrading Pro reconciles via Stripe customer.subscription.deleted webhook back to Free limits.'
                  : 'Upgrading launches hosted Stripe Checkout (POST /subscriptions) and activates Pro once webhook verification completes.'}
            </p>
            <nav className="billing-quick-links" aria-label="Workspace routes">
              <a href={workspaceHref('dashboard')}>Overview</a>
              <a href={workspaceHref('playground')}>API Simulator</a>
              <a href={workspaceHref('ledger')}>Usage Ledger</a>
              <a href={workspaceHref('keys')}>API Keys</a>
              <a href={workspaceHref('settings')}>Settings</a>
            </nav>
          </div>
        </section>
      </div>
    </section>
  );
}
