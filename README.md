# Restaurant Online Ordering & Management

Single-restaurant ordering PWA for students (one shared link posted in WeChat groups) plus an owner dashboard. Guests order without accounts, pay through a hosted Malaysian payment gateway (Billplz or toyyibPay), and follow their order on a private confirmation link. The owner keys orders into the existing POS manually and marks building deliveries as done after the rider's WeChat photo.

Out of scope by design: delivery-person accounts/apps, photo uploads, GPS, WeChat API, POS integration/printing, student registration, per-group links or attribution.

## Stack

React 19 · Vite 8 · TypeScript (strict) · Tailwind CSS 4 · shadcn-style components · Lucide · React Router 7 · React Hook Form + Zod · Firebase (Cloud Functions v2 Node 22, Firestore, Auth, Storage, App Check, Hosting) · pnpm workspaces · ESLint · Prettier · Vitest · Playwright. Region `asia-southeast1`, timezone Asia/Kuala_Lumpur, currency MYR in integer sen.

## Quick start (local, emulators only)

```bash
pnpm install
```

```bash
pnpm emulators
```

```bash
pnpm seed
```

```bash
pnpm dev:customer
```

```bash
pnpm dev:admin
```

Customer http://localhost:5173 · Admin http://localhost:5174/admin/login (`owner@example.test` / `Owner-Password-123!`). Payments use the emulator-only mock gateway.

## Scripts

| Command                           | Purpose                                                                  |
| --------------------------------- | ------------------------------------------------------------------------ |
| `pnpm typecheck`                  | `tsc --noEmit` for every package and the test suites                     |
| `pnpm lint` / `pnpm format:check` | ESLint / Prettier                                                        |
| `pnpm test`                       | Unit tests (56)                                                          |
| `pnpm test:emulator`              | Integration, concurrency and security-rules tests against emulators (67) |
| `pnpm test:e2e`                   | Builds apps, seeds emulators, runs Playwright mobile flow (7)            |
| `pnpm build`                      | Production build of shared packages, functions bundle, both apps         |
| `pnpm audit:deps`                 | Dependency vulnerability audit                                           |

## Layout

```
apps/customer          student PWA
apps/admin             owner dashboard (/admin/*)
packages/shared-types  domain types, status machines
packages/validation    Zod schemas, money/phone/time helpers
packages/shared-ui     UI components
functions/src          Cloud Functions (auth, orders, payments, sessions, inventory, deliveries, admin, security, shared)
tests/                 unit, integration, security, e2e
scripts/               seed-emulator.ts, create-owner.ts
docs/                  architecture, database-schema, security, deployment, payment-integration
```

## Documentation

| Topic                                                                                                                                    | Document                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Architecture, state machines, reservation model, deviations                                                                              | [docs/architecture.md](docs/architecture.md)               |
| Firestore collections and fields, indexes, TTL                                                                                           | [docs/database-schema.md](docs/database-schema.md)         |
| Roles, rules, payment integrity, App Check, rate limits, secrets                                                                         | [docs/security.md](docs/security.md)                       |
| Install, Firebase setup, App Check, Secret Manager, deploy, domains, first owner, backups, monitoring, daily operations, troubleshooting | [docs/deployment.md](docs/deployment.md)                   |
| Gateway abstraction, Billplz, toyyibPay, sandbox → production, refunds                                                                   | [docs/payment-integration.md](docs/payment-integration.md) |

## Status

Implemented and tested end-to-end against the Firebase emulators: guest checkout with server-side pricing, stock and session-capacity reservation (race-tested), mock-gateway payment and webhook confirmation, token-gated order page, admin auth with role checks and TOTP enrolment, menu/category/building/session/inventory management with image pipeline, order status management, delivery batching with MARK DELIVERED, payments view, reports, audit logs, security rules.

Not yet verified against live services (requires owner accounts/approvals):

- Billplz and toyyibPay **sandbox** callbacks (code follows published API docs; Billplz signature format must be confirmed — see `docs/payment-integration.md` §5).
- reCAPTCHA Enterprise App Check in WeChat's in-app browser.
- Deployed Firestore TTL policies, scheduled `maintenance` (Cloud Scheduler is not emulated; its logic is covered by integration tests).

External items the owner must provide: Firebase project on Blaze plan; Billplz or toyyibPay merchant account (business verification for production); reCAPTCHA Enterprise key; custom domains and DNS access; privacy notice/retention period for student data.
