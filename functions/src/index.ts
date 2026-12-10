import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall, onRequest, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { FUNCTIONS_REGION, RESTAURANT_TIMEZONE } from '@ro/shared-types';
import {
  ALLOWED_ORIGINS,
  BILLPLZ_API_KEY,
  BILLPLZ_COLLECTION_ID,
  BILLPLZ_X_SIGNATURE_KEY,
  ENFORCE_APP_CHECK,
  PAYMENT_GATEWAY,
  PAYMENT_SANDBOX,
  PAYMENT_SECRETS,
  PUBLIC_CUSTOMER_URL,
  RESTAURANT_ID,
  TOYYIBPAY_CATEGORY_CODE,
  TOYYIBPAY_SECRET_KEY,
  WEBHOOK_URL,
  isEmulator,
} from './config';
import { auth, bucket, db } from './shared/firebase';
import { fail, toHttpsError } from './shared/errors';
import { requestId } from './shared/crypto';
import { clientIp } from './security/clientIp';
import { RATE_LIMITS, enforceRateLimits } from './security/rateLimit';
import { createGateway, mockGatewayAllowed } from './payments/gateways';
import type { PaymentGateway } from './payments/gateways/types';
import { createCheckout as createCheckoutCore } from './orders/checkout';
import { getOrderByToken } from './orders/lookup';
import { dispatchAdminAction } from './admin/dispatcher';
import { handlePaymentNotification, normalizeBody } from './payments/webhook';
import { completeMockPayment, renderMockCheckout } from './payments/mockCheckout';
import { expireStaleOrders } from './payments/expiry';
import { syncSessionStatuses } from './sessions/sessions';
import { normalizeMalaysianPhone } from '@ro/validation';

setGlobalOptions({ region: FUNCTIONS_REGION, maxInstances: 10 });

function mockPageUrl() {
  const base = WEBHOOK_URL.value().replace(/\/paymentWebhook$/, '');
  return `${base}/mockGateway`;
}

function gateway(): PaymentGateway {
  return createGateway(db(), {
    id: PAYMENT_GATEWAY.value() as 'billplz' | 'toyyibpay' | 'mock',
    sandbox: PAYMENT_SANDBOX.value(),
    billplz: {
      apiKey: BILLPLZ_API_KEY.value(),
      xSignatureKey: BILLPLZ_X_SIGNATURE_KEY.value(),
      collectionId: BILLPLZ_COLLECTION_ID.value(),
    },
    toyyibpay: {
      secretKey: TOYYIBPAY_SECRET_KEY.value(),
      categoryCode: TOYYIBPAY_CATEGORY_CODE.value(),
    },
    mockPageUrl: mockPageUrl(),
  });
}

/** App Check is verified by the SDK when present; this enforces its presence. */
function assertAppCheck(req: CallableRequest<unknown>) {
  if (ENFORCE_APP_CHECK.value() && !isEmulator() && !req.app) {
    throw fail('failed-precondition', 'App verification failed. Please refresh the page.');
  }
}

const callableOptions = {
  cors: ALLOWED_ORIGINS,
  secrets: PAYMENT_SECRETS,
  timeoutSeconds: 60,
  memory: '256MiB' as const,
};

/** Public: validate cart, reserve stock, create pending order and hosted payment. */
export const createCheckout = onCall({ ...callableOptions, maxInstances: 20 }, async (req) => {
  const rid = requestId();
  try {
    assertAppCheck(req);
    const ip = clientIp(req.rawRequest.headers, req.rawRequest.ip);
    const rawPhone = (req.data as { customer?: { phone?: unknown } } | null)?.customer?.phone;
    const phone = typeof rawPhone === 'string' ? normalizeMalaysianPhone(rawPhone) : null;
    await enforceRateLimits(db(), [
      { rule: RATE_LIMITS.checkoutIp, key: ip },
      ...(phone ? [{ rule: RATE_LIMITS.checkoutPhone, key: phone }] : []),
    ]);
    return await createCheckoutCore(
      {
        store: db(),
        restaurantId: RESTAURANT_ID.value(),
        gateway: gateway(),
        callbackUrl: WEBHOOK_URL.value(),
        customerBaseUrl: PUBLIC_CUSTOMER_URL.value().replace(/\/$/, ''),
      },
      req.data,
    );
  } catch (err) {
    throw toHttpsError(err, rid);
  }
});

