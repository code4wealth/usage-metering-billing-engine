import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Blocks, CalendarDays, ChevronRight, Clock3, CreditCard, Gauge, KeyRound, LayoutDashboard, List, Menu, ShieldAlert, Terminal, X } from 'lucide-react';
import type { ApiMode } from '../api/contracts';
import { billingPaused, percent, percentLabel, planName, quotaTone, resetClock, utcPeriod } from '../api/overview';
import type { DashboardReport, Workspace } from '../api/overview';
import { Brand, ModeSelect } from './ui';

export const workspacePages = {
  dashboard: { label: 'Overview', icon: LayoutDashboard }, playground: { label: 'API Simulator', icon: Terminal },
  ledger: { label: 'Usage Ledger', icon: List }, keys: { label: 'API Keys', icon: KeyRound }, billing: { label: 'Plans & Billing', icon: CreditCard },
} as const;
export type WorkspacePage = keyof typeof workspacePages;

export function workspaceHref(page: WorkspacePage | '') {
  return `${location.pathname}${location.search}#/${page}`;
}

export function DashboardTime({ format, end }: { format: 'utc' | 'short' | 'full'; end?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    function tick() {
      const at = Date.now();
      setNow(at);
      timer = window.setTimeout(tick, 1000 - at % 1000);
    }
    tick();
    return () => clearTimeout(timer);
  }, []);
  const time = new Date(now).toISOString();
  if (format === 'utc') return <time dateTime={time}>{time.slice(11, 19)} UTC</time>;
  const value = resetClock(end ?? utcPeriod().period_end, now);
  return <span>{format === 'short' ? `Resets in ${value.short} UTC` : `${value.full} until UTC month reset`}</span>;
}

interface ShellProps {
  page: WorkspacePage; workspace: Workspace | null; report: DashboardReport | null; mode: ApiMode;
  onModeChange: (mode: ApiMode) => void; modeLocked: boolean; busy: boolean; onUpgrade: () => void; onResolve: () => void; controls?: ReactNode; children: ReactNode;
}

function Rail({ page, workspace, report, onUpgrade, busy, onClose }: Pick<ShellProps, 'page' | 'workspace' | 'report' | 'onUpgrade' | 'busy'> & { onClose?: () => void }) {
  const initials = workspace?.name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  const usage = report?.usage;
  const used = usage ? Math.max(percent(usage.api_calls_used, usage.api_calls_limit), percent(usage.tokens_used, usage.tokens_limit)) : 0;
  const group = (title: string, pages: WorkspacePage[]) => <div className="nav-group"><p>{title}</p>{pages.map((id) => {
    const { label, icon: Icon } = workspacePages[id];
    return <a key={id} href={workspaceHref(id)} aria-current={page === id ? 'page' : undefined} onClick={onClose}>
      <Icon size={17} strokeWidth={1.7} />{label}{id === page && <span className="nav-dot" />}</a>;
  })}</div>;
  return <><div><div className="rail-top"><Brand loading="lazy" />{onClose && <button className="icon-action" onClick={onClose} aria-label="Close navigation"><X size={20} /></button>}</div>
    <div className="tenant-chip"><span className="tenant-avatar" aria-hidden="true">{initials || <Blocks size={17} />}</span><div>
      <strong title={workspace?.name}>{workspace?.name || 'Tenant workspace'}</strong>
      <span title={workspace?.id}>{workspace ? `ID: ${workspace.id.slice(0, 8)}…` : 'Key required'}</span></div></div>
    <nav aria-label="Workspace navigation">{group('Workspace', ['dashboard', 'playground'])}{group('Management', ['ledger', 'keys', 'billing'])}</nav></div>
    <div className="rail-bottom">{report && <div className="rail-plan" data-tone={quotaTone(used)}>
      <div className="rail-plan-title"><Gauge size={16} /><strong>{planName(report.subscription.plan)} plan</strong></div>
      <div className="rail-load"><span>Quota used</span><b>{percentLabel(used)}</b></div>
      <div className="mini-track" aria-hidden="true"><i style={{ width: `${Math.min(100, used)}%` }} /></div>
      <div className="rail-reset"><Clock3 size={12} /><DashboardTime format="short" end={report.usage.period_end} /></div>
      {report.subscription.plan === 'free' && <button disabled={busy} onClick={() => { onClose?.(); onUpgrade(); }}>Upgrade to Pro<ArrowUpRight size={15} /></button>}
    </div>}<a className="setup-link" href={workspaceHref('')} onClick={onClose}><ArrowLeft size={14} />Workspace setup</a></div></>;
}

