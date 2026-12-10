import { integer, percent } from './overview';
import type { Usage } from './contracts';

export const MAX_SINGLE_TOKENS = 1_000_000;

export function clampTokenInput(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_SINGLE_TOKENS, Math.trunc(value)));
}

export function estimateUsageCost(params: {
  inputTokens: number;
  outputTokens: number;
  inputRate: number;
  outputRate: number;
}) {
  const inputTokens = clampTokenInput(params.inputTokens);
  const outputTokens = clampTokenInput(params.outputTokens);
  // Matches app/services/pricing.py: half-up rounding applied once per ledger record.
  const combinedMicroUsd = Math.floor(
    (inputTokens * params.inputRate + outputTokens * params.outputRate + 500_000) / 1_000_000,
  );
  const inputShareMicroUsd = Math.floor((inputTokens * params.inputRate + 500_000) / 1_000_000);
  const outputShareMicroUsd = Math.floor((outputTokens * params.outputRate + 500_000) / 1_000_000);
  return {
    combinedMicroUsd,
    inputShareMicroUsd,
    outputShareMicroUsd,
    exactSplit: inputShareMicroUsd + outputShareMicroUsd === combinedMicroUsd,
  };
}

export function compactRatePerMillion(rateMicroUsd: number): string {
  if (rateMicroUsd >= 1_000_000) {
    const millions = Math.round((rateMicroUsd / 1_000_000) * 100) / 100;
    return `${millions}M µ$`;
  }
  return `${integer(rateMicroUsd)} µ$`;
}

export function compactQuotaLimit(limit: number): string {
  if (limit >= 1_000_000) return `${Math.floor(limit / 100_000) / 10}M`;
  if (limit >= 1_000) return `${Math.floor(limit / 100) / 10}K`;
  return integer(limit);
}

export function validateIdempotencyKey(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    return 'Idempotency-Key must be between 8 and 128 characters.';
  }
  return null;
}

export function projectQuotaImpact(params: {
  usage: Usage;
  inputTokens: number;
  outputTokens: number;
  burst: boolean;
}) {
  const { usage, inputTokens, outputTokens, burst } = params;
  const callDelta = burst ? 5 : 1;
  const singleTokens = clampTokenInput(inputTokens) + clampTokenInput(outputTokens);
  const tokenDelta = singleTokens * callDelta;
  const remainingTokensBefore = Math.max(0, usage.tokens_limit - usage.tokens_used);
  const remainingPct = percent(remainingTokensBefore, usage.tokens_limit);
  const currentTokenPct = Math.min(100, percent(usage.tokens_used, usage.tokens_limit));
  const projectedCalls = usage.api_calls_used + callDelta;
  const projectedCallsPct = percent(projectedCalls, usage.api_calls_limit);
  const projectedTokens = usage.tokens_used + tokenDelta;
  const projectedTokenPct = Math.min(100, percent(projectedTokens, usage.tokens_limit));
  const wouldExceedCalls = usage.api_calls_used >= usage.api_calls_limit || projectedCalls > usage.api_calls_limit;
  const wouldExceedTokens = usage.tokens_used + singleTokens > usage.tokens_limit || projectedTokens > usage.tokens_limit;

  return {
    callDelta,
    singleTokens,
    tokenDelta,
    remainingTokensBefore,
    remainingPct,
    currentTokenPct,
    projectedCalls,
    projectedCallsPct,
    projectedTokens,
    projectedTokenPct,
    wouldExceedCalls,
    wouldExceedTokens,
    wouldExceed: wouldExceedCalls || wouldExceedTokens,
  };
}
