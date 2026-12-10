import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Activity, ArrowRight, Bell, Check, ChevronDown, ChevronRight, Copy,
  CreditCard, KeyRound, LayoutDashboard, List, LogOut, Menu, PanelLeft,
  Plus, Search, Settings, ShieldAlert, ShieldCheck, Terminal, UserCheck, X,
} from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import type { FieldErrors } from '../api/contracts';
import { billingPaused, integer, maskedPrefix, percent, percentLabel, planName } from '../api/overview';
import type { PublicKey } from '../api/overview';
import { buildProfilePatch, filterSettingsCommands, stripeCustomerDisplay } from '../api/tenantSettings';
import { LightCreateKeyModal } from './LightCreateKeyModal';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './tenant-settings.css';

function SettingsDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current!;
    node.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      node.close();
      document.body.style.overflow = overflow;
      prev?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="ts-dialog"
      aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button type="button" aria-label={`Close ${title}`} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={close}>
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

function SidebarNav({
  collapsed,
  onToggleCollapse,
  onNavigate,
}: {
  collapsed: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}) {
  const links = [
    { label: 'Overview', href: '#/dashboard', icon: LayoutDashboard },
    { label: 'API Simulator', href: '#/playground', icon: Terminal },
    { label: 'Usage Ledger', href: '#/ledger', icon: List },
    { label: 'Plans & Billing', href: '#/billing', icon: CreditCard, chevron: true },
    { label: 'API Keys', href: '#/keys', icon: KeyRound },
    { label: 'Onboarding', href: '#/', icon: UserCheck, chevron: true, title: 'Return to onboarding (disconnects workspace)' },
    { label: 'Settings', href: '#/settings', icon: Settings, chevron: true, active: true },
  ];

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 px-2 pb-4">
        <a href="#/dashboard" className="flex items-center gap-2 no-underline text-slate-900 min-w-0" onClick={onNavigate}>
          <span className="w-6 h-6 rounded-md bg-slate-900 text-white grid place-items-center text-[10px] font-mono font-bold flex-shrink-0">U</span>
          <span className="ts-brand-text text-xs font-semibold tracking-tight truncate">UME // Metering</span>
        </a>
        {onToggleCollapse && (
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className="p-1 rounded-md text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
            onClick={onToggleCollapse}
          >
            <PanelLeft size={15} />
          </button>
        )}
      </div>

      <nav aria-label="Settings workspace navigation" className="grid gap-0.5">
        {links.map(({ label, href, icon: Icon, chevron, active, title }) => (
          <a
            key={label}
            href={href}
            title={title ?? label}
            aria-current={active ? 'page' : undefined}
            className="ts-nav-link"
            onClick={onNavigate}
          >
            <Icon size={15} strokeWidth={1.75} className="flex-shrink-0" />
            <span className="ts-nav-label truncate">{label}</span>
            {chevron && <ChevronDown size={13} className="ts-chevron flex-shrink-0" />}
          </a>
        ))}
      </nav>
    </div>
  );
}

