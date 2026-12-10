import { memo, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { Activity, Braces, Check, CircleCheck, Copy, FileCode2, GitBranch, KeyRound, SquareTerminal } from 'lucide-react';
import { simulateUrl } from '../api/client';
import { dollars } from '../api/overview';
import { sampleTenant, sampleTokens } from '../api/contracts';
import type { ApiMode, Step, TenantDetails, UsageSnapshot } from '../api/contracts';

interface Props {
  step: Step; details: TenantDetails; mode: ApiMode; secret: RefObject<string | null>; showInSnippet: boolean; requestId: string;
  snapshot: UsageSnapshot;
}
type Language = 'curl' | 'Python';

function meteringSnippet(language: Language, key: string | null, requestId: string) {
  const body = JSON.stringify(sampleTokens);
  if (language === 'curl') return [
    `curl -X POST '${simulateUrl}' \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -H "X-API-Key: ${key ?? '$UME_API_KEY'}" \\`,
    `  -H 'Idempotency-Key: ${requestId}' \\`,
    `  -d '${body}'`,
  ].join('\n');
  return [key ? 'import requests' : 'import os\nimport requests', '', 'response = requests.post(',
    `    "${simulateUrl}",`, '    headers={',
    `        "X-API-Key": ${key ? JSON.stringify(key) : 'os.environ["UME_API_KEY"]'},`,
    `        "Idempotency-Key": "${requestId}",`, '    },', `    json=${body},`, '    timeout=15,', ')', 'print(response.json())',
  ].join('\n');
}

function CodeLines({ text }: { text: string }) {
  return <pre className="code-lines" tabIndex={0} aria-label="Preview code"><code>{text.split('\n').map((line, i) => {
    const tokens = line.split(/("(?:\\.|[^"\\])*"|'[^']*'|\b(?:import|curl|print)\b|\b\d+\b)/g);
    return <span className="code-line" key={i}><span className="line-number" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
      <span>{tokens.map((token, j) => {
        if (j % 2 === 0) return token;
        const color = tokens[j + 1]?.trimStart().startsWith(':') ? 'property' : 'literal';
        return <span key={j} className={color}>{token}</span>;
      })}{!line && ' '}</span>{'\n'}</span>;
  })}</code></pre>;
}

function QuotaPreview({ usage, costMicroUsd }: UsageSnapshot) {
  const meters = [
    { label: 'API calls', used: usage.api_calls_used, limit: usage.api_calls_limit },
    { label: 'Tokens', used: usage.tokens_used, limit: usage.tokens_limit },
  ];
  return <div className="quota-preview">
    <div className="console-label"><Activity size={13} />Quota &amp; usage meter</div>
    {meters.map(({ label, used, limit }) => <div className="meter" key={label}>
      <div><span>{label}</span><strong>{used.toLocaleString('en-US')} <em>/ {limit.toLocaleString('en-US')}</em></strong></div>
      <progress aria-label={`${label} used`} value={used} max={limit} /></div>)}
    <div className="accrual"><span>Accrued usage</span><strong>{dollars(costMicroUsd)}</strong></div>
  </div>;
}

function TerminalContents({ step, details, secret, showInSnippet, requestId, snapshot }: Props) {
  const [language, setLanguage] = useState<Language>('curl');
  const [copyStatus, setCopyStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const present = useIsPresent();
  const example = !details.name && !details.email;
  let content;
  if (step === 1) content = <>
    <div className="console-label"><Braces size={13} />Request body<span>{example ? 'EXAMPLE · JSON' : 'JSON'}</span></div>
    <CodeLines text={JSON.stringify(example ? sampleTenant : details, null, 2)} />
  </>;
  else if (step === 2) {
    const snippet = () => meteringSnippet(language, present && showInSnippet ? secret.current : null, requestId);
    async function copySnippet() {
      if (!present || !secret.current) return;
      let status = 'Copied';
      try { await navigator.clipboard.writeText(snippet()); }
      catch { status = 'Select code to copy'; }
      if (!secret.current) return;
      setCopyStatus(status);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopyStatus(''), 2_000);
    }
    content = <>
      <div className="snippet-tools"><div role="group" aria-label="Snippet language">{(['curl', 'Python'] as const).map((item) =>
        <button key={item} aria-pressed={language === item} onClick={() => setLanguage(item)}>{item}</button>)}</div>
        <button type="button" className="copy-snippet" onClick={copySnippet} aria-label="Copy snippet"><Copy size={12} /><span aria-live="polite">{copyStatus || 'Copy snippet'}</span></button></div>
      <CodeLines text={snippet()} />
    </>;
  } else content = <QuotaPreview {...snapshot} />;
  return <>
    <div className="endpoint"><span className="method">{step === 3 ? 'GET' : 'POST'}</span>
      <strong>{['/tenants', '/v1/usage/simulate', '/usage'][step - 1]}</strong><span className="protocol">HTTP/1.1</span></div>
    <div className="terminal-body">{content}</div>
  </>;
}

// A decorative wire grid, with no usage values or network dependency.
const TraceField = memo(function TraceField() {
  function point(column: number, row: number) {
    const depth = row / 19;
    const x = -120 + column * 22 + (1 - depth) * 65;
    const wave = Math.sin(column * .17 + depth * 3.3) * 32 + Math.cos(column * .28 - depth * 2.2) * 21;
    return `${x.toFixed(1)},${(65 + depth * depth * 188 + wave * (.6 + depth * .9) - column * .85).toFixed(1)}`;
  }
  const rows = Array.from({ length: 20 }, (_, i) => i);
  const columns = Array.from({ length: 39 }, (_, i) => i);
  return <svg className="trace-field" viewBox="0 0 640 250" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <defs><linearGradient id="trace-ink" x1="0" x2="1" y1="0.6" y2="0.2"><stop stopColor="#35876e" stopOpacity=".15" /><stop offset=".55" stopColor="#4aac88" stopOpacity=".52" /><stop offset="1" stopColor="#8be1ad" stopOpacity=".75" /></linearGradient></defs>
    <g fill="none" strokeWidth="0.85" stroke="url(#trace-ink)">{rows.map((row) => <polyline key={row} points={columns.map((c) => point(c, row)).join(' ')} />)}</g>
    <g fill="none" stroke="#589e83" strokeOpacity=".31" strokeWidth="0.7">{columns.map((c) => <polyline key={c} points={rows.map((row) => point(c, row)).join(' ')} />)}</g>
  </svg>;
});

export function LiveTerminalPreview(props: Props) {
  const reduced = useReducedMotion();
  const { step } = props;
  return <aside className="developer-pane" aria-label="Live developer preview">
    <TraceField />
    <div className="console-header"><span className="console-brand"><SquareTerminal size={19} />Developer console</span>
      <span className="live-badge"><i />Live sync</span></div>
    <div className="console-center">
      <div className="console-section"><span className="section-index">0{step}</span><span>{['Request inspector', 'Metering request', 'Workspace snapshot'][step - 1]}</span><i /></div>
      <div className="terminal-window">
        <div className="window-chrome"><div className="window-dots" aria-hidden="true"><i /><i /><i /></div>
          <span><FileCode2 size={13} />{['tenant.http', 'simulate.http', 'usage.http'][step - 1]}</span><SquareTerminal size={14} /></div>
        <AnimatePresence mode="wait"><motion.div key={step} initial={{ opacity: 0, x: reduced ? 0 : 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : .13 }}><TerminalContents {...props} /></motion.div></AnimatePresence>
        <div className="terminal-status"><span className="terminal-cursor" aria-hidden="true">❯ <i /></span><span>{step === 2
          ? (props.mode === 'mock' ? 'Mock key · example only' : 'FastAPI · authenticated request')
          : step === 1 ? 'application/json' : 'UTC calendar month'}</span></div>
      </div>
      <div className="provision-badge"><span className="branch-line" aria-hidden="true" />
        {step === 2 ? <KeyRound size={14} /> : <CircleCheck size={14} />}<span>{['Auto-provisioned: Free Plan (Active)', '201 Created · Root key issued', 'Free Plan (Active)'][step - 1]}</span>
      </div>
    </div>
    <div className="console-footer"><span><GitBranch size={13} />{props.mode === 'mock' ? 'Mock environment' : 'FastAPI environment'}</span>
      <span><Check size={12} />{step === 3 ? 'Ready to meter' : 'UTF-8'}</span></div>
  </aside>;
}
