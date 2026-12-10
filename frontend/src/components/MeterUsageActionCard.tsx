import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, Check, ChevronDown, Info,
  KeyRound, LoaderCircle, Minus, Plus, RefreshCw, RotateCcw, ShieldAlert, SlidersHorizontal,
} from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import type { MeteredCall } from '../api/contracts';
import {
  clampTokenInput, compactQuotaLimit, compactRatePerMillion,
  estimateUsageCost, projectQuotaImpact, validateIdempotencyKey,
} from '../api/meterCard';
import { billingPaused, dollars, integer, percentLabel, planName } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './meter-card.css';

type Attempt = { key: string; tokens: { input_tokens: number; output_tokens: number } };
type OutcomeItem = { key: string; call?: MeteredCall; replayed?: boolean; error?: unknown };

export function MeterUsageActionCard({
  mock = false,
  onCommandHub,
}: {
  mock?: boolean;
  onCommandHub?: () => void;
}) {
  const context = useTenantWorkspace();
  const { report, connection } = context;
  const { usage, subscription, billing, pricing, proOffer } = report;
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();

  const [mode, setMode] = useState<'single' | 'burst'>('single');
  const [inputTokens, setInputTokens] = useState(120);
  const [outputTokens, setOutputTokens] = useState(380);
  const [showInfo, setShowInfo] = useState(false);
  const [showQuotaInfo, setShowQuotaInfo] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [idemKey, setIdemKey] = useState<string>(() => crypto.randomUUID());
  const [outcomes, setOutcomes] = useState<OutcomeItem[]>([]);
  const [notice, setNotice] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const pending = useRef<Attempt[] | null>(null);
  const lastAccepted = useRef<Attempt | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    pending.current = null;
    lastAccepted.current = null;
    setOutcomes([]);
    setUncertain(false);
    setRefreshFailed(false);
    setNotice('');
  }, [connection]);

  const inputRate = pricing?.input_rate_micro_per_million ?? 2_500_000;
  const outputRate = pricing?.output_rate_micro_per_million ?? 10_000_000;
  const hasRates = pricing !== undefined;

  const costResult = estimateUsageCost({
    inputTokens,
    outputTokens,
    inputRate,
    outputRate,
  });

  const impact = projectQuotaImpact({
    usage,
    inputTokens,
    outputTokens,
    burst: mode === 'burst',
  });

  const keyError = validateIdempotencyKey(idemKey);
  const paused = billingPaused(subscription.status);
  const disabled = busy || context.writesPaused || refreshFailed || (!uncertain && impact.singleTokens === 0);

  async function synchronize(signal: AbortSignal) {
    try {
      await context.syncUsage(signal);
      if (!signal.aborted) setRefreshFailed(false);
    } catch (error) {
      if (!signal.aborted) {
        setRefreshFailed(true);
        setNotice('Usage reports failed to refresh. Retry reports only; do not re-submit accepted writes.');
        context.onError(error);
      }
    }
  }

  function submit(replay = false) {
    if (disabled || inFlight.current) return;
    if (replay && !lastAccepted.current) {
      setNotice('Meter a call first to retain its exact Idempotency-Key and token payload for replay.');
      return;
    }
    if (!replay && !pending.current && keyError) {
      setShowSettings(true);
      setNotice(keyError);
      return;
    }
    if (!replay && !pending.current && impact.singleTokens === 0) {
      setNotice('Enter at least 1 input or output token before sending.');
      return;
    }

    const tokens = { input_tokens: clampTokenInput(inputTokens), output_tokens: clampTokenInput(outputTokens) };
    const jobs: Attempt[] = pending.current ?? (
      replay
        ? [lastAccepted.current!]
        : mode === 'burst'
          ? Array.from({ length: 5 }, (_, idx) => ({
              key: idx === 0 ? idemKey.trim() : crypto.randomUUID(),
              tokens,
            }))
          : [{ key: idemKey.trim(), tokens }]
    );

    pending.current = jobs;
    inFlight.current = true;
    setNotice('');
    setOutcomes([]);

    void run(async (signal) => {
      try {
        const results: OutcomeItem[] = await Promise.all(
          jobs.map(async (job) => {
            try {
              const res = await connection.execute(job.key, job.tokens, signal);
              return { key: job.key, ...res };
            } catch (error) {
              return { key: job.key, error };
            }
          }),
        );
        signal.throwIfAborted();
        setOutcomes(results);

        const unknown = results.filter(
          (row) => row.error && (!(row.error instanceof ApiError) || row.error.status >= 500),
        );
        pending.current = unknown.length ? jobs.filter((job) => unknown.some((row) => row.key === job.key)) : null;
        setUncertain(unknown.length > 0);

        const accepted = results.find((row) => row.call);
        if (accepted) {
          lastAccepted.current = jobs.find((job) => job.key === accepted.key) ?? null;
          if (!replay && mode === 'single') {
            setIdemKey(crypto.randomUUID());
          }
        }

        const denied = results.find((row) => row.error instanceof ApiError && row.error.status === 401);
        if (denied) {
          context.onError(denied.error);
          return;
        }
        await synchronize(signal);
      } finally {
        inFlight.current = false;
      }
    }, (error) => {
      inFlight.current = false;
      setNotice(errorMessage(error));
      context.onError(error);
    });
  }

  function swapTokens() {
    setInputTokens(outputTokens);
    setOutputTokens(inputTokens);
  }

  const ctaLabel = busy
    ? 'Metering…'
    : uncertain
      ? 'Retry Uncertain Request'
      : paused
        ? `Send Call (402 billing_${subscription.status})`
        : impact.wouldExceed
          ? 'Trigger 429 Quota Limit'
          : mode === 'burst'
            ? `Simulate 5× Burst · ${hasRates ? `${integer(costResult.combinedMicroUsd * 5)} µ$` : '5 calls'}`
            : `Simulate Metered Call · ${hasRates ? `${integer(costResult.combinedMicroUsd)} µ$` : 'Send'}`;

  const firstOutcome = outcomes[0];
  const acceptedCount = outcomes.filter((o) => o.call && !o.replayed).length;
  const replayedCount = outcomes.filter((o) => o.call && o.replayed).length;
  const blockedOutcome = outcomes.find((o) => o.error instanceof ApiError);

  return (
    <section className="meter-backdrop" aria-label="Precision Token and Micro-Dollar Metering">
      {/* Subtle live workspace backdrop matching reference depth */}
      <div className="meter-context-layer" aria-hidden="true">
        <div className="meter-context-card">
          <div className="text-xs text-slate-500">Accrued Cost (µ$)</div>
          <div className="text-2xl font-mono font-bold mt-2">{dollars(billing.usage_cost_micro_usd)}</div>
          <div className="text-xs text-slate-400 mt-1">{integer(billing.usage_cost_micro_usd)} µ$ metered</div>
        </div>
        <div className="meter-context-card">
          <div className="text-xs text-slate-500">Monthly Calls</div>
          <div className="text-2xl font-mono font-bold mt-2">{integer(usage.api_calls_used)} / {integer(usage.api_calls_limit)}</div>
          <div className="text-xs text-slate-400 mt-1">{percentLabel(impact.projectedCallsPct)} after call</div>
        </div>
        <div className="meter-context-card">
          <div className="text-xs text-slate-500">Token Allowance</div>
          <div className="text-2xl font-mono font-bold mt-2">{integer(usage.tokens_used)} / {integer(usage.tokens_limit)}</div>
          <div className="text-xs text-slate-400 mt-1">{planName(subscription.plan)} Plan</div>
        </div>
      </div>

      <div className="meter-overlay">
        <motion.article
          initial={{ opacity: 0, y: reduced ? 0 : 10, scale: reduced ? 1 : 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: reduced ? 0 : 0.2 }}
          className="meter-card"
        >
          {/* Top Header Bar */}
          <header className="flex items-center justify-between mb-4">
            <a href="#/dashboard" className="meter-icon-btn" aria-label="Back to Overview">
              <ArrowLeft size={15} />
            </a>

            <div className="flex items-center gap-1.5">
              <h1 className="text-base font-semibold text-slate-900 m-0">Meter API Usage</h1>
              <button
                type="button"
                aria-label="Pricing and rounding info"
                aria-expanded={showInfo}
                title="Integer micro-dollar pricing with half-up rounding applied once per record"
                onClick={() => setShowInfo(!showInfo)}
                className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
              >
                <Info size={14} />
              </button>
            </div>

            <button
              type="button"
              aria-label="Idempotency key settings"
              aria-expanded={showSettings}
              onClick={() => setShowSettings(!showSettings)}
              className="meter-icon-btn"
            >
              <SlidersHorizontal size={15} />
            </button>
          </header>

          <AnimatePresence>
            {showInfo && (
              <motion.p
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 mb-3 leading-relaxed"
              >
                Integer micro-dollar pricing with half-up rounding applied once per record (Invariant I1). Server response cost is authoritative.
              </motion.p>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {showSettings && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 mb-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="meter-idem-input" className="text-[11px] font-semibold text-slate-700 flex items-center gap-1">
                    <KeyRound size={12} /> Idempotency-Key (8–128 chars)
                  </label>
                  <button
                    type="button"
                    disabled={uncertain || busy}
                    onClick={() => setIdemKey(crypto.randomUUID())}
                    className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={10} /> New UUID
                  </button>
                </div>
                <input
                  id="meter-idem-input"
                  type="text"
                  value={idemKey}
                  disabled={uncertain || busy}
                  onChange={(e) => setIdemKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
                />
                {keyError && <p className="text-[11px] text-rose-600 m-0">{keyError}</p>}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] text-slate-500">
                    {lastAccepted.current ? `Last accepted: ${lastAccepted.current.key.slice(0, 8)}…` : 'No call sent yet in this card'}
                  </span>
                  <button
                    type="button"
                    disabled={!lastAccepted.current || disabled || uncertain}
                    onClick={() => submit(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw size={11} /> Replay Last Key
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Segmented Pill Switcher */}
          <div className="bg-slate-100 p-1 rounded-xl grid grid-cols-2 mb-5" role="tablist" aria-label="Execution mode">
            {([
              { id: 'single', label: 'Single Call' },
              { id: 'burst', label: 'Concurrent Burst (5×)' },
            ] as const).map((tab) => {
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={uncertain || busy}
                  onClick={() => setMode(tab.id)}
                  className={`relative z-10 py-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
                    active ? 'text-slate-900 font-medium' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="meterModePill"
                      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                      className="absolute inset-0 bg-white rounded-lg shadow-2xs -z-10"
                    />
                  )}
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Section A: Active Plan & Endpoint */}
          <div>
            <h2 className="text-xs font-semibold text-slate-800 mb-2 mt-0">Active Plan &amp; Endpoint</h2>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 mb-4">
              <div className="meter-select-wrap">
                <label htmlFor="meter-plan-select" className="sr-only">Active plan tier</label>
                <select
                  id="meter-plan-select"
                  className="meter-select"
                  value={subscription.plan}
                  onChange={(e) => {
                    if (e.target.value === 'upgrade') window.location.hash = '#/billing';
                  }}
                >
                  <option value={subscription.plan}>
                    {planName(subscription.plan)} Plan ({compactQuotaLimit(usage.api_calls_limit)} / {compactQuotaLimit(usage.tokens_limit)})
                  </option>
                  {subscription.plan === 'free' && proOffer && (
                    <option value="upgrade">
                      Upgrade to Pro ({compactQuotaLimit(proOffer.monthly_call_limit)} / {compactQuotaLimit(proOffer.monthly_token_limit)}) →
                    </option>
                  )}
                </select>
                <ChevronDown size={13} />
              </div>

              <button
                type="button"
                aria-label="Swap input and output token counts"
                title="Swap input and output tokens"
                disabled={uncertain || busy}
                onClick={swapTokens}
                className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 grid place-items-center cursor-pointer"
              >
                <ArrowLeftRight size={13} />
              </button>

              <div className="meter-select-wrap">
                <label htmlFor="meter-endpoint-select" className="sr-only">Metering endpoint</label>
                <select id="meter-endpoint-select" className="meter-select" value="/v1/usage/simulate" onChange={() => {}}>
                  <option value="/v1/usage/simulate">/v1/usage/simulate</option>
                </select>
                <ChevronDown size={13} />
              </div>
            </div>
          </div>

          {/* Section B: Configure Tokens */}
          <div>
            <h2 className="text-xs font-semibold text-slate-800 mb-2 mt-0">Configure Tokens</h2>

            {/* Row 1: Input Tokens */}
            <label htmlFor="meter-input-tokens" className="block text-[11px] text-slate-500 mb-1">
              Input tokens {hasRates ? `(${integer(inputRate)} µ$ / 1M)` : ''}
            </label>
            <div className="grid grid-cols-12 gap-2">
              <input
                id="meter-input-tokens"
                type="number"
                min={0}
                max={1_000_000}
                step={1}
                value={inputTokens}
                disabled={uncertain || busy}
                onChange={(e) => setInputTokens(clampTokenInput(Number(e.target.value)))}
                className="col-span-7 meter-number-input"
              />
              <div className="col-span-5 meter-token-badge">
                <span className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[8px] font-bold grid place-items-center flex-shrink-0" aria-hidden="true">I</span>
                <select
                  aria-label="Input token preset"
                  disabled={uncertain || busy}
                  value={[120, 500, 2500, 10000].includes(inputTokens) ? String(inputTokens) : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') setInputTokens(Number(e.target.value));
                  }}
                >
                  <option value="custom">IN-TOK</option>
                  <option value="120">IN-TOK · 120</option>
                  <option value="500">IN-TOK · 500</option>
                  <option value="2500">IN-TOK · 2.5K</option>
                  <option value="10000">IN-TOK · 10K</option>
                </select>
                <ChevronDown size={13} />
              </div>
            </div>
            <div className="flex justify-between text-[11px] mt-1 mb-3 gap-2">
              <span className="text-slate-500">
                {hasRates
                  ? `${costResult.exactSplit ? 'Cost:' : 'Est. share:'} ${integer(costResult.inputShareMicroUsd)} µ$ (${dollars(costResult.inputShareMicroUsd)})`
                  : 'Rate unavailable'}
              </span>
              <span className="text-slate-500">
                Remaining: <span className="text-indigo-600 font-medium">{integer(impact.remainingTokensBefore)} tok ({percentLabel(impact.remainingPct)})</span>
              </span>
            </div>

            {/* Row 2: Output Tokens */}
            <label htmlFor="meter-output-tokens" className="block text-[11px] text-slate-500 mb-1">
              Output tokens {hasRates ? `(${integer(outputRate)} µ$ / 1M)` : ''}
            </label>
            <div className="grid grid-cols-12 gap-2">
              <input
                id="meter-output-tokens"
                type="number"
                min={0}
                max={1_000_000}
                step={1}
                value={outputTokens}
                disabled={uncertain || busy}
                onChange={(e) => setOutputTokens(clampTokenInput(Number(e.target.value)))}
                className="col-span-7 meter-number-input"
              />
              <div className="col-span-5 meter-token-badge">
                <span className="w-4 h-4 rounded-full bg-cyan-500 text-white text-[8px] font-bold grid place-items-center flex-shrink-0" aria-hidden="true">O</span>
                <select
                  aria-label="Output token preset"
                  disabled={uncertain || busy}
                  value={[380, 1000, 5000, 50000].includes(outputTokens) ? String(outputTokens) : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') setOutputTokens(Number(e.target.value));
                  }}
                >
                  <option value="custom">OUT-TOK</option>
                  <option value="380">OUT-TOK · 380</option>
                  <option value="1000">OUT-TOK · 1K</option>
                  <option value="5000">OUT-TOK · 5K</option>
                  <option value="50000">OUT-TOK · 50K</option>
                </select>
                <ChevronDown size={13} />
              </div>
            </div>
            <div className="flex justify-between text-[11px] mt-1 mb-4 gap-2">
              <span className="text-slate-500">
                {hasRates
                  ? `${costResult.exactSplit ? 'Cost:' : 'Est. share:'} ${integer(costResult.outputShareMicroUsd)} µ$ (${dollars(costResult.outputShareMicroUsd)})`
                  : 'Rate unavailable'}
              </span>
              <span className="text-slate-500">
                Total:{' '}
                <span className="text-indigo-600 font-medium">
                  {hasRates ? `${integer(costResult.combinedMicroUsd)} µ$ (${dollars(costResult.combinedMicroUsd)})` : 'Rate unavailable'}
                </span>
              </span>
            </div>
          </div>

          {/* Section C: Quota Impact Range & Dual Steppers */}
          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1">
                Quota Impact
                <button
                  type="button"
                  aria-label="Quota saturation details"
                  onClick={() => setShowQuotaInfo(!showQuotaInfo)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <Info size={12} />
                </button>
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mb-2.5 mt-0">
              Post-call usage:{' '}
              <strong className="font-semibold text-slate-900 font-mono tabular-nums">
                {integer(impact.projectedCalls)} / {integer(usage.api_calls_limit)} calls ({percentLabel(impact.projectedCallsPct)})
              </strong>
            </p>
            {showQuotaInfo && (
              <p className="text-[11px] text-slate-500 bg-slate-50 rounded-lg p-2 mb-2.5 leading-relaxed">
                Monthly calls and tokens are enforced atomically in PostgreSQL. Requests that exceed either limit return <code>429</code> without modifying counters.
              </p>
            )}

            {/* Gradient Saturation Bar */}
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">Min</span>
              <div
                className="relative flex-1 h-2 rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500"
                role="img"
                aria-label={`Token quota saturation: currently ${percentLabel(impact.currentTokenPct)}, projected ${percentLabel(impact.projectedTokenPct)}`}
              >
                <motion.span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-amber-500 shadow-xs"
                  animate={{ left: `${impact.currentTokenPct}%` }}
                  transition={{ duration: reduced ? 0 : 0.25 }}
                  title={`Current usage: ${percentLabel(impact.currentTokenPct)}`}
                />
                <motion.span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-indigo-600 shadow-xs"
                  animate={{ left: `${impact.projectedTokenPct}%` }}
                  transition={{ duration: reduced ? 0 : 0.25 }}
                  title={`Post-request usage: ${percentLabel(impact.projectedTokenPct)}`}
                />
              </div>
              <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">Max</span>
            </div>
            <div className="flex justify-between text-[10px] text-slate-400 mb-3">
              <span>Current: {percentLabel(impact.currentTokenPct)}</span>
              <span>Projected: {percentLabel(impact.projectedTokenPct)}</span>
            </div>

            {/* Dual - / + Stepper Boxes */}
            <div className="grid grid-cols-2 gap-2.5 my-3">
              <div>
                <div className="text-[10px] text-slate-400 text-center mb-1">Input Tokens</div>
                <div className="meter-stepper">
                  <button
                    type="button"
                    aria-label="Decrease input tokens by 100"
                    disabled={uncertain || busy || inputTokens <= 0}
                    onClick={() => setInputTokens((v) => clampTokenInput(v - 100))}
                  >
                    <Minus size={12} />
                  </button>
                  <span className="font-mono font-semibold text-xs text-slate-900 tabular-nums">{integer(inputTokens)}</span>
                  <button
                    type="button"
                    aria-label="Increase input tokens by 100"
                    disabled={uncertain || busy || inputTokens >= 1_000_000}
                    onClick={() => setInputTokens((v) => clampTokenInput(v + 100))}
                  >
                    <Plus size={12} />
                  </button>
                </div>
                <div className="text-[10px] text-slate-400 text-center mt-1">
                  {hasRates ? `${compactRatePerMillion(inputRate)} / 1M` : 'Rate unavailable'}
                </div>
              </div>

              <div>
                <div className="text-[10px] text-slate-400 text-center mb-1">Output Tokens</div>
                <div className="meter-stepper">
                  <button
                    type="button"
                    aria-label="Decrease output tokens by 100"
                    disabled={uncertain || busy || outputTokens <= 0}
                    onClick={() => setOutputTokens((v) => clampTokenInput(v - 100))}
                  >
                    <Minus size={12} />
                  </button>
                  <span className="font-mono font-semibold text-xs text-slate-900 tabular-nums">{integer(outputTokens)}</span>
                  <button
                    type="button"
                    aria-label="Increase output tokens by 100"
                    disabled={uncertain || busy || outputTokens >= 1_000_000}
                    onClick={() => setOutputTokens((v) => clampTokenInput(v + 100))}
                  >
                    <Plus size={12} />
                  </button>
                </div>
                <div className="text-[10px] text-slate-400 text-center mt-1">
                  {hasRates ? `${compactRatePerMillion(outputRate)} / 1M` : 'Rate unavailable'}
                </div>
              </div>
            </div>
          </div>

          {/* Section D: Primary CTA */}
          <button
            type="button"
            disabled={disabled}
            onClick={() => submit(false)}
            className="w-full bg-[#1C1D21] hover:bg-black text-white font-medium text-sm rounded-xl py-3.5 shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {busy && <LoaderCircle size={15} className="spinner" />}
            {ctaLabel}
          </button>

          {notice && (
            <p className="mt-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 m-0" role="status">
              {notice}
            </p>
          )}

          {refreshFailed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(synchronize, context.onError)}
              className="mt-2 w-full py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Refresh reports only · no new write
            </button>
          )}

          <AnimatePresence>
            {outcomes.length > 0 && (
              <motion.div
                role="status"
                initial={{ opacity: 0, y: reduced ? 0 : 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={`mt-3 rounded-xl border p-3 text-xs ${
                  blockedOutcome && acceptedCount === 0 && replayedCount === 0
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : replayedCount > 0 && acceptedCount === 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <strong className="inline-flex items-center gap-1.5">
                    {blockedOutcome && acceptedCount === 0 && replayedCount === 0 ? <ShieldAlert size={14} /> : <Check size={14} />}
                    {outcomes.length > 1
                      ? `Burst: ${acceptedCount} metered · ${replayedCount} replayed · ${outcomes.length - acceptedCount - replayedCount} blocked`
                      : firstOutcome?.replayed
                        ? `Idempotency-Replayed · ${integer(firstOutcome.call!.cost_micro_usd)} µ$ original charge`
                        : firstOutcome?.call
                          ? `200 OK · ${integer(firstOutcome.call.cost_micro_usd)} µ$ (${dollars(firstOutcome.call.cost_micro_usd)})`
                          : blockedOutcome?.error instanceof ApiError
                            ? `${blockedOutcome.error.status} ${blockedOutcome.error.code}${blockedOutcome.error.retryAfter ? ` · Retry-After ${blockedOutcome.error.retryAfter}s` : ''}`
                            : 'Outcome uncertain · retained key ready to retry'}
                  </strong>
                  <div className="flex items-center gap-2">
                    {lastAccepted.current && !uncertain && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => submit(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <RotateCcw size={11} /> Replay Same Key
                      </button>
                    )}
                    <a
                      href="#/ledger"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 no-underline"
                    >
                      View in Ledger <ArrowRight size={11} />
                    </a>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Subtle 6-Screen Footer Links */}
          <footer className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 flex-wrap">
            <span>{mock ? 'Mock sandbox' : 'Tenant-scoped'} · {planName(subscription.plan)}</span>
            <nav aria-label="Meter card quick navigation" className="flex items-center gap-2.5 flex-wrap">
              {onCommandHub && (
                <button type="button" onClick={onCommandHub} className="text-slate-600 hover:text-slate-900 cursor-pointer">
                  Command Hub
                </button>
              )}
              <a href="#/ledger" className="text-slate-600 hover:text-slate-900 no-underline">Ledger</a>
              <a href="#/keys" className="text-slate-600 hover:text-slate-900 no-underline">Keys</a>
              <a href="#/billing" className="text-slate-600 hover:text-slate-900 no-underline">Billing</a>
              <a href="#/settings" className="text-slate-600 hover:text-slate-900 no-underline">Settings</a>
            </nav>
          </footer>
        </motion.article>
      </div>
    </section>
  );
}
