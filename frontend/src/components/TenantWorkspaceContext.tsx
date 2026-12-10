import { createContext, useContext } from 'react';
import type { DashboardConnection, DashboardReport } from '../api/overview';

export interface TenantWorkspaceState {
  connection: DashboardConnection;
  report: DashboardReport;
  syncUsage: (signal: AbortSignal) => Promise<void>;
  previewQuota?: () => void;
  writesPaused: boolean;
  onError: (error: unknown) => void;
}
// The existing DashboardWorkspace owns the session across workspace routes.
// This context shares its reports/operations, never a plaintext credential.
export const TenantWorkspaceContext = createContext<TenantWorkspaceState | null>(null);
export function useTenantWorkspace() {
  const workspace = useContext(TenantWorkspaceContext);
  if (!workspace) throw new Error('Telemetry requires a connected tenant workspace');
  return workspace;
}
