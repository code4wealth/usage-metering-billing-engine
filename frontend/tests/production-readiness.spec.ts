import { expect, test } from '@playwright/test';
import { ApiError, errorMessage } from '../src/api/contracts';
import { checkoutNoticeCopy, classifyHealthResponse, parseCheckoutNotice } from '../src/api/health';

test('backend health classifier distinguishes ready, db outage and offline responses', () => {
  expect(classifyHealthResponse(200, { status: 'ready', database: 'ok' })).toMatchObject({
    status: 'ready',
    label: 'Live API & PostgreSQL ready',
  });
  expect(classifyHealthResponse(503, { status: 'unavailable', database: 'unreachable' })).toMatchObject({
    status: 'db_unavailable',
    label: 'Database unreachable (503)',
  });
  expect(classifyHealthResponse(503, { status: 'unavailable', database: 'not_configured' })).toMatchObject({
    status: 'db_unavailable',
    label: 'Database not configured (503)',
  });
  expect(classifyHealthResponse(502, null)).toMatchObject({ status: 'offline' });
  expect(classifyHealthResponse(0, null)).toMatchObject({ status: 'offline' });
});

test('errorMessage gives clear guidance for network, timeout, billing and conflict errors', () => {
  expect(errorMessage(new DOMException('timed out', 'TimeoutError'))).toContain('timed out');
  expect(errorMessage(new TypeError('Failed to fetch'))).toContain('Cannot reach the API backend');
  expect(errorMessage(new ApiError(409, 'email_taken'))).toContain('already registered');
  expect(errorMessage(new ApiError(422, 'idempotency_key_reuse'))).toContain('different token payload');
  expect(errorMessage(new ApiError(503, 'unavailable'))).toContain('temporarily unavailable');
  expect(errorMessage(new ApiError(401, 'invalid_api_key'))).toContain('not accepted');
  expect(errorMessage(new ApiError(429, 'rate_limited', '30'))).toContain('30 seconds');
});

test('checkout return parser reads success and cancel states without granting access', () => {
  expect(parseCheckoutNotice('#/billing?checkout=success')).toBe('success');
  expect(parseCheckoutNotice('#/billing?checkout=cancel')).toBe('cancel');
  expect(parseCheckoutNotice('#/billing')).toBeNull();
  expect(parseCheckoutNotice('#/dashboard', '?checkout=success')).toBe('success');
  expect(checkoutNoticeCopy('success')).toContain('webhook');
  expect(checkoutNoticeCopy('cancel')).toContain('cancelled');
});
