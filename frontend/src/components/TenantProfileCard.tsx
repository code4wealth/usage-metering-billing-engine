import { useState } from 'react';
import { ApiError, validateTenant } from '../api/contracts';
import type { FieldErrors, TenantDetails } from '../api/contracts';
import { PanelTitle } from './WorkspaceControls';
import { useTenantWorkspace } from './TenantWorkspaceContext';

export function TenantProfileCard() {
  const { report: { profile }, client, perform, reloadAfterWrite, busy, stale, fail } = useTenantWorkspace();
  const [draft, setDraft] = useState<Partial<TenantDetails>>({}), [errors, setErrors] = useState<FieldErrors>({}), [saved, setSaved] = useState(false);
  const { name, email } = { ...profile, ...draft };
  function edit(field: keyof TenantDetails, value: string) { setDraft({ ...draft, [field]: value }); setErrors({}); setSaved(false); }
  return <section className="dash-card"><PanelTitle title="Tenant profile" detail={`Tenant ID: ${profile.tenant_id}`} /><form className="profile-form" onSubmit={(e) => {
    e.preventDefault(); const fields = { name: name.trim(), email: email.trim() }, errors = validateTenant(fields); setErrors(errors); if (Object.keys(errors).length) return;
    const changes = { ...(fields.name !== profile.name && { name: fields.name }), ...(fields.email !== profile.email && { email: fields.email }) };
    perform(async (signal) => { await client.updateProfile(changes, signal); await reloadAfterWrite(signal); setDraft({}); setSaved(true); }, (e) => {
      if (e instanceof ApiError && e.code === 'email_taken') setErrors({ email: '409 email_taken · This billing email is already in use.' }); else fail(e);
    });
  }}><label className="work-field">Organization name<input value={name} disabled={busy} required maxLength={100} autoComplete="organization" onChange={(e) => edit('name', e.target.value)} />{errors.name && <span className="inline-error">{errors.name}</span>}</label>
    <label className="work-field">Billing email<input value={email} disabled={busy} type="email" required autoComplete="email" aria-invalid={!!errors.email} onChange={(e) => edit('email', e.target.value)} />{errors.email && <span className="inline-error" role="alert">{errors.email}</span>}</label>
    <div><button className="dash-button secondary" disabled={busy || stale || (name.trim() === profile.name && email.trim() === profile.email)}>Save profile</button>{saved && <span role="status">Profile saved.</span>}</div></form></section>;
}
