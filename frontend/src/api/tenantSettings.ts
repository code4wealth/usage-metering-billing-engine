import { validateTenant } from './contracts';
import type { FieldErrors } from './contracts';

export function buildProfilePatch(
  current: { name: string; email?: string },
  draft: { name: string; email: string },
): { patch: { name?: string; email?: string } | null; errors: FieldErrors } {
  const trimmedName = draft.name.trim();
  const trimmedEmail = draft.email.trim();
  const currentEmail = (current.email ?? '').trim();
  const nameChanged = trimmedName !== current.name.trim();
  const emailChanged = trimmedEmail !== currentEmail;
  const errors: FieldErrors = {};

  if (nameChanged || trimmedName === '') {
    const check = validateTenant({ name: trimmedName, email: 'placeholder@example.com' });
    if (check.name) errors.name = check.name;
  }
  if (emailChanged && trimmedEmail !== '') {
    const check = validateTenant({ name: 'Placeholder', email: trimmedEmail });
    if (check.email) errors.email = check.email;
  } else if (emailChanged && trimmedEmail === '' && currentEmail !== '') {
    errors.email = 'Enter a full work email, such as dev@acme.example.';
  }

  if (errors.name || errors.email) return { patch: null, errors };

  const patch: { name?: string; email?: string } = {};
  if (nameChanged) patch.name = trimmedName;
  if (emailChanged && trimmedEmail !== '') patch.email = trimmedEmail;

  return { patch: Object.keys(patch).length ? patch : null, errors: {} };
}

export function stripeCustomerDisplay(plan: string): { value: string; note: string } {
  if (plan === 'pro') {
    return {
      value: 'Linked server-side (not exposed by API)',
      note: 'Stripe customer IDs are managed server-side and omitted from /subscriptions/current.',
    };
  }
  return {
    value: 'Not linked yet — Free Tier',
    note: 'Created when starting Stripe Pro Checkout; not returned by /subscriptions/current.',
  };
}

export interface SettingsCommandItem {
  id: string;
  label: string;
  detail: string;
  href?: string;
  section?: 'profile' | 'security' | 'account';
}

const commandItems: SettingsCommandItem[] = [
  { id: 'profile', label: 'Tenant Profile', detail: 'Edit workspace name or billing email (PATCH /tenants/me)', section: 'profile' },
  { id: 'keys', label: 'API Keys & security', detail: 'Inspect prefixes, create or revoke keys (DELETE /api-keys/{id})', section: 'security' },
  { id: 'rate-limit', label: 'Active Rate Limit', detail: 'Review per-key requests/minute guardrail (NFR-9)', section: 'security' },
  { id: 'session', label: 'Clear local session', detail: 'Disconnect this browser tab and return to onboarding', section: 'account' },
  { id: 'overview', label: 'Overview', detail: 'Return to usage and billing metrics (Screen 2)', href: '#/dashboard' },
  { id: 'simulator', label: 'API Simulator', detail: 'Test POST /v1/usage/simulate & idempotency (Screen 3)', href: '#/playground' },
  { id: 'ledger', label: 'Usage Ledger', detail: 'Inspect immutable usage_records (Screen 4)', href: '#/ledger' },
  { id: 'billing', label: 'Plans & Billing', detail: 'View invoices, Pro plan & Stripe Checkout (Screen 6)', href: '#/billing' },
];

export function filterSettingsCommands(query: string): SettingsCommandItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return commandItems.filter((item) =>
    item.label.toLowerCase().includes(needle) || item.detail.toLowerCase().includes(needle),
  );
}