/** Public: token-gated read-only order status. */
export const getOrder = onCall({ cors: ALLOWED_ORIGINS, memory: '256MiB' }, async (req) => {
  const rid = requestId();
  try {
    assertAppCheck(req);
    const ip = clientIp(req.rawRequest.headers, req.rawRequest.ip);
    await enforceRateLimits(db(), [{ rule: RATE_LIMITS.orderLookupIp, key: ip }]);
    return await getOrderByToken(db(), RESTAURANT_ID.value(), req.data);
  } catch (err) {
    throw toHttpsError(err, rid);
  }
});

/** Administrators: every privileged mutation goes through this dispatcher. */
export const adminApi = onCall(
  { ...callableOptions, memory: '1GiB', timeoutSeconds: 120 },
  async (req) => {
    const rid = requestId();
    try {
      assertAppCheck(req);
      return await dispatchAdminAction(
        { store: db(), bucket, auth, gateway, restaurantId: RESTAURANT_ID.value() },
        req.auth,
        req.data,
      );
    } catch (err) {
      throw toHttpsError(err, rid);
    }
  },
);

/** Gateway server-to-server notifications (Billplz callback / toyyibPay callback). */
export const paymentWebhook = onRequest(
  { secrets: PAYMENT_SECRETS, cors: false, maxInstances: 10, memory: '256MiB' },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.status(405).send('Method not allowed');
      return;
    }
    const length = Number(req.headers['content-length'] ?? 0);
    if (length > 16 * 1024) {
      res.status(413).send('Too large');
      return;
    }
    try {
      const ip = clientIp(req.headers, req.ip);
      await enforceRateLimits(db(), [{ rule: RATE_LIMITS.webhookIp, key: ip }]);
      const body = normalizeBody(req.body);
      if (!body) {
        res.status(400).send('Bad request');
        return;
      }
      const result = await handlePaymentNotification(db(), RESTAURANT_ID.value(), gateway(), {
        headers: req.headers,
        body,
        rawBody: req.rawBody ?? Buffer.alloc(0),
      });
      res.status(result.httpStatus).send(result.body);
    } catch (err) {
      logger.error('Webhook processing failed', { err: String(err) });
      // 5xx makes the gateway retry the notification later.
      res.status(500).send('Error');
    }
  },
);

/** EMULATOR ONLY: hosted checkout simulator. Returns 404 in any deployed environment. */
export const mockGateway = onRequest({ cors: false, memory: '256MiB' }, async (req, res) => {
  if (!mockGatewayAllowed()) {
    res.status(404).send('Not found');
    return;
  }
  if (req.method === 'GET') {
    const html = await renderMockCheckout(db(), String(req.query['bill'] ?? ''));
    if (!html) {
      res.status(404).send('Unknown bill');
      return;
    }
    res.set('Content-Type', 'text/html; charset=utf-8').send(html);
    return;
  }
  const body = normalizeBody(req.body) ?? {};
  const action = body['action'] === 'pay' ? 'pay' : 'fail';
  const redirect = await completeMockPayment(db(), String(body['bill'] ?? ''), action);
  if (!redirect) {
    res.status(404).send('Unknown bill');
    return;
  }
  res.redirect(303, redirect);
});

/** Every 5 minutes: sync session statuses with the schedule and expire unpaid orders. */
export const maintenance = onSchedule(
  {
    schedule: 'every 5 minutes',
    timeZone: RESTAURANT_TIMEZONE,
    secrets: PAYMENT_SECRETS,
    memory: '256MiB',
    retryCount: 0,
  },
  async () => {
    const rid = RESTAURANT_ID.value();
    const changed = await syncSessionStatuses(db(), rid);
    const expired = await expireStaleOrders(db(), rid, gateway());
    logger.info('Maintenance run', { sessionsChanged: changed, expired });
  },
);
