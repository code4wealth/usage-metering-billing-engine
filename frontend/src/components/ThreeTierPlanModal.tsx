import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft, CheckCircle2, ExternalLink, PhoneCall, Receipt, RefreshCw, X,
} from 'lucide-react';
import { computeCallMultiplier, formatShortMonthly, resolvePlanCards } from '../api/billingPlan';
import { ApiError, errorMessage } from '../api/contracts';
import { integer } from '../api/overview';
import { workspaceHref } from './DashboardShell';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './three-tier-plan-modal.css';

export type MockBillingPreview = 'healthy' | 'pro_active' | 'past_due';

interface Props {
  mock: boolean;
  onClose: () => void;
  onPreviewMockBilling?: (state: MockBillingPreview) => void;
}

export function ThreeTierPlanModal({ mock, onClose, onPreviewMockBilling }: Props) {
  const { report, connection, syncUsage, onError } = useTenantWorkspace();
  const { run, busy } = useRequest();

  const [step, setStep] = useState<'select' | 'checkout'>('select');
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [showPricingInfo, setShowPricingInfo] = useState(false);
  const [showSpecInfo, setShowSpecInfo] = useState(false);
  const [showDowngradeInfo, setShowDowngradeInfo] = useState(false);
  const [showWebhookPanel, setShowWebhookPanel] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(true);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const resolved = resolvePlanCards(report);
  const { free, pro, activePlan, status, paused } = resolved;

  const freePriceShort = formatShortMonthly(free.priceText ? (free.priceText === '$0.00' ? 0 : null) : null, free.priceText ? `${free.priceText}/mth` : '$0/mth');
  const proPlanRow = report.plans?.find((item) => item.code === 'pro');
  const freePlanRow = report.plans?.find((item) => item.code === 'free');
  const proPriceMicro = proPlanRow?.base_price_micro_usd ?? report.proOffer?.base_price_micro_usd ?? (activePlan === 'pro' ? report.monthlyPrice : null);
  const freePriceMicro = freePlanRow?.base_price_micro_usd ?? (activePlan === 'free' ? report.monthlyPrice : null);

  const proPriceHeading = formatShortMonthly(proPriceMicro, 'Configured');
  const freePriceHeading = formatShortMonthly(freePriceMicro, '$0/mth');
  const callMultiplier = computeCallMultiplier(pro.callLimit, free.callLimit);

  const activeInRate = report.pricing?.input_rate_micro_per_million ?? pro.inputRate ?? free.inputRate;
  const activeOutRate = report.pricing?.output_rate_micro_per_million ?? pro.outputRate ?? free.outputRate;

  function beginUpgrade() {
    if (activePlan !== 'free') return;
    setLocalError('');
    setLocalNotice('');
    void run(async (signal) => {
      const url = await connection.upgrade(signal);
      signal.throwIfAborted();
      setCheckoutUrl(url);
      setStep('checkout');
    }, (reason) => {
      if (reason instanceof ApiError && reason.status === 401) {
        onError(reason);
        onClose();
        return;
      }
      setLocalError(errorMessage(reason));
    });
  }

  function refreshSubscription() {
    setLocalError('');
    setLocalNotice('');
    void run(async (signal) => {
      await syncUsage(signal);
      signal.throwIfAborted();
      setLocalNotice('Refreshed subscription and quota snapshot from workspace reports.');
    }, (reason) => {
      if (reason instanceof ApiError && reason.status === 401) {
        onError(reason);
        onClose();
        return;
      }
      setLocalError(errorMessage(reason));
    });
  }

  function applyMockPreview(next: MockBillingPreview, label: string) {
    if (!mock || !onPreviewMockBilling) return;
    onPreviewMockBilling(next);
    setLocalNotice(label);
  }

  return (
    <div
      className="ttpm-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="ttpm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ttpm-title"
      >
        <header className="ttpm-header">
          <div>
            <h2 id="ttpm-title">Choose your plan</h2>
            <p className="ttpm-subtitle">
              Scale your metered API throughput with predictable flat monthly pricing and atomic UTC quota enforcement.
            </p>
          </div>

          <div className="ttpm-utilities">
            <div className="ttpm-tooltip-anchor">
              {(tooltipVisible || showWebhookPanel) && (
                <span className="ttpm-tooltip" role="tooltip">
                  Simulate webhook
                </span>
              )}
              <button
                type="button"
                className="ttpm-icon-btn"
                aria-label="Simulate webhook"
                aria-expanded={showWebhookPanel}
                onMouseEnter={() => setTooltipVisible(true)}
                onFocus={() => setTooltipVisible(true)}
                onClick={() => setShowWebhookPanel((value) => !value)}
              >
                <PhoneCall size={17} />
              </button>
            </div>

            <a
              href={workspaceHref('ledger')}
              className="ttpm-icon-btn"
              aria-label="Inspect Usage Ledger"
              title="Open Usage Ledger"
              onClick={onClose}
            >
              <Receipt size={17} />
            </a>

            <button
              type="button"
              className="ttpm-icon-btn"
              aria-label="Close plan modal"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <AnimatePresence mode="wait">
          {step === 'select' ? (
            <motion.div
              key="step-1"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <div className="ttpm-tray">
                <section className="ttpm-col" aria-label="Free plan">
                  <div>
                    <p className="ttpm-price ttpm-mono">{freePriceHeading || freePriceShort}</p>
                    <h3 className="ttpm-tier-name">
                      Free plan
                      {activePlan === 'free' && <span className="ttpm-tier-tag">Active</span>}
                    </h3>
                    <p className="ttpm-tier-sub">Billed per UTC month.</p>

                    <ul className="ttpm-features">
                      <li>
                        <CheckCircle2 size={15} />
                        <span>
                          <strong className="ttpm-mono">{free.callLimit != null ? integer(free.callLimit) : 'Configured'} API calls</strong> / UTC month
                        </span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>
                          <strong className="ttpm-mono">{free.tokenLimit != null ? integer(free.tokenLimit) : 'Configured'} tokens</strong> / UTC month
                        </span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>SHA-256 <code className="ttpm-mono">X-API-Key</code> auth</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>24h idempotency deduplication</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Hard <code className="ttpm-mono">429</code> + <code className="ttpm-mono">Retry-After</code> gate</span>
                      </li>
                    </ul>
                  </div>

                  {activePlan === 'free' ? (
                    <button type="button" className="ttpm-btn-outline" disabled>
                      Current plan
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ttpm-btn-outline"
                      onClick={() => setShowDowngradeInfo((value) => !value)}
                    >
                      Downgrade plan
                    </button>
                  )}
                </section>

                <section className="ttpm-col is-featured" aria-label="Pro plan">
                  <div>
                    <p className="ttpm-price ttpm-mono">{proPriceHeading}</p>
                    <h3 className="ttpm-tier-name">
                      Pro plan
                      {activePlan === 'pro' && (
                        <span className={`ttpm-tier-tag${paused ? ' is-paused' : ''}`}>
                          {paused ? status : 'Active'}
                        </span>
                      )}
                    </h3>
                    <p className="ttpm-tier-sub">
                      <span className="ttpm-mono">
                        {proPriceMicro != null ? `${integer(proPriceMicro)} µ$` : 'Configured'}
                      </span>{' '}
                      flat monthly fee.
                    </p>

                    <ul className="ttpm-features">
                      <li>
                        <CheckCircle2 size={15} />
                        <span>
                          <strong className="ttpm-mono">{pro.callLimit != null ? integer(pro.callLimit) : 'Configured'} API calls</strong>
                          {callMultiplier ? ` (${callMultiplier})` : ''}
                        </span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>
                          <strong className="ttpm-mono">{pro.tokenLimit != null ? integer(pro.tokenLimit) : 'Configured'} tokens</strong> / UTC month
                        </span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Integer <code className="ttpm-mono">µ$</code> usage audit ledger</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Automated UTC Day-1 invoicing</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Real-time Stripe Checkout sync</span>
                      </li>
                    </ul>
                  </div>

                  {activePlan === 'pro' ? (
                    <button type="button" className="ttpm-btn-dark" disabled>
                      {paused ? `Current plan (${status})` : 'Current plan'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ttpm-btn-dark"
                      disabled={busy || proPriceMicro == null}
                      onClick={beginUpgrade}
                    >
                      {busy ? 'Creating Checkout…' : 'Upgrade to Pro'}
                    </button>
                  )}
                </section>

                <section className="ttpm-col" aria-label="Dedicated tier">
                  <div>
                    <p className="ttpm-price ttpm-mono">Custom</p>
                    <h3 className="ttpm-tier-name">Dedicated tier</h3>
                    <p className="ttpm-tier-sub">Configured via plans table.</p>

                    <ul className="ttpm-features">
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Custom call &amp; token ceilings</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Immutable audit log &amp; history</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Multi-key service isolation</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Custom rate-limit thresholds</span>
                      </li>
                      <li>
                        <CheckCircle2 size={15} />
                        <span>Dedicated Stripe billing sync</span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    className="ttpm-btn-outline"
                    aria-expanded={showSpecInfo}
                    onClick={() => setShowSpecInfo((value) => !value)}
                  >
                    Inspect Plan Spec
                  </button>
                </section>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="step-2"
              className="ttpm-step2"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <button
                type="button"
                className="ttpm-back-btn"
                onClick={() => setStep('select')}
              >
                <ArrowLeft size={14} />
                Back to 3-tier comparison
              </button>

              <h3 className="ttpm-tier-name" style={{ marginTop: 0 }}>
                {checkoutUrl ? 'Stripe Checkout Session Ready' : 'Mock Checkout Preview'}
              </h3>

              {checkoutUrl ? (
                <>
                  <p className="ttpm-subtitle">
                    <code className="ttpm-mono">POST /api/subscriptions</code> returned a hosted Stripe Checkout URL.
                    Opening Checkout alone never activates Pro; payment completes via Stripe Checkout and signed{' '}
                    <code className="ttpm-mono">/webhooks/stripe</code> delivery.
                  </p>
                  <div className="ttpm-url-box ttpm-mono">{checkoutUrl}</div>
                  <div className="ttpm-step2-actions">
                    <button
                      type="button"
                      className="ttpm-btn-dark"
                      onClick={() => window.location.assign(checkoutUrl)}
                    >
                      Open Hosted Stripe Checkout <ExternalLink size={13} style={{ display: 'inline', marginLeft: 4 }} />
                    </button>
                    <button
                      type="button"
                      className="ttpm-btn-outline"
                      disabled={busy}
                      onClick={refreshSubscription}
                    >
                      <RefreshCw size={13} style={{ display: 'inline', marginRight: 5 }} />
                      Refresh Subscription Status
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="ttpm-subtitle">
                    Mock API mode does not call Stripe or forge signed{' '}
                    <code className="ttpm-mono">POST /webhooks/stripe</code> events. Your workspace remains on{' '}
                    <strong>{activePlan}</strong>.
                    {onPreviewMockBilling
                      ? ' Use the mock-only preview buttons below to inspect how all 6 workspace screens react to subscription webhooks:'
                      : ' Switch to FastAPI mode or Demo preview to inspect Stripe Checkout and webhook state changes.'}
                  </p>

                  {onPreviewMockBilling && (
                    <div className="ttpm-step2-actions">
                      <button
                        type="button"
                        className="ttpm-btn-dark"
                        onClick={() => applyMockPreview('pro_active', 'Mock preview updated to Pro active (50,000 calls / 5,000,000 tokens). No real Stripe event was sent.')}
                      >
                        Simulate Webhook: invoice.paid (Mock Preview)
                      </button>
                      <button
                        type="button"
                        className="ttpm-btn-outline"
                        onClick={() => applyMockPreview('past_due', 'Mock preview updated to 402 billing_past_due. No real Stripe event was sent.')}
                      >
                        Simulate Webhook: invoice.payment_failed
                      </button>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {showWebhookPanel && (
          <div className="ttpm-drawer" role="region" aria-label="Webhook preview panel">
            <div className="ttpm-drawer-head">
              <strong>Stripe Webhook Lifecycle ({mock ? 'Mock Preview' : 'Live FastAPI'})</strong>
              <button type="button" className="ttpm-link-btn" onClick={() => setShowWebhookPanel(false)}>
                Hide
              </button>
            </div>
            <p style={{ margin: 0 }}>
              {mock && onPreviewMockBilling
                ? 'Mock preview switches the local demo workspace between Free, Pro active (invoice.paid), and 402 past_due (invoice.payment_failed) without writing to PostgreSQL or calling Stripe.'
                : 'In live FastAPI mode, POST /webhooks/stripe verifies Stripe-Signature HMAC bytes and rejects unsigned client payloads. Use Stripe CLI (`stripe listen --forward-to localhost:8000/api/webhooks/stripe`) and refresh reports.'}
            </p>
            {mock && onPreviewMockBilling ? (
              <div className="ttpm-drawer-actions">
                <button
                  type="button"
                  className="ttpm-chip-btn"
                  onClick={() => applyMockPreview('pro_active', 'Mock preview: invoice.paid applied locally.')}
                >
                  Preview invoice.paid (Pro)
                </button>
                <button
                  type="button"
                  className="ttpm-chip-btn"
                  onClick={() => applyMockPreview('past_due', 'Mock preview: invoice.payment_failed (402 past_due) applied locally.')}
                >
                  Preview invoice.payment_failed (402)
                </button>
                <button
                  type="button"
                  className="ttpm-chip-btn"
                  onClick={() => applyMockPreview('healthy', 'Mock preview reset to Free tier (healthy).')}
                >
                  Reset to Free
                </button>
              </div>
            ) : (
              <div className="ttpm-drawer-actions">
                <button type="button" className="ttpm-chip-btn" disabled={busy} onClick={refreshSubscription}>
                  Refresh Subscription Status
                </button>
              </div>
            )}
          </div>
        )}

        {showSpecInfo && (
          <div className="ttpm-drawer" role="region" aria-label="Plans specification">
            <div className="ttpm-drawer-head">
              <strong>Configured <code className="ttpm-mono">GET /plans</code> Schema</strong>
              <button type="button" className="ttpm-link-btn" onClick={() => setShowSpecInfo(false)}>
                Hide
              </button>
            </div>
            <p style={{ margin: 0 }}>
              Custom tiers are provisioned directly in PostgreSQL <code className="ttpm-mono">plans</code> rows (
              <code className="ttpm-mono">code</code>, <code className="ttpm-mono">monthly_call_limit</code>,{' '}
              <code className="ttpm-mono">monthly_token_limit</code>, <code className="ttpm-mono">base_price_micro_usd</code>,{' '}
              <code className="ttpm-mono">input_rate_micro_per_million</code>, <code className="ttpm-mono">output_rate_micro_per_million</code>).
              {report.plans?.length
                ? ` Loaded plans: ${report.plans.map((p) => `${p.code} (${integer(p.monthly_call_limit)} calls)`).join(' · ')}.`
                : ' No extra custom plan rows are returned by this environment.'}
            </p>
          </div>
        )}

        {showDowngradeInfo && (
          <div className="ttpm-drawer" role="region" aria-label="Downgrade guidance">
            <div className="ttpm-drawer-head">
              <strong>Cancellation &amp; Free Fallback (Decision D-6)</strong>
              <button type="button" className="ttpm-link-btn" onClick={() => setShowDowngradeInfo(false)}>
                Hide
              </button>
            </div>
            <p style={{ margin: 0 }}>
              There is no client-side <code className="ttpm-mono">DELETE /subscriptions</code> endpoint. Canceling Pro in Stripe emits{' '}
              <code className="ttpm-mono">customer.subscription.deleted</code>, which cancels Pro and activates a fresh Free subscription in one transaction.
            </p>
          </div>
        )}

        {showPricingInfo && (
          <div className="ttpm-drawer" role="region" aria-label="Micro-dollar pricing breakdown">
            <div className="ttpm-drawer-head">
              <strong>Micro-Dollar Pricing &amp; UTC Billing Rules</strong>
              <button type="button" className="ttpm-link-btn" onClick={() => setShowPricingInfo(false)}>
                Hide
              </button>
            </div>
            <p className="ttpm-mono" style={{ margin: 0 }}>
              Input: {activeInRate != null ? `${integer(activeInRate)} µ$/1M` : 'Configured by /plans'} · Output:{' '}
              {activeOutRate != null ? `${integer(activeOutRate)} µ$/1M` : 'Configured by /plans'} · Half-up integer rounding once per metered call (D-2 flat Pro monthly invoice; metered cost recorded for audit).
            </p>
          </div>
        )}

        {localNotice && (
          <div className="ttpm-drawer" role="status">
            {localNotice}
          </div>
        )}

        {localError && (
          <div className="ttpm-error" role="alert">
            {localError}
          </div>
        )}

        <footer className="ttpm-footer">
          <button
            type="button"
            className="ttpm-link-btn"
            aria-expanded={showPricingInfo}
            onClick={() => setShowPricingInfo((value) => !value)}
          >
            Find out more
          </button>{' '}
          about our micro-dollar pricing &amp; UTC billing rules.
        </footer>
      </div>
    </div>
  );
}
