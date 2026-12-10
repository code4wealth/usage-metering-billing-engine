import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Activity, Check, Circle, CornerDownLeft, Database, Fingerprint, Gauge, KeyRound, LockKeyhole, Terminal, X } from 'lucide-react';
import { simulateUrl } from '../api/client';
import { integer } from '../api/overview';
import { replayed, wrote } from '../api/workspace';
import type { Run } from '../api/workspace';
import { CopyButton, PanelTitle } from './WorkspaceControls';

const stages = [ ['Authentication', KeyRound], ['Billing gate', LockKeyhole], ['Idempotency lock', Fingerprint], ['Atomic quota update', Gauge], ['Ledger & pricing', Database] ] as const;
function stopAt(run: Run) {
  if (run.status === 401 || ('error' in run.body && run.body.error.code === 'rate_limited')) return 0;
  if (run.status === 402) return 1;
  if (replayed(run) || run.status === 422) return 2;
  if (run.status === 429) return 3;
  return run.status === 200 ? 4 : -1;
}
export function Pipeline({ run }: { run?: Run }) {
  const reduced = useReducedMotion(), stop = run ? stopAt(run) : -1;
  return <section className="pipeline dash-card"><header><span className="panel-marker"><Activity size={14} />Request path</span>
    <span className="route-badge"><b>POST</b> /v1/usage/simulate</span></header><ol key={run?.id}>{stages.map(([label, Icon], index) => {
      const reached = index <= stop && !!run, halt = reached && index === stop && (run.status !== 200 || replayed(run));
      const State = !reached ? Circle : halt ? replayed(run) ? CornerDownLeft : X : Check;
      return <motion.li key={label} data-state={!reached ? 'idle' : halt ? replayed(run) ? 'replay' : 'halt' : 'pass'} initial={false}
        animate={{ opacity: reached || !run ? 1 : .55 }} transition={{ delay: reduced ? 0 : .07 * Math.min(index, Math.max(0, stop)) }}>
        <span className="stage-icon"><Icon size={18} /></span><div><small>0{index + 1}</small><strong>{label}</strong></div>
        {reached && <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: reduced ? 0 : index * .07 }}><State size={14} aria-label={halt ? 'Stopped here' : 'Passed'} /></motion.span>}</motion.li>;
    })}</ol></section>;
}
const tabs = ['JSON', 'Headers', 'cURL', 'Python', 'Write diff'] as const;
function content(run: Run, tab: typeof tabs[number]) {
  if (tab === 'JSON') return JSON.stringify(run.body, null, 2);
  if (tab === 'Headers') return [`HTTP ${run.status}`, ...Object.entries(run.headers).map(([k, v]) => `${k}: ${v}`)].join('\n');
  const payload = JSON.stringify(run.tokens), quoted = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  if (tab === 'cURL') return `curl -X POST ${quoted(simulateUrl)} \\\n  -H "X-API-Key: $UME_API_KEY" \\\n  -H ${quoted(`Idempotency-Key: ${run.key}`)} \\\n  -H 'Content-Type: application/json' \\\n  -d ${quoted(payload)}`;
  if (tab === 'Python') return `import os, requests\n\nresponse = requests.post(\n    ${JSON.stringify(simulateUrl)},\n    headers={\n        "X-API-Key": os.environ["UME_API_KEY"],\n        "Idempotency-Key": ${JSON.stringify(run.key)},\n    },\n    json=${payload},\n    timeout=15,\n)\nprint(response.status_code, response.json())`;
  if (run.status >= 500) return 'Write outcome unknown. Retry the same key and payload.';
  const accepted = wrote(run) && 'usage' in run.body ? run.body : null;
  return `usage_records       +${accepted ? 1 : 0} rows\napi_calls_used      +${accepted ? 1 : 0}\ntokens_used         +${accepted?.total_tokens ?? 0}\nledger cost (µ$)    +${accepted?.cost_micro_usd ?? 0}\n\n${accepted ? `Committed request: ${accepted.request_id}` : replayed(run) ? 'Original response returned. No new writes.' : 'Request rejected. No metering writes.'}`;
}
export function RequestInspector({ run, runs, select }: { run?: Run; runs: Run[]; select: (id: string) => void }) {
  const [tab, setTab] = useState<typeof tabs[number]>('JSON');
  const text = run ? content(run, tab) : '';
  return <aside className="inspector-stack"><section className="dash-card inspector"><PanelTitle title="Response inspector"><Terminal size={17} /></PanelTitle>
    {run ? <><div className="response-line"><span className="status-chip" data-bad={run.status >= 400}>HTTP {run.status}</span><span>{run.latency.toFixed(1)} ms</span>
      <strong>{run.status >= 500 ? 'Outcome unknown' : wrote(run) ? '1 ledger write' : '0 ledger writes'}</strong></div>
      {(replayed(run) || run.headers['retry-after']) && <code className="header-result">{replayed(run) ? 'Idempotency-Replayed: true' : `Retry-After: ${run.headers['retry-after']}`}</code>}
      <div className="tab-strip" aria-label="Response views">{tabs.map((name) => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
      <motion.pre key={`${run.id}:${tab}`} initial={{ opacity: .6 }} animate={{ opacity: 1 }} className="inspect-code" role="status">{text}</motion.pre>
      <div className="inspector-foot"><span>{run.credential}</span><CopyButton label={`Copy ${tab}`} value={text} /></div></> : <div className="idle-terminal"><div><span className="terminal-prompt">›</span> Awaiting request<span className="caret" /></div><p>Send a request to inspect its response and writes.</p></div>}
    </section><section className="dash-card"><PanelTitle title="Session runs" detail="Last five responses"><span className="count-label">{runs.length} / 5</span></PanelTitle>
      {runs.length ? <ol className="run-list">{runs.map((item) => <li key={item.id}><button aria-pressed={run?.id === item.id} onClick={() => select(item.id)}>
        <span className="status-chip" data-bad={item.status >= 400}>{item.status}</span><span><b>{replayed(item) ? 'Replay' : 'error' in item.body ? item.body.error.code : 'Committed'}</b><small>{item.at.slice(11, 19)} UTC · {integer(item.tokens.input_tokens + item.tokens.output_tokens)} tokens</small></span><span>{item.latency.toFixed(1)} ms</span>
      </button></li>)}</ol> : <p className="empty-line">No requests in this session.</p>}</section></aside>;
}
