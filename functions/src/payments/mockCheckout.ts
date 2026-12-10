import type { Firestore } from 'firebase-admin/firestore';
import { formatMYR } from '@ro/validation';
import { hmacSha256Hex } from '../shared/crypto';
import { MOCK_SIGNING_KEY } from './gateways/mock';

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** Emulator-only hosted checkout page used for local development and E2E tests. */
export async function renderMockCheckout(store: Firestore, billId: string): Promise<string | null> {
  if (!/^mock_[A-Za-z0-9_-]{1,40}$/.test(billId)) return null;
  const snap = await store.collection('mock_bills').doc(billId).get();
  if (!snap.exists) return null;
  const amount = formatMYR(snap.get('amount') as number);
  const desc = escapeHtml(String(snap.get('description') ?? ''));
  const state = escapeHtml(String(snap.get('state')));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock payment</title>
<style>body{font-family:system-ui;max-width:420px;margin:40px auto;padding:16px}button{width:100%;padding:14px;margin:6px 0;font-size:16px;border-radius:8px;border:0}.pay{background:#15803d;color:#fff}.fail{background:#b91c1c;color:#fff}</style></head>
<body><h1>Sandbox payment</h1><p><strong>EMULATOR ONLY — no real money.</strong></p><p>${desc}</p><p>Amount: <strong>${amount}</strong></p><p>Status: ${state}</p>
<form method="post"><input type="hidden" name="bill" value="${billId}"><button class="pay" name="action" value="pay">Pay ${amount}</button><button class="fail" name="action" value="fail">Simulate failed payment</button></form></body></html>`;
}

/** Completes a mock bill and delivers a signed callback, then returns the redirect URL. */
export async function completeMockPayment(
  store: Firestore,
  billId: string,
  action: 'pay' | 'fail',
): Promise<string | null> {
  const ref = store.collection('mock_bills').doc(billId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('state') !== 'pending')
    return snap.exists ? String(snap.get('redirectUrl')) : null;
  const state = action === 'pay' ? 'paid' : 'failed';
  await ref.update({ state });
  const body = new URLSearchParams({ bill: billId, state }).toString();
  await fetch(String(snap.get('callbackUrl')), {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-mock-signature': hmacSha256Hex(MOCK_SIGNING_KEY, body),
    },
    body,
  });
  return String(snap.get('redirectUrl'));
}
