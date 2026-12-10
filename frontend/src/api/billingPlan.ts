import { billingPaused, dollars, integer } from './overview';
import type { DashboardReport, PlanSummary } from './overview';

export type ResolvedPlanCard = {
  code: 'free' | 'pro';
  title: string;
  priceText: string | null;
  callLimit: number | null;
  tokenLimit: number | null;
  inputRate: number | null;
  outputRate: number | null;
  isCurrent: boolean;
};

function findPlan(plans: PlanSummary[] | undefined, code: 'free' | 'pro'): PlanSummary | undefined {
  return plans?.find((item) => item.code === code);
}

export function resolvePlanCards(report: DashboardReport): {
  free: ResolvedPlanCard;
  pro: ResolvedPlanCard;
  activePlan: 'free' | 'pro';
  status: string;
  paused: boolean;
} {
  const activePlan = report.subscription.plan === 'pro' ? 'pro' : 'free';
  const freeRow = findPlan(report.plans, 'free');
  const proRow = findPlan(report.plans, 'pro');

  const freePriceMicro = freeRow?.base_price_micro_usd
    ?? (activePlan === 'free' && Number.isSafeInteger(report.monthlyPrice) ? report.monthlyPrice : null);
  const freeCalls = freeRow?.monthly_call_limit
    ?? (activePlan === 'free' ? report.usage.api_calls_limit : null);
  const freeTokens = freeRow?.monthly_token_limit
    ?? (activePlan === 'free' ? report.usage.tokens_limit : null);
  const freeInRate = freeRow?.input_rate_micro_per_million
    ?? (activePlan === 'free' ? report.pricing?.input_rate_micro_per_million ?? null : null);
  const freeOutRate = freeRow?.output_rate_micro_per_million
    ?? (activePlan === 'free' ? report.pricing?.output_rate_micro_per_million ?? null : null);

  const proPriceMicro = proRow?.base_price_micro_usd
    ?? report.proOffer?.base_price_micro_usd
    ?? (activePlan === 'pro' && Number.isSafeInteger(report.monthlyPrice) ? report.monthlyPrice : null);
  const proCalls = proRow?.monthly_call_limit
    ?? report.proOffer?.monthly_call_limit
    ?? (activePlan === 'pro' ? report.usage.api_calls_limit : null);
  const proTokens = proRow?.monthly_token_limit
    ?? report.proOffer?.monthly_token_limit
    ?? (activePlan === 'pro' ? report.usage.tokens_limit : null);
  const proInRate = proRow?.input_rate_micro_per_million
    ?? (activePlan === 'pro' ? report.pricing?.input_rate_micro_per_million ?? null : null);
  const proOutRate = proRow?.output_rate_micro_per_million
    ?? (activePlan === 'pro' ? report.pricing?.output_rate_micro_per_million ?? null : null);

  return {
    activePlan,
    status: report.subscription.status,
    paused: billingPaused(report.subscription.status),
    free: {
      code: 'free',
      title: 'Free',
      priceText: freePriceMicro != null ? dollars(freePriceMicro, true) : null,
      callLimit: freeCalls,
      tokenLimit: freeTokens,
      inputRate: freeInRate,
      outputRate: freeOutRate,
      isCurrent: activePlan === 'free',
    },
    pro: {
      code: 'pro',
      title: 'Pro',
      priceText: proPriceMicro != null ? dollars(proPriceMicro, true) : null,
      callLimit: proCalls,
      tokenLimit: proTokens,
      inputRate: proInRate,
      outputRate: proOutRate,
      isCurrent: activePlan === 'pro',
    },
  };
}

export function formatAllowanceLabel(value: number | null, unit: string, fallback: string): string {
  return value != null ? `${integer(value)} ${unit}` : fallback;
}

export function formatShortMonthly(microUsd: number | null, fallback = 'Configured'): string {
  if (microUsd == null) return fallback;
  const whole = Math.trunc(microUsd / 1_000_000);
  const rem = microUsd % 1_000_000;
  if (rem === 0) return `$${integer(whole)}/mth`;
  const formatted = dollars(microUsd, true);
  return `${formatted}/mth`;
}

export function computeCallMultiplier(proCalls: number | null, freeCalls: number | null): string | null {
  if (proCalls == null || freeCalls == null || freeCalls <= 0) return null;
  const ratio = proCalls / freeCalls;
  if (Number.isInteger(ratio)) return `${ratio}× Free`;
  return `${(Math.round(ratio * 10) / 10).toLocaleString('en-US')}× Free`;
}

