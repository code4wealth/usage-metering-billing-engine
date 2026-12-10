import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft, ArrowRight, Bell, ChevronDown, ChevronRight, CreditCard, Download,
  KeyRound, LayoutDashboard, List, Menu, Plus, Receipt, RotateCcw, Search,
  Settings, ShieldAlert, Sparkles, Terminal, X,
} from 'lucide-react';
import { ApiError, errorMessage, sampleTokens } from '../api/contracts';
import {
  compactTokens, filterFrostedRequests, relativeUtcAge,
  utcBillingSubtitle,
} from '../api/frostedAnalytics';
import type { EphemeralSessionEvent, FrostedFilter, FrostedRequestRow } from '../api/frostedAnalytics';
import { billingPaused, dollars, integer, percent, percentLabel, planName } from '../api/overview';
import { LightCreateKeyModal } from './LightCreateKeyModal';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './frosted-workspace.css';

function FrostedModal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current!;
    node.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      node.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="frosted-dialog"
      aria-labelledby={headingId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <header>
        <h2 id={headingId}>{title}</h2>
        <button aria-label={`Close ${title}`} className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

function SidebarContent({
  activeKeys,
  onCreateKey,
  onAnalytics,
  onNavigate,
}: {
  activeKeys: number;
  onCreateKey: () => void;
  onAnalytics: () => void;
  onNavigate?: () => void;
}) {
  const logoId = useId().replaceAll(':', '');
  const navItems = [
    { label: 'Overview', href: '#/dashboard', icon: LayoutDashboard, active: true },
    { label: 'API Simulator', href: '#/playground', icon: Terminal },
    { label: 'Usage Ledger', href: '#/ledger', icon: List },
    { label: 'Plans & Pricing', href: '#/billing', icon: Sparkles },
    { label: 'API Keys', href: '#/keys', icon: KeyRound, badge: String(activeKeys) },
    { label: 'Onboarding & Setup', href: '#/', icon: ShieldAlert, title: 'Return to onboarding (disconnects current workspace)' },
    { label: 'Billing & Invoices', href: '#/billing', icon: Receipt },
  ];

  return (
    <div className="flex flex-col justify-between h-full">
      <div>
        <div className="flex items-center gap-2.5 px-3 pb-6">
          <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
            <defs>
              <linearGradient id={`${logoId}-a`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#60A5FA" />
                <stop offset="100%" stopColor="#2563EB" />
              </linearGradient>
              <linearGradient id={`${logoId}-b`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#1D4ED8" />
              </linearGradient>
            </defs>
            <circle cx="11" cy="11" r="7.5" fill={`url(#${logoId}-a)`} />
            <circle cx="17.5" cy="17.5" r="6.8" fill={`url(#${logoId}-b)`} fillOpacity="0.88" />
          </svg>
          <span className="text-base font-semibold text-white tracking-tight">UME Engine</span>
        </div>
        <nav aria-label="Frosted workspace navigation" className="grid gap-1">
          {navItems.map(({ label, href, icon: Icon, active, badge, title }) => (
            <a
              key={label}
              href={href}
              title={title ?? label}
              aria-current={active ? 'page' : undefined}
              className="frosted-nav-link"
              onClick={onNavigate}
            >
              <Icon size={16} strokeWidth={1.8} />
              <span>{label}</span>
              {badge !== undefined && <span className="frosted-nav-badge">{badge}</span>}
            </a>
          ))}
        </nav>
      </div>

      <div className="pt-4">
        <button className="frosted-view-switch" onClick={() => { onNavigate?.(); onAnalytics(); }}>
          <span className="flex items-center gap-1.5"><ArrowLeft size={13} /> Analytics View</span>
          <ChevronRight size={13} />
        </button>
        <button
          type="button"
          className="w-full bg-[#111418] hover:bg-black text-white font-medium rounded-full py-3 px-4 text-xs shadow-lg flex items-center justify-center gap-1.5 cursor-pointer"
          onClick={() => { onNavigate?.(); onCreateKey(); }}
        >
          <Plus size={14} /> Create API Key
        </button>
      </div>
    </div>
  );
}

export function FrostedWorkspaceOverview({ mock = false, onAnalytics }: { mock?: boolean; onAnalytics: () => void }) {
  const context = useTenantWorkspace();
  const { report, connection } = context;
  const { usage, subscription, billing, proOffer } = report;
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FrostedFilter>('all');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<'alerts' | 'settings' | null>(null);
  const [keyModal, setKeyModal] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [selectedRow, setSelectedRow] = useState<FrostedRequestRow | null>(null);
  const [sessionPrefixes, setSessionPrefixes] = useState<Map<string, string>>(() => new Map());
  const [sessionEvents, setSessionEvents] = useState<EphemeralSessionEvent[]>([]);
  const [lastAttempt, setLastAttempt] = useState<{ key: string; tokens: { input_tokens: number; output_tokens: number } } | null>(null);
  const pendingAttempt = useRef<{ key: string; tokens: { input_tokens: number; output_tokens: number } } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setSessionPrefixes(new Map());
    setSessionEvents([]);
    setLastAttempt(null);
    pendingAttempt.current = null;
    setSelectedRow(null);
    setNotice('');
  }, [connection]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (mobileMenu && !drawer.open) drawer.showModal();
    else if (!mobileMenu && drawer.open) drawer.close();
  }, [mobileMenu]);

  const callsRatio = percent(usage.api_calls_used, usage.api_calls_limit);
  const tokensRatio = percent(usage.tokens_used, usage.tokens_limit);
  const paused = billingPaused(subscription.status);
  const activeKeys = report.keys.filter((key) => key.status === 'active').length;
  const initials = connection.workspace.name.split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase() || 'T';
  const callsRemaining = Math.max(0, usage.api_calls_limit - usage.api_calls_used);

  const alerts = [
    ...(paused ? [`402 billing_${subscription.status}: Metered /v1/* endpoints are paused. Read-only reporting remains active.`] : []),
    ...(callsRatio >= 100 ? [`429 quota_calls_exceeded: Monthly call limit (${integer(usage.api_calls_limit)}) reached for this UTC period.`]
      : callsRatio >= 80 ? [`Approaching call quota: ${percentLabel(callsRatio)} (${integer(usage.api_calls_used)} / ${integer(usage.api_calls_limit)} calls).`] : []),
    ...(tokensRatio >= 100 ? [`429 quota_tokens_exceeded: Monthly token allowance (${integer(usage.tokens_limit)}) reached.`]
      : tokensRatio >= 80 ? [`Approaching token allowance: ${percentLabel(tokensRatio)} (${integer(usage.tokens_used)} / ${integer(usage.tokens_limit)} tokens).`] : []),
  ];

  const rows = useMemo(
    () => filterFrostedRequests(report.history.items, { filter, query, sessionPrefixes, sessionEvents }),
    [report.history.items, filter, query, sessionPrefixes, sessionEvents],
  );

  function exportReport() {
    const payload = {
      exported_at: new Date().toISOString(),
      workspace: connection.workspace,
      subscription,
      usage,
      billing,
      keys: report.keys,
      scope: 'Current summary report and loaded history page; no plaintext API keys included.',
      recent_history: report.history.items,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'frosted-workspace-report.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Exported frosted-workspace-report.json (safe summary; no API secret included).');
  }

  function runSimulate(replay = false) {
    if (busy || context.writesPaused) return;
    const attempt = pendingAttempt.current ?? (replay && lastAttempt ? lastAttempt : { key: crypto.randomUUID(), tokens: { ...sampleTokens } });
    pendingAttempt.current = attempt;
    setNotice('');
    void run(async (signal) => {
      try {
        const result = await connection.execute(attempt.key, attempt.tokens, signal);
        signal.throwIfAborted();
        pendingAttempt.current = null;
        setLastAttempt(attempt);
        setSessionPrefixes((prev) => {
          const next = new Map(prev);
          next.set(result.call.request_id, connection.keyPrefix);
          return next;
        });
        if (result.replayed) {
          setSessionEvents((prev) => [{
            id: `replay-${crypto.randomUUID()}`,
            requestId: result.call.request_id,
            endpoint: 'POST /v1/usage/simulate',
            detail: `${attempt.tokens.input_tokens} in · ${attempt.tokens.output_tokens} out · ${integer(result.call.cost_micro_usd)} µ$ (replayed)`,
            requestedAt: new Date().toISOString(),
            keyPrefix: connection.keyPrefix,
            statusKind: 'replayed',
            label: 'Replayed',
          }, ...prev]);
          setNotice(`200 REPLAYED · ${integer(result.call.cost_micro_usd)} µ$ original charge reused; no new usage added.`);
        } else {
          setNotice(`200 OK · ${integer(result.call.cost_micro_usd)} µ$ (${dollars(result.call.cost_micro_usd)}) metered for ${integer(result.call.total_tokens)} tokens.`);
        }
        await context.syncUsage(signal);
      } catch (error) {
        signal.throwIfAborted();
        const isUncertain = !(error instanceof ApiError) || error.status >= 500;
        pendingAttempt.current = isUncertain ? attempt : null;
        if (error instanceof ApiError && (error.status === 429 || error.status === 402)) {
          setSessionEvents((prev) => [{
            id: `blocked-${crypto.randomUUID()}`,
            requestId: crypto.randomUUID(),
            endpoint: 'POST /v1/usage/simulate',
            detail: error.status === 429 ? `${error.code}${error.retryAfter ? ` · Retry-After ${error.retryAfter}s` : ''}` : `${error.code} · billing paused`,
            requestedAt: new Date().toISOString(),
            keyPrefix: connection.keyPrefix,
            statusKind: error.status === 429 ? '429' : '402',
            label: error.status === 429 ? '429 Quota' : '402 Billing',
          }, ...prev]);
        }
        setNotice(`${error instanceof ApiError ? `${error.status} ${error.code} · ` : ''}${errorMessage(error)}${error instanceof ApiError && error.retryAfter ? ` Retry-After: ${error.retryAfter}s.` : ''}${isUncertain ? ' Keep this screen open and retry the retained key/payload.' : ''}`);
        if (error instanceof ApiError && error.status === 401) context.onError(error);
      }
    }, context.onError);
  }

  return (
    <section className="frosted-workspace min-h-screen bg-[#1E242B] p-3 sm:p-4 flex gap-3.5 text-slate-900" aria-label="Frosted Workspace Overview">
      <aside className="frosted-sidebar w-60 flex-shrink-0 flex flex-col justify-between py-4 px-3 text-slate-200 rounded-2xl">
        <SidebarContent
          activeKeys={activeKeys}
          onCreateKey={() => setKeyModal(true)}
          onAnalytics={onAnalytics}
        />
      </aside>

      <dialog
        ref={drawerRef}
        className="frosted-mobile-drawer"
        aria-label="Workspace navigation"
        onCancel={(event) => { event.preventDefault(); setMobileMenu(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) setMobileMenu(false); }}
      >
        <div className="flex justify-end pb-2">
          <button aria-label="Close navigation" className="p-1.5 rounded-full text-slate-300 hover:bg-white/10" onClick={() => setMobileMenu(false)}>
            <X size={18} />
          </button>
        </div>
        <SidebarContent
          activeKeys={activeKeys}
          onCreateKey={() => setKeyModal(true)}
          onAnalytics={onAnalytics}
          onNavigate={() => setMobileMenu(false)}
        />
      </dialog>

      <div className="frosted-canvas flex-1 rounded-[28px] bg-gradient-to-br from-[#CBD2D9]/85 via-[#D8DEE4]/80 to-[#C4CCD4]/85 backdrop-blur-xl p-6 sm:p-8 flex flex-col justify-between overflow-y-auto">
        <div>
          {/* Zone 1: Top Utility Bar */}
          <header className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <button
                type="button"
                aria-label="Open workspace navigation"
                aria-expanded={mobileMenu}
                className="lg:hidden frosted-icon-btn flex-shrink-0"
                onClick={() => setMobileMenu(true)}
              >
                <Menu size={17} />
              </button>
              <label className="frosted-search bg-white/35 backdrop-blur-md border border-white/40 rounded-full px-4 py-2 text-xs text-slate-700 w-full sm:w-72 flex-1 sm:flex-initial flex items-center gap-2">
                <Search size={14} className="text-slate-600 flex-shrink-0" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search request_id, key prefix, or status..."
                  aria-label="Search request_id, key prefix, or status"
                />
                {query && (
                  <button type="button" aria-label="Clear search" className="text-slate-500 hover:text-slate-800" onClick={() => setQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </label>
            </div>

            <div className="flex items-center gap-2.5 flex-shrink-0">
              <button
                type="button"
                aria-label={`Quota and billing alerts (${alerts.length})`}
                className="frosted-icon-btn"
                onClick={() => setModal('alerts')}
              >
                <Bell size={16} />
                {alerts.length > 0 && <span className="frosted-alert-dot" aria-hidden="true" />}
              </button>
              <button
                type="button"
                aria-label="Tenant workspace settings"
                className="frosted-icon-btn"
                onClick={() => setModal('settings')}
              >
                <Settings size={16} />
              </button>
              <button
                type="button"
                aria-label={`Tenant profile: ${connection.workspace.name}`}
                title={`${connection.workspace.name} · ${planName(subscription.plan)} Tier`}
                className="frosted-avatar"
                onClick={() => setModal('settings')}
              >
                {initials}
              </button>
            </div>
          </header>

          {/* Zone 2: Page Title & Action Pills */}
          <div className="flex items-end justify-between gap-4 flex-wrap mt-6">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900">Overview</h1>
              <p className="text-xs text-slate-600 mt-1">{utcBillingSubtitle(usage.period_start, subscription.plan)}</p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={exportReport}
                className="bg-white/45 hover:bg-white/70 text-slate-800 rounded-full px-4 py-2.5 text-xs font-medium flex items-center gap-1.5 backdrop-blur-md border border-white/45 transition-colors cursor-pointer"
              >
                <Download size={13} /> Export Report
              </button>
              <button
                type="button"
                disabled={busy || context.writesPaused}
                onClick={() => runSimulate(false)}
                className="bg-[#14171C] hover:bg-black text-white rounded-full px-5 py-2.5 text-xs font-medium shadow-md flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} /> {busy ? 'Metering…' : pendingAttempt.current ? 'Retry Call' : 'Simulate Call'}
              </button>
            </div>
          </div>

          <AnimatePresence>
            {notice && (
              <motion.div
                role="status"
                initial={{ opacity: 0, y: reduced ? 0 : -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-4 bg-white/70 backdrop-blur-md border border-white/60 rounded-2xl px-4 py-2.5 text-xs text-slate-800 flex items-center justify-between gap-3 flex-wrap"
              >
                <span>{notice}</span>
                <div className="flex items-center gap-2">
                  {lastAttempt && !pendingAttempt.current && (
                    <button
                      type="button"
                      disabled={busy || context.writesPaused}
                      onClick={() => runSimulate(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium hover:bg-amber-100 cursor-pointer"
                    >
                      <RotateCcw size={11} /> Replay Last Key
                    </button>
                  )}
                  <button type="button" aria-label="Dismiss notice" className="text-slate-500 hover:text-slate-900 p-0.5" onClick={() => setNotice('')}>
                    <X size={14} />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Zone 3: 3-Column KPI Summary Strip */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4 my-5" aria-label="Workspace billing and quota metrics">
            {/* Card 1 */}
            <motion.article
              initial={{ opacity: 0, y: reduced ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0 : 0.18 }}
              className="bg-white rounded-2xl p-5 shadow-2xs flex flex-col justify-between min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-medium text-slate-600 m-0">Accrued Cost (µ$)</h2>
                <span
                  title="Previous UTC period cost comparison is not returned by GET /billing/summary"
                  className="bg-indigo-50 text-indigo-600 text-[11px] font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap"
                >
                  Δ not reported
                </span>
              </div>
              <div className="my-3 font-mono tabular-nums text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 break-all">
                {dollars(billing.usage_cost_micro_usd)}
              </div>
              <p className="text-[11px] text-slate-500 m-0">
                {integer(billing.usage_cost_micro_usd)} µ$ metered · {dollars(billing.base_fee_micro_usd, true)} base fee
              </p>
            </motion.article>

            {/* Card 2 */}
            <motion.article
              initial={{ opacity: 0, y: reduced ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0 : 0.18, delay: reduced ? 0 : 0.04 }}
              className="bg-white rounded-2xl p-5 shadow-2xs flex flex-col justify-between min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-medium text-slate-600 m-0">Metered Calls</h2>
                <span className="bg-indigo-50 text-indigo-600 text-[11px] font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap">
                  {percentLabel(callsRatio)} Capacity
                </span>
              </div>
              <div className="my-3 flex items-baseline gap-1.5 flex-wrap font-mono tabular-nums">
                <strong className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900">{integer(usage.api_calls_used)}</strong>
                <span className="text-xs font-medium text-slate-400">/ {integer(usage.api_calls_limit)}</span>
              </div>
              <p className="text-[11px] text-slate-500 m-0">
                {callsRemaining > 0
                  ? `${integer(callsRemaining)} calls remaining before 429`
                  : 'Monthly call limit reached (429)'}
              </p>
            </motion.article>

            {/* Card 3 */}
            <motion.article
              initial={{ opacity: 0, y: reduced ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0 : 0.18, delay: reduced ? 0 : 0.08 }}
              className="bg-white rounded-2xl p-5 shadow-2xs flex flex-col justify-between min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-medium text-slate-600 m-0">Token Allowance</h2>
                <span className="bg-amber-50 text-amber-700 text-[11px] font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap">
                  {planName(subscription.plan)} Tier
                </span>
              </div>
              <div
                className="my-3 font-mono tabular-nums text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900"
                title={`${integer(usage.tokens_used)} / ${integer(usage.tokens_limit)} tokens`}
              >
                {compactTokens(usage.tokens_used)}/{compactTokens(usage.tokens_limit)}
              </div>
              <div
                className="bg-slate-200 h-2 rounded-full overflow-hidden"
                role="progressbar"
                aria-label="Token allowance used"
                aria-valuenow={Math.min(usage.tokens_used, usage.tokens_limit)}
                aria-valuemin={0}
                aria-valuemax={usage.tokens_limit}
              >
                <motion.div
                  className="h-full rounded-full"
                  style={{ backgroundColor: tokensRatio >= 100 ? '#E11D48' : '#849B4E' }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, tokensRatio)}%` }}
                  transition={{ duration: reduced ? 0 : 0.45 }}
                />
              </div>
            </motion.article>
          </section>

          {/* Zone 4: Bottom Split — Live Metered Requests + Quick Actions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Table Column */}
            <section className="lg:col-span-8 min-w-0">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="text-sm font-semibold text-slate-900 m-0">Live Metered Requests</h2>
                <label className="frosted-filter-wrap">
                  <span className="sr-only">Filter live metered requests</span>
                  <select
                    aria-label="Filter live requests"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value as FrostedFilter)}
                  >
                    <option value="all">Filter: All</option>
                    <option value="succeeded">Succeeded</option>
                    <option value="replayed">Replayed</option>
                    <option value="blocked">429 / 402</option>
                  </select>
                  <ChevronDown size={13} />
                </label>
              </div>

              <div className="bg-white rounded-2xl p-4 shadow-2xs">
                {rows.length > 0 ? (
                  <div className="frosted-table-scroll">
                    <table className="frosted-table">
                      <thead>
                        <tr>
                          <th>Key Prefix</th>
                          <th>Request Details</th>
                          <th>Request ID</th>
                          <th>UTC Time</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.slice(0, 5).map((row) => (
                          <tr key={row.id}>
                            <td className="font-mono text-[11px] whitespace-nowrap">
                              {row.keyPrefix ? (
                                <span className="text-slate-700">{row.keyPrefix}</span>
                              ) : (
                                <span className="text-slate-400" title="GET /usage/history does not expose per-row key prefixes">
                                  Not reported
                                </span>
                              )}
                            </td>
                            <td>
                              <strong className="block text-xs font-semibold text-slate-900">{row.endpoint}</strong>
                              <small className="block text-[11px] text-slate-500 mt-0.5">{row.detail}</small>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="frosted-req-btn"
                                title={row.requestId}
                                onClick={() => setSelectedRow(row)}
                              >
                                {row.shortId}
                              </button>
                            </td>
                            <td className="text-[11px] text-slate-500 whitespace-nowrap">
                              <time dateTime={row.requestedAt} title={row.requestedAt}>
                                {relativeUtcAge(row.requestedAt)}
                              </time>
                            </td>
                            <td className="whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                                  row.tone === 'amber'
                                    ? 'bg-amber-50 text-amber-700'
                                    : row.tone === 'rose'
                                      ? 'bg-rose-50 text-rose-600'
                                      : 'bg-indigo-50 text-indigo-600'
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="py-8 px-4 text-center">
                    <p className="text-xs font-medium text-slate-700 m-0">
                      {filter === 'replayed'
                        ? 'No session replays observed yet.'
                        : filter === 'blocked'
                          ? 'No session 429 or 402 rejections observed yet.'
                          : 'No matching metered requests in the current page.'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1.5 max-w-md mx-auto leading-relaxed">
                      {filter === 'replayed'
                        ? 'Idempotent replays reuse the existing ledger row and do not add separate records to GET /usage/history.'
                        : filter === 'blocked'
                          ? '429 quota/rate limits and 402 billing pauses are structured logs only and are not stored in usage_records.'
                          : 'Simulate a call above or inspect older records in the Usage Ledger.'}
                    </p>
                    <div className="flex items-center justify-center gap-3 mt-4 flex-wrap">
                      {filter !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setFilter('all')}
                          className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
                        >
                          Show All Loaded Records
                        </button>
                      )}
                      <a
                        href={filter === 'blocked' ? '#/ledger?inspect=429' : filter === 'replayed' ? '#/ledger?inspect=replayed' : '#/playground'}
                        className="px-3 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        {filter === 'all' || filter === 'succeeded' ? 'Open API Simulator' : 'Inspect in Usage Ledger'} <ArrowRight size={11} />
                      </a>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-3 mt-2 border-t border-slate-100 text-[11px] text-slate-500 flex-wrap">
                  <span>
                    {rows.some((r) => r.sessionOnly)
                      ? 'Session attempts shown above · not stored as separate ledger rows'
                      : `Newest ${Math.min(5, rows.length)} of ${report.history.items.length} loaded rows · ${mock ? 'Mock ledger' : 'Tenant-scoped UTC'}`}
                  </span>
                  <a href="#/ledger" className="text-indigo-600 hover:text-indigo-700 font-medium inline-flex items-center gap-1">
                    Inspect full Usage Ledger <ArrowRight size={12} />
                  </a>
                </div>
              </div>
            </section>

            {/* Right Quick Actions Column */}
            <aside className="lg:col-span-4 min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 mb-3 mt-0">Quick Actions</h2>
              <div className="grid gap-2.5">
                {[
                  {
                    title: 'Simulate Metered Call',
                    subtitle: 'Test POST /v1/usage/simulate & idempotency',
                    href: '#/playground',
                  },
                  {
                    title: 'Usage & Cost Ledger',
                    subtitle: 'Inspect immutable usage_records rows',
                    href: '#/ledger',
                  },
                  {
                    title: 'Manage API Keys',
                    subtitle: 'Create or inspect X-API-Key credentials',
                    href: '#/keys',
                  },
                  {
                    title: subscription.plan === 'pro' ? 'Manage Pro Plan' : 'Upgrade to Pro Plan',
                    subtitle: proOffer
                      ? `Unlock ${compactTokens(proOffer.monthly_call_limit)} calls & ${compactTokens(proOffer.monthly_token_limit)} tokens via Stripe`
                      : 'Compare plans & open Stripe Checkout',
                    href: '#/billing',
                  },
                ].map((action) => (
                  <a
                    key={action.title}
                    href={action.href}
                    className="bg-white rounded-2xl p-4 hover:translate-x-0.5 transition-all cursor-pointer flex items-center justify-between gap-3 shadow-2xs no-underline"
                  >
                    <div className="min-w-0">
                      <strong className="block text-xs font-semibold text-slate-900">{action.title}</strong>
                      <span className="block text-[11px] text-slate-500 mt-0.5 truncate">{action.subtitle}</span>
                    </div>
                    <ChevronRight size={15} className="text-slate-400 flex-shrink-0" />
                  </a>
                ))}
              </div>
            </aside>
          </div>
        </div>
      </div>

      {modal === 'alerts' && (
        <FrostedModal title="402 & 429 Workspace Alerts" close={() => setModal(null)}>
          {alerts.length ? (
            <div className="grid gap-2.5">
              {alerts.map((alert) => (
                <p key={alert} className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2 m-0">
                  <ShieldAlert size={15} className="flex-shrink-0 mt-0.5" />
                  <span>{alert}</span>
                </p>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-600 leading-relaxed m-0">
              No active 402 billing pauses or monthly quota warnings ({percentLabel(callsRatio)} calls, {percentLabel(tokensRatio)} tokens). Per-key rate limit ({integer(usage.rate_limit_per_minute)}/min) still applies.
            </p>
          )}
          <p className="text-[11px] text-slate-500 mt-3 leading-relaxed">
            Historical 402/429 rejections and Stripe webhook deliveries are server logs only and are not exposed as ledger endpoints.
          </p>
          <div className="flex justify-end gap-2 mt-4">
            <a href="#/billing" onClick={() => setModal(null)} className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700">
              <CreditCard size={13} /> Plans &amp; Billing
            </a>
          </div>
        </FrostedModal>
      )}

      {modal === 'settings' && (
        <FrostedModal title="Tenant Workspace Profile" close={() => setModal(null)}>
          <p className="text-xs text-slate-600 m-0">Profile identity loaded from the verified <code>GET /tenants/me</code> connection.</p>
          <dl>
            <dt>Workspace</dt>
            <dd>{connection.workspace.name}</dd>
            <dt>Tenant ID</dt>
            <dd className="font-mono text-[11px]">{connection.workspace.id}</dd>
            <dt>Subscription</dt>
            <dd>{planName(subscription.plan)} · {subscription.status}</dd>
            <dt>Per-Key Rate Limit</dt>
            <dd>{integer(usage.rate_limit_per_minute)} requests / minute</dd>
          </dl>
          <div className="flex items-center justify-between gap-3 mt-5 pt-3 border-t border-slate-100 flex-wrap">
            <a href="#/" title="Returning to onboarding disconnects the current workspace" className="text-xs text-slate-600 hover:text-slate-900">
              Onboarding &amp; Setup (disconnects)
            </a>
            <div className="flex items-center gap-3">
              <a href="#/settings" onClick={() => setModal(null)} className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700">
                Tenant &amp; Security Settings <ArrowRight size={12} />
              </a>
              <a href="#/keys" onClick={() => setModal(null)} className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900">
                API Keys <ArrowRight size={12} />
              </a>
            </div>
          </div>
        </FrostedModal>
      )}

      {selectedRow && (
        <FrostedModal title={`Request ${selectedRow.shortId}`} close={() => setSelectedRow(null)}>
          <dl>
            <dt>Request ID</dt>
            <dd className="font-mono text-[11px]">{selectedRow.requestId}</dd>
            <dt>Endpoint</dt>
            <dd className="font-mono text-[11px]">{selectedRow.endpoint}</dd>
            <dt>Details</dt>
            <dd>{selectedRow.detail}</dd>
            <dt>Key Prefix</dt>
            <dd>{selectedRow.keyPrefix ?? 'Not reported by GET /usage/history'}</dd>
            <dt>Timestamp (UTC)</dt>
            <dd className="font-mono text-[11px]">{selectedRow.requestedAt}</dd>
            <dt>Status</dt>
            <dd>{selectedRow.status}{selectedRow.sessionOnly ? ' (ephemeral session attempt · not a ledger row)' : ''}</dd>
          </dl>
          <div className="flex justify-end gap-3 mt-5">
            <a href="#/ledger" onClick={() => setSelectedRow(null)} className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700">
              Open Usage Ledger <ArrowRight size={12} />
            </a>
          </div>
        </FrostedModal>
      )}

      {keyModal && (
        <LightCreateKeyModal
          workspace={connection.workspace}
          plan={subscription.plan}
          callLimit={usage.api_calls_limit}
          tokenLimit={usage.tokens_limit}
          rateLimit={usage.rate_limit_per_minute}
          createKey={connection.createKey}
          mock={mock}
          onClose={() => setKeyModal(false)}
          onCreated={() => {
            setNotice('API key issued once. Refreshing safe prefix metadata (secret never stored in reports).');
            void run(context.syncUsage, context.onError);
          }}
        />
      )}
    </section>
  );
}
