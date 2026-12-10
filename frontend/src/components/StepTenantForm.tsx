import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Building2, Mail } from 'lucide-react';
import { register } from '../api/client';
import { ApiError, errorMessage, sampleTenant, validateTenant } from '../api/contracts';
import type { ApiMode, FieldErrors, Registration, TenantDetails } from '../api/contracts';
import { PrimaryButton, StepHeading, type useRequest } from './ui';

interface Props {
  details: TenantDetails;
  onChange: (details: TenantDetails) => void;
  mode: ApiMode;
  submission: ReturnType<typeof useRequest>;
  onRegistered: (result: Registration) => void;
  notify: (message: string) => void;
}

export function StepTenantForm({ details, onChange, mode, submission, onRegistered, notify }: Props) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const form = useRef<HTMLFormElement>(null);
  function showErrors(next: FieldErrors) {
    setErrors(next);
    // Wait for a pending submit to re-enable the input and mount its message.
    requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>(next.name ? '#tenant-name' : '#tenant-email')?.focus());
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const body = { name: details.name.trim(), email: details.email.trim() };
    const invalid = validateTenant(body);
    if (invalid.name || invalid.email) return showErrors(invalid);
    setErrors({});
    void submission.run(async (signal) => {
      const result = await register(mode, body, signal);
      if (!signal.aborted) onRegistered(result);
    }, (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code === 'email_taken') {
        showErrors({ email: 'This email already belongs to a workspace. Use a different work email.' });
      } else if (error instanceof ApiError && error.status === 422 && error.code === 'validation_error') {
        // FastAPI deliberately omits validator locations. Point to both constraints without echoing PII.
        showErrors({ name: 'Check that your tenant name is 1–100 characters.', email: 'Check the spelling and domain of your work email.' });
      } else notify(errorMessage(error));
    });
  }
  return <>
    <StepHeading eyebrow="Workspace setup" description="Provision a Free tier account (1,000 calls & 100,000 tokens/mo) and generate your root API key.">Create your workspace</StepHeading>
    <form ref={form} onSubmit={submit} noValidate className="tenant-form">
      {(['name', 'email'] as const).map((field) => {
        const Icon = field === 'name' ? Building2 : Mail;
        const id = `tenant-${field}`;
        return <div className="field" key={field}>
          <div className="field-title"><label htmlFor={id}>{field === 'name' ? 'Organization / Tenant Name' : 'Work Email'}</label>
            {field === 'name' && <span id="name-limit">1–100 characters</span>}</div>
          <div className="input-shell"><Icon size={17} />
            <input id={id} name={field} type={field === 'email' ? 'email' : 'text'} required
              autoComplete={field === 'name' ? 'organization' : 'email'} readOnly={submission.busy}
              placeholder={sampleTenant[field]} value={details[field]} aria-invalid={!!errors[field]}
              aria-describedby={errors[field] ? `${id}-error` : field === 'name' ? 'name-limit' : undefined}
              onChange={(e) => { onChange({ ...details, [field]: e.target.value }); setErrors({ ...errors, [field]: undefined }); }} />
          </div>
          {errors[field] && <p id={`${id}-error`} className="field-error">{errors[field]}</p>}
        </div>;
      })}
      <PrimaryButton busy={submission.busy}>{submission.busy ? 'Creating workspace…' : 'Create Account & Generate Key'}</PrimaryButton>
      <span className="sr-only" role="status">{submission.busy ? 'Creating workspace…' : ''}</span>
    </form>
    <p className="auth-switch-link">
      Already have a saved key? <a href="#/dashboard">Authorize existing workspace <ArrowRight size={13} /></a>
    </p>
  </>;
}