export function TenantSettingsPage({
  mock = false,
  onDisconnect,
}: {
  mock?: boolean;
  onDisconnect: () => void;
}) {
  const context = useTenantWorkspace();
  const { report, connection } = context;
  const { usage, subscription } = report;
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [nameInput, setNameInput] = useState(connection.workspace.name);
  const [emailInput, setEmailInput] = useState(connection.workspace.email ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState('');
  const [copiedTenant, setCopiedTenant] = useState(false);
  const [keyModal, setKeyModal] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<PublicKey | null>(null);
  const [modal, setModal] = useState<'alerts' | 'rate' | 'cancel' | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const profileSectionRef = useRef<HTMLElement>(null);
  const securitySectionRef = useRef<HTMLElement>(null);
  const accountSectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setNameInput(connection.workspace.name);
    setEmailInput(connection.workspace.email ?? '');
    setErrors({});
  }, [connection.workspace.id, connection.workspace.name, connection.workspace.email]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const inField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (event.key === '/' && !inField && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (mobileMenu && !drawer.open) drawer.showModal();
    else if (!mobileMenu && drawer.open) drawer.close();
  }, [mobileMenu]);

  const initials = connection.workspace.name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0] ?? '').join('').toUpperCase() || 'T';
  const callsRatio = percent(usage.api_calls_used, usage.api_calls_limit);
  const tokensRatio = percent(usage.tokens_used, usage.tokens_limit);
  const paused = billingPaused(subscription.status);
  const stripeInfo = stripeCustomerDisplay(subscription.plan);
  const commandMatches = filterSettingsCommands(searchQuery);

  const alerts = [
    ...(paused ? [`402 billing_${subscription.status}: Metered /v1/* endpoints are paused.`] : []),
    ...(callsRatio >= 100 ? [`429 quota_calls_exceeded: Call quota (${integer(usage.api_calls_limit)}) reached.`]
      : callsRatio >= 80 ? [`Call quota at ${percentLabel(callsRatio)} (${integer(usage.api_calls_used)} / ${integer(usage.api_calls_limit)}).`] : []),
    ...(tokensRatio >= 100 ? [`429 quota_tokens_exceeded: Token allowance (${integer(usage.tokens_limit)}) reached.`]
      : tokensRatio >= 80 ? [`Token allowance at ${percentLabel(tokensRatio)} (${integer(usage.tokens_used)} / ${integer(usage.tokens_limit)}).`] : []),
  ];

  async function copyTenantId() {
    try {
      await navigator.clipboard?.writeText(connection.workspace.id);
      setCopiedTenant(true);
      window.setTimeout(() => setCopiedTenant(false), 1800);
    } catch {
      setNotice(`Tenant ID: ${connection.workspace.id}`);
    }
  }

  function resetProfileForm() {
    setNameInput(connection.workspace.name);
    setEmailInput(connection.workspace.email ?? '');
    setErrors({});
    setNotice('');
  }

  function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (busy || context.writesPaused) return;
    const { patch, errors: nextErrors } = buildProfilePatch(
      { name: connection.workspace.name, email: connection.workspace.email },
      { name: nameInput, email: emailInput },
    );
    if (nextErrors.name || nextErrors.email) {
      setErrors(nextErrors);
      return;
    }
    if (!patch) {
      setNotice('No changes to save.');
      return;
    }
    setErrors({});
    setNotice('');
    void run(async (signal) => {
      try {
        const updated = await connection.updateProfile(patch, signal);
        signal.throwIfAborted();
        setNameInput(updated.name);
        setEmailInput(updated.email);
        setNotice('Tenant profile updated across the workspace.');
        await context.syncUsage(signal);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ApiError && error.status === 409 && error.code === 'email_taken') {
          setErrors({ email: '409 email_taken: This email is already registered to another tenant.' });
          return;
        }
        if (error instanceof ApiError && error.status === 422) {
          setErrors({
            name: 'Check tenant name (1–100 characters).',
            email: 'Check email format.',
          });
          return;
        }
        setNotice(`${error instanceof ApiError ? `${error.status} ${error.code} · ` : ''}${errorMessage(error)}`);
        context.onError(error);
      }
    }, context.onError);
  }

  function confirmRevoke() {
    if (!revokeTarget || busy || context.writesPaused) return;
    const target = revokeTarget;
    setNotice('');
    void run(async (signal) => {
      try {
        await connection.revokeKey(target.id, signal);
        signal.throwIfAborted();
        setRevokeTarget(null);
        setNotice(`Revoked key ${maskedPrefix(target.prefix)}. It will now fail authentication with 401.`);
        await context.syncUsage(signal);
      } catch (error) {
        signal.throwIfAborted();
        setRevokeTarget(null);
        setNotice(`${error instanceof ApiError ? `${error.status} ${error.code} · ` : ''}${errorMessage(error)}`);
        context.onError(error);
      }
    }, context.onError);
  }

  function jumpToSection(section?: 'profile' | 'security' | 'account') {
    setSearchQuery('');
    const node = section === 'profile' ? profileSectionRef.current : section === 'security' ? securitySectionRef.current : accountSectionRef.current;
    node?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }

  function logoutSession() {
    onDisconnect();
    window.location.hash = '#/';
  }

  return (
    <section className="tenant-settings-shell" aria-label="Tenant Profile and API Security Settings">
      <aside className={`ts-sidebar flex flex-col py-4 px-3 text-xs text-slate-600 ${collapsed ? 'collapsed' : ''}`}>
        <SidebarNav collapsed={collapsed} onToggleCollapse={() => setCollapsed(!collapsed)} />
      </aside>

      <dialog
        ref={drawerRef}
        className="ts-mobile-drawer"
        aria-label="Settings workspace navigation"
        onCancel={(event) => { event.preventDefault(); setMobileMenu(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) setMobileMenu(false); }}
      >
        <div className="flex justify-end pb-2">
          <button type="button" aria-label="Close navigation" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70" onClick={() => setMobileMenu(false)}>
            <X size={16} />
          </button>
        </div>
        <SidebarNav collapsed={false} onNavigate={() => setMobileMenu(false)} />
      </dialog>

      <div className="flex-1 flex flex-col min-w-0 bg-white">
        {/* Top Utility Bar */}
        <header className="ts-topbar">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open settings navigation"
              aria-expanded={mobileMenu}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              onClick={() => setMobileMenu(true)}
            >
              <Menu size={16} />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
              <a href="#/dashboard" className="text-slate-400 hover:text-slate-700 no-underline">Account</a>
              <span aria-hidden="true">/</span>
              <strong className="font-medium text-slate-700">Tenant &amp; Security</strong>
            </nav>
          </div>

          <div className="ts-search-box">
            <label className="bg-slate-100/80 rounded-lg px-3.5 py-1.5 text-xs text-slate-500 w-full flex items-center gap-2 border border-transparent focus-within:border-slate-300 focus-within:bg-white">
              <Search size={13} className="text-slate-400 flex-shrink-0" />
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search or press '/' for commands"
                aria-label="Search settings or commands"
                className="w-full bg-transparent border-0 outline-0 text-xs text-slate-700 placeholder:text-slate-400"
              />
              {searchQuery && (
                <button type="button" aria-label="Clear search" className="text-slate-400 hover:text-slate-700" onClick={() => setSearchQuery('')}>
                  <X size={12} />
                </button>
              )}
            </label>
            {commandMatches.length > 0 && (
              <div className="ts-search-results" role="region" aria-label="Quick settings matches">
                {commandMatches.map((item) => item.href ? (
                  <a key={item.id} href={item.href} onClick={() => setSearchQuery('')}>
                    <span className="font-medium">{item.label}</span>
                    <small>{item.detail}</small>
                  </a>
                ) : (
                  <button key={item.id} type="button" onClick={() => jumpToSection(item.section)}>
                    <span className="font-medium">{item.label}</span>
                    <small>{item.detail}</small>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 flex-shrink-0">
            <button
              type="button"
              aria-label={`402 and 429 alerts (${alerts.length})`}
              className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              onClick={() => setModal('alerts')}
            >
              <Bell size={16} />
              {alerts.length > 0 && <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />}
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-full bg-slate-800 text-white text-[10px] font-semibold grid place-items-center flex-shrink-0">
                {initials}
              </span>
              <div className="hidden sm:block leading-tight min-w-0">
                <strong className="block text-xs font-medium text-slate-800 truncate max-w-[140px]">{connection.workspace.name}</strong>
                <span className="block text-[11px] text-slate-400">{planName(subscription.plan)} Plan</span>
              </div>
            </div>
          </div>
        </header>

        {/* Centered Stacked Settings Cards */}
        <main className="max-w-[740px] w-full mx-auto py-8 px-4 space-y-6">
          <AnimatePresence>
            {notice && (
              <motion.div
                role="status"
                initial={{ opacity: 0, y: reduced ? 0 : -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-700 flex items-center justify-between gap-3"
              >
                <span>{notice}</span>
                <button type="button" aria-label="Dismiss settings notice" className="text-slate-400 hover:text-slate-700" onClick={() => setNotice('')}>
                  <X size={14} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Card 1: Tenant Profile */}
          <motion.section
            ref={profileSectionRef}
            initial={{ opacity: 0, y: reduced ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            className="bg-white border border-slate-200/90 rounded-xl p-6 shadow-2xs"
            aria-labelledby="ts-profile-heading"
          >
            <header>
              <h1 id="ts-profile-heading" className="text-sm font-semibold text-slate-900 m-0">Tenant Profile</h1>
              <p className="text-xs text-slate-500 mt-1 mb-0">
                This information identifies your isolated tenant boundary and appears on monthly UTC invoices.
              </p>
            </header>

            <div className="flex items-center gap-4 my-5 flex-wrap">
              <div className="relative w-12 h-12 rounded-full bg-slate-800 text-white grid place-items-center text-sm font-semibold flex-shrink-0">
                {initials}
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-blue-600 text-white border-2 border-white grid place-items-center" aria-hidden="true">
                  <KeyRound size={10} />
                </span>
              </div>
              <div className="min-w-0">
                <strong className="block text-sm font-semibold text-slate-900">{connection.workspace.name}</strong>
                <span className="block text-xs text-slate-500 mt-0.5">
                  {planName(subscription.plan)} Plan · {subscription.status} · UTC Calendar Month
                </span>
                <div className="flex items-center gap-3 mt-1.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={copyTenantId}
                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 cursor-pointer"
                  >
                    {copiedTenant ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                    {copiedTenant ? 'Copied Tenant ID' : 'Copy Tenant ID'}
                  </button>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <a href="#/billing" className="text-slate-600 hover:text-slate-950 no-underline">View Invoices</a>
                </div>
              </div>
            </div>

            <form onSubmit={saveProfile} noValidate>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ts-tenant-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Organization / Tenant Name
                  </label>
                  <input
                    id="ts-tenant-name"
                    type="text"
                    value={nameInput}
                    disabled={busy}
                    aria-invalid={!!errors.name}
                    aria-describedby={errors.name ? 'ts-tenant-name-err' : undefined}
                    onChange={(e) => { setNameInput(e.target.value); setErrors({ ...errors, name: undefined }); }}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 bg-white focus:border-slate-400 focus:outline-none"
                  />
                  {errors.name && <p id="ts-tenant-name-err" className="text-[11px] text-rose-600 mt-1 mb-0">{errors.name}</p>}
                </div>

                <div>
                  <label htmlFor="ts-tenant-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Billing Contact Email
                  </label>
                  <input
                    id="ts-tenant-email"
                    type="email"
                    value={emailInput}
                    disabled={busy}
                    placeholder={connection.workspace.email === undefined ? 'Not returned by /tenants/me' : 'dev@acme.example'}
                    aria-invalid={!!errors.email}
                    aria-describedby={errors.email ? 'ts-tenant-email-err' : undefined}
                    onChange={(e) => { setEmailInput(e.target.value); setErrors({ ...errors, email: undefined }); }}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 bg-white focus:border-slate-400 focus:outline-none"
                  />
                  {errors.email && <p id="ts-tenant-email-err" className="text-[11px] text-rose-600 mt-1 mb-0">{errors.email}</p>}
                </div>

                <div>
                  <label htmlFor="ts-tenant-id" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Tenant ID (Isolation Key)
                  </label>
                  <input
                    id="ts-tenant-id"
                    type="text"
                    readOnly
                    value={connection.workspace.id}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono tabular-nums text-slate-700"
                  />
                  <p className="text-[11px] text-slate-400 mt-1 mb-0">Derived strictly from verified X-API-Key (Invariant I3).</p>
                </div>

                <div>
                  <label htmlFor="ts-stripe-id" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Stripe Customer ID
                  </label>
                  <input
                    id="ts-stripe-id"
                    type="text"
                    readOnly
                    value={stripeInfo.value}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono tabular-nums text-slate-600"
                  />
                  <p className="text-[11px] text-slate-400 mt-1 mb-0">{stripeInfo.note}</p>
                </div>

                <div>
                  <label htmlFor="ts-quota-limits" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Current Quota Limits
                  </label>
                  <input
                    id="ts-quota-limits"
                    type="text"
                    readOnly
                    value={`${integer(usage.api_calls_limit)} calls / ${integer(usage.tokens_limit)} tokens per UTC mo`}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
                  />
                </div>

                <div>
                  <label htmlFor="ts-billing-window" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Billing Period Window
                  </label>
                  <input
                    id="ts-billing-window"
                    type="text"
                    readOnly
                    value={`${usage.period_start} → ${usage.period_end} (UTC)`}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono tabular-nums text-slate-700"
                  />
                </div>
              </div>

              <div className="flex justify-end items-center gap-3 pt-5 mt-5 border-t border-slate-100">
                <button
                  type="button"
                  onClick={resetProfileForm}
                  className="text-xs text-slate-500 hover:text-slate-800 px-3 py-2 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || context.writesPaused}
                  className="bg-[#64748B] hover:bg-slate-800 text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors cursor-pointer"
                >
                  {busy ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </motion.section>

          {/* Card 2: API Keys & security */}
          <motion.section
            ref={securitySectionRef}
            initial={{ opacity: 0, y: reduced ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0 : 0.18, delay: reduced ? 0 : 0.04 }}
            className="bg-white border border-slate-200/90 rounded-xl p-6 shadow-2xs"
            aria-labelledby="ts-security-heading"
          >
            <header>
              <h2 id="ts-security-heading" className="text-sm font-semibold text-slate-900 m-0">API Keys &amp; security</h2>
              <p className="text-xs text-slate-500 mt-1 mb-0">
                Manage X-API-Key credentials. Only SHA-256 hashes are stored; plaintext keys are shown once at creation.
              </p>
            </header>

            <div className="divide-y divide-slate-100 mt-4">
              {/* Row 1(s): Real Keys from GET /api-keys */}
              {report.keys.length > 0 ? report.keys.map((key, index) => {
                const isSessionKey = key.prefix === connection.keyPrefix;
                const label = key.label || (index === 0 ? 'Production Root Key' : 'Service Key');
                return (
                  <div key={key.id} className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="w-9 h-9 rounded-lg bg-slate-100/90 border border-slate-200/70 text-slate-500 grid place-items-center flex-shrink-0">
                        <KeyRound size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <strong className="text-xs font-semibold text-slate-900">{label}</strong>
                          <code className="text-[11px] font-mono text-slate-500">{maskedPrefix(key.prefix)}</code>
                          <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${key.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                            {key.status === 'active' ? 'Active' : 'Revoked'}
                          </span>
                          {isSessionKey && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                              Session key
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5 mb-0">
                          Created and last-used timestamps are not returned by GET /api-keys
                        </p>
                      </div>
                    </div>
                    {key.status === 'active' ? (
                      <button
                        type="button"
                        disabled={busy || context.writesPaused}
                        onClick={() => setRevokeTarget(key)}
                        className="border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        Revoke
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400 px-2">Revoked</span>
                    )}
                  </div>
                );
              }) : (
                <div className="py-3.5 text-xs text-slate-500">No API keys returned by GET /api-keys.</div>
              )}

              {/* Row 2: Credential Hashing & Verification */}
              <div className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-slate-100/90 border border-slate-200/70 text-slate-500 grid place-items-center flex-shrink-0">
                    <ShieldCheck size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-xs font-semibold text-slate-900">SHA-256 &amp; Constant-Time Digest</strong>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Active</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 mb-0">
                      256-bit random secret · Verified via <code>hmac.compare_digest</code>
                    </p>
                  </div>
                </div>
                <a
                  href="#/playground"
                  className="border border-slate-200 hover:bg-slate-50 rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-700 inline-flex items-center gap-1 no-underline"
                >
                  Test in Simulator <ChevronRight size={13} />
                </a>
              </div>

              {/* Row 3: Generate Additional Secret Key */}
              <div className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-slate-100/90 border border-slate-200/70 text-slate-500 grid place-items-center flex-shrink-0">
                    <Plus size={15} />
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-xs font-semibold text-slate-900">Additional Service Keys</strong>
                    <p className="text-[11px] text-slate-500 mt-0.5 mb-0">
                      Create scoped keys for CI runners or staging environments
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setKeyModal(true)}
                  className="border border-slate-200 hover:bg-slate-900 hover:text-white rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                >
                  Add key
                </button>
              </div>

              {/* Row 4: Per-Key Rate Limit Guardrail */}
              <div className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-slate-100/90 border border-slate-200/70 text-slate-500 grid place-items-center flex-shrink-0">
                    <Activity size={15} />
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-xs font-semibold text-slate-900">Active Rate Limit</strong>
                    <p className="text-[11px] text-slate-500 mt-0.5 mb-0">
                      {integer(usage.rate_limit_per_minute)} requests / minute per API key (webhooks &amp; /health exempt)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModal('rate')}
                  className="border border-slate-200 hover:bg-slate-50 rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Review
                </button>
              </div>
            </div>
          </motion.section>

          {/* Card 3: Account & Subscription (Danger Zone) */}
          <motion.section
            ref={accountSectionRef}
            initial={{ opacity: 0, y: reduced ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0 : 0.18, delay: reduced ? 0 : 0.08 }}
            className="bg-white border border-slate-200/90 rounded-xl p-6 shadow-2xs"
            aria-labelledby="ts-account-heading"
          >
            <header>
              <h2 id="ts-account-heading" className="text-sm font-semibold text-slate-900 m-0">Account &amp; Subscription</h2>
              <p className="text-xs text-slate-500 mt-1 mb-0">
                Clear local browser session credentials or inspect subscription downgrade rules.
              </p>
            </header>

            <div className="divide-y divide-slate-100 mt-4">
              <div className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-slate-100/90 border border-slate-200/70 text-slate-500 grid place-items-center flex-shrink-0">
                    <LogOut size={15} />
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-xs font-semibold text-slate-900">Clear local session</strong>
                    <p className="text-[11px] text-slate-500 mt-0.5 mb-0">
                      Clear the in-memory API key from this browser tab only.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={logoutSession}
                  className="border border-slate-200 hover:bg-slate-50 rounded-lg px-4 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Log out
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-100 text-rose-500 grid place-items-center flex-shrink-0">
                    <ShieldAlert size={15} />
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-xs font-semibold text-rose-600">Cancel Pro subscription</strong>
                    <p className="text-[11px] text-slate-500 mt-0.5 mb-0">
                      Falls back immediately to Free tier limits (1,000 calls / 100,000 tokens) when Stripe delivers <code>customer.subscription.deleted</code> (Decision D-6).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModal('cancel')}
                  className="border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg px-4 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Cancel plan
                </button>
              </div>
            </div>
          </motion.section>
        </main>
      </div>

      {revokeTarget && (
        <SettingsDialog title="Revoke API key" close={() => setRevokeTarget(null)}>
          <p className="text-xs text-slate-600 leading-relaxed mt-0">
            Revoking <code className="font-mono">{maskedPrefix(revokeTarget.prefix)}</code> calls <code>DELETE /api-keys/{revokeTarget.id.slice(0, 8)}…</code>. Any client still using this credential will immediately receive <code>401 invalid_api_key</code>.
          </p>
          {revokeTarget.prefix === connection.keyPrefix && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3 leading-relaxed">
              This is your active session key. Confirming will revoke it and disconnect this workspace on the next report refresh.
            </p>
          )}
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" onClick={() => setRevokeTarget(null)} className="px-3.5 py-2 text-xs text-slate-600 hover:text-slate-900">
              Keep key
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={confirmRevoke}
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
            >
              {busy ? 'Revoking…' : 'Confirm revoke'}
            </button>
          </div>
        </SettingsDialog>
      )}

      {modal === 'alerts' && (
        <SettingsDialog title="402 & 429 Workspace Alerts" close={() => setModal(null)}>
          {alerts.length ? (
            <div className="grid gap-2">
              {alerts.map((alert) => (
                <p key={alert} className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3 m-0">{alert}</p>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-600 m-0">No active 402 billing pauses or monthly quota warnings.</p>
          )}
          <div className="flex justify-end mt-4">
            <a href="#/billing" onClick={() => setModal(null)} className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950">
              Open Plans &amp; Billing <ArrowRight size={12} />
            </a>
          </div>
        </SettingsDialog>
      )}

      {modal === 'rate' && (
        <SettingsDialog title="Per-Key Rate Limit (NFR-9)" close={() => setModal(null)}>
          <p className="text-xs text-slate-600 leading-relaxed m-0">
            Authenticated endpoints enforce a rolling in-memory limit of <strong>{integer(usage.rate_limit_per_minute)} requests / minute</strong> per API key (per application process). Exceeding it returns <code>429 rate_limited</code> with a <code>Retry-After</code> header. <code>/webhooks/stripe</code>, <code>/health</code>, and <code>/health/ready</code> are exempt (Decision D-9).
          </p>
        </SettingsDialog>
      )}

      {modal === 'cancel' && (
        <SettingsDialog title="Subscription Cancellation (Decision D-6)" close={() => setModal(null)}>
          <p className="text-xs text-slate-600 leading-relaxed m-0">
            {subscription.plan === 'pro'
              ? 'Pro cancellations are processed via Stripe and reconciled through the signed POST /webhooks/stripe handler (customer.subscription.deleted). There is no direct browser-side DELETE /subscriptions endpoint; once Stripe sends the deletion webhook, the backend immediately activates a Free tier row.'
              : 'This workspace is currently on the Free plan. When an active Pro subscription is canceled in Stripe, customer.subscription.deleted immediately reverts the tenant to Free tier limits (1,000 calls / 100,000 tokens).'}
          </p>
          <div className="flex justify-end mt-4">
            <a href="#/billing" onClick={() => setModal(null)} className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950">
              Open Plans &amp; Billing <ArrowRight size={12} />
            </a>
          </div>
        </SettingsDialog>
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
            setNotice('New API key issued once. Refreshing safe prefix list.');
            void run(context.syncUsage, context.onError);
          }}
        />
      )}
    </section>
  );
}