function MobileNav({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = ref.current!; node.showModal(); return () => node.close(); }, []);
  return <dialog ref={ref} className="mobile-nav" aria-label="Workspace menu" onCancel={onClose}
    onClick={(e) => { if (e.target === ref.current) onClose(); }}><div className="rail-inner">{children}</div></dialog>;
}

export function DashboardShell(props: ShellProps) {
  const { page, report, mode, busy } = props;
  const [menu, setMenu] = useState(false);
  const content = useRef<HTMLElement>(null);
  const period = report?.usage ?? utcPeriod();
  const status = report?.subscription.status ?? '';
  useEffect(() => {
    document.title = `${workspacePages[page].label} · UME Metering Engine`;
    window.scrollTo(0, 0);
    return () => { document.title = 'Workspace setup · UME Metering Engine'; };
  }, [page]);
  return <div className="dashboard-shell bg-[#FAFAFA] min-h-screen text-slate-900">
    <a className="dash-skip" href="#workspace-content" onClick={(e) => { e.preventDefault(); content.current?.focus(); }}>Skip to workspace content</a>
    <aside className="dashboard-rail w-60 bg-white border-r border-slate-200 flex flex-col justify-between"><Rail {...props} /></aside>
    {menu && <MobileNav onClose={() => setMenu(false)}><Rail {...props} onClose={() => setMenu(false)} /></MobileNav>}
    <div className="dashboard-main">
      <header className="dash-topbar"><div className="breadcrumbs"><button className="nav-toggle icon-action" aria-label="Open workspace navigation" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={19} /></button>
        <span>{['keys', 'ledger', 'billing'].includes(page) ? 'Management' : 'Workspace'}</span><ChevronRight size={13} /><strong>{workspacePages[page].label}</strong></div>
        <div className="topbar-tools"><div className="period-tools"><span className="utc-clock"><Clock3 size={13} /><DashboardTime format="utc" /></span>
          <span className="period-pill" title="UTC billing period. The end date is exclusive."><CalendarDays size={13} />Period: {period.period_start} → {period.period_end} UTC<span className="sr-only"> (end exclusive)</span></span></div>
          <a className="dash-button primary" href={workspaceHref('playground')}>Simulate Request <ArrowRight size={15} /></a></div>
      </header>
      <main className="dashboard-body wrap" id="workspace-content" ref={content} tabIndex={-1}>
        {billingPaused(status) && <div className="billing-banner" data-status={status} role="alert"><ShieldAlert size={19} /><div><strong>402 <code>billing_{status}</code></strong>
          <p>Metering is paused. Reports remain available in <a href={workspaceHref('billing')}>Plans &amp; Billing</a>.</p></div><button className="dash-button secondary" onClick={props.onResolve} disabled={busy}>Resolve Payment in Stripe →</button></div>}
        <div className="dashboard-heading"><div><p className="eyebrow"><span aria-hidden="true" />{page === 'dashboard' ? 'Metering console' : 'Tenant workspace'}</p>
          <h1>{page === 'dashboard' ? 'Usage overview' : page === 'playground' ? 'Metering & Idempotency Playground' : page === 'ledger' ? 'Immutable Usage & Cost Audit Trail' : workspacePages[page].label}</h1></div>
          <div className="workspace-switches"><ModeSelect mode={mode} disabled={props.modeLocked || busy} onChange={props.onModeChange} />{props.controls}</div></div>
        {props.children}
      </main>
    </div>
  </div>;
}
