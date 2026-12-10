import { createContext, useContext } from 'react';
import type { ApiMode } from '../api/contracts';
import type { DashboardConnection, DashboardReport, PreviewState } from '../api/overview';
import type { Composition, Run } from '../api/workspace';

export type Batch = { requests: Composition[]; credential: string };
type WorkspaceState = {
  mode: ApiMode; client: DashboardConnection; report: DashboardReport; busy: boolean; stale: boolean;
  runs: Run[]; lastCommitted: Composition | null; pending: Batch | null;
  send(batch: Batch, override?: string): void;
  perform(task: (signal: AbortSignal) => Promise<void>, onError?: (err: unknown) => void): void;
  reloadAfterWrite(signal: AbortSignal): Promise<void>;
  fail(err: unknown): void; disconnect(): void; openProvider(action: 'checkout' | 'portal'): void;
  selectFixture?: (value: PreviewState) => void;
};
export const TenantWorkspaceContext = createContext<WorkspaceState | null>(null);
export function useTenantWorkspace() {
  const context = useContext(TenantWorkspaceContext);
  if (!context) throw new Error('A connected tenant workspace is required');
  return context;
}
