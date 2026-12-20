# Implementation Plan - SchoolPay+

> **Progress: 38%** · 44 of 115 tasks done · auto-updated by `npm run plans:progress`

Step-by-step roadmap for building the SchoolPay+ multi-tenant payment platform.

## Table of Contents
- [Phase 1: Foundation](#phase-1-foundation)
- [Phase 2: Core Features](#phase-2-core-features)
- [Phase 3: Payments](#phase-3-payments)
- [Phase 4: Notifications](#phase-4-notifications)
- [Phase 5: Reporting](#phase-5-reporting)
- [Phase 6: Integrations](#phase-6-integrations)
- [SaaS Subscriptions and School Messaging](#saas-subscriptions-and-school-messaging)
- [Testing Strategy](#testing-strategy)

---

## Phase 1: Foundation

### 1.1 Database Schema Setup
**Duration:** 3-5 days

**Tasks:**
- [x] Update Prisma schema with all models from MODELS.md
- [x] Create database migrations
- [x] Set up schema organization (user_mgt, payment_mgt)
- [x] Add indexes for performance
- [x] Seed initial data (super admin user)

**Files to Create:**
- `prisma/schema.prisma`
- `prisma/migrations/*`
- `prisma/seed.ts`

**Models:**
- School
- SchoolSettings
- User
- Role (optional)

---

### 1.2 Authentication System
**Duration:** 3-5 days

**Tasks:**
- [x] JWT strategy implementation
- [x] Login endpoint
- [x] Register endpoint
- [x] Password reset flow
- [x] Refresh token rotation
- [ ] 2FA setup (optional)

**Files to Create:**
- `src/auth/auth.service.ts` ✅ (exists, may need updates)
- `src/auth/dto/login.dto.ts` ✅
- `src/auth/dto/register.dto.ts` ✅
- `src/auth/guards/jwt-auth.guard.ts` ✅
- `src/auth/strategies/jwt.strategy.ts` ✅
- `src/auth/dto/refresh.dto.ts`
- `src/auth/dto/reset-password.dto.ts`

**Endpoints:**
- POST `/auth/login` ✅
- POST `/auth/register` ✅
- POST `/auth/refresh`
- POST `/auth/forgot-password`
- POST `/auth/reset-password`
- GET `/auth/me`

---

### 1.3 Tenant Middleware & Guards
**Duration:** 2-3 days

**Tasks:**
- [x] Create TenantMiddleware
- [x] Create TenantGuard
- [x] Create RoleGuard
- [x] Implement RBAC decorators
- [x] Add tenant isolation to services

**Files to Create:**
- `src/common/middleware/tenant.middleware.ts`
- `src/common/guards/tenant.guard.ts`
- `src/common/guards/role.guard.ts`
- `src/common/decorators/roles.decorator.ts`
- `src/common/decorators/current-user.decorator.ts`

---

## Phase 2: Core Features

### 2.1 School Management Module
**Duration:** 5-7 days

**Tasks:**
- [x] Create schools module
- [x] Implement CRUD operations
- [x] School settings management
- [x] School validation logic

**Files to Create:**
- `src/schools/schools.module.ts`
- `src/schools/schools.controller.ts`
- `src/schools/schools.service.ts`
- `src/schools/dto/create-school.dto.ts`
- `src/schools/dto/update-school.dto.ts`
- `src/schools/dto/create-settings.dto.ts`
- `src/schools/entities/school.entity.ts`
- `src/schools/entities/school-settings.entity.ts`

**Endpoints:**
- GET `/schools`
- POST `/schools`
- GET `/schools/:id`
- PATCH `/schools/:id`
- DELETE `/schools/:id`
- GET `/schools/:id/settings`
- PATCH `/schools/:id/settings`

---

### 2.2 User Management Module
**Duration:** 5-7 days

**Tasks:**
- [x] Update existing users module
- [x] Add role-based filtering
- [x] User invitation system
- [x] Email verification

**Files to Update/Create:**
- `src/users/users.module.ts` ✅
- `src/users/users.controller.ts` ✅ (update)
- `src/users/users.service.ts` ✅ (update)
- `src/users/dto/create-user.dto.ts` ✅ (update)
- `src/users/dto/invite-user.dto.ts`

**Endpoints:**
- GET `/users` ✅ (update)
- POST `/users` ✅ (update)
- GET `/users/:id` ✅
- PATCH `/users/:id` ✅
- DELETE `/users/:id` ✅
- POST `/users/:id/reset-password`

---

### 2.3 Student Management Module
**Duration:** 5-7 days

**Tasks:**
- [x] Create students module
- [x] Student CRUD operations
- [x] Guardian linking system
- [x] Student search & filtering

**Files to Create:**
- `src/students/students.module.ts`
- `src/students/students.controller.ts`
- `src/students/students.service.ts`
- `src/students/dto/create-student.dto.ts`
- `src/students/dto/update-student.dto.ts`
- `src/students/dto/link-guardian.dto.ts`
- `src/students/entities/student.entity.ts`
- `src/students/entities/guardian-student.entity.ts`

**Endpoints:**
- GET `/students`
- POST `/students`
- GET `/students/:id`
- PATCH `/students/:id`
- DELETE `/students/:id`
- GET `/students/:id/invoices`
- GET `/students/:id/payments`
- POST `/students/:id/guardians`

---

## Phase 3: Payments

### 3.1 Fee & Billing Module
**Duration:** 5-7 days

**Tasks:**
- [x] Fee categories management
- [x] Fee structures creation
- [x] Invoice generation
- [x] Invoice status tracking

**Files to Create:**
- `src/fees/fees.module.ts`
- `src/fees/fees.controller.ts`
- `src/fees/fees.service.ts`
- `src/fees/dto/create-category.dto.ts`
- `src/fees/dto/create-structure.dto.ts`
- `src/fees/dto/create-invoice.dto.ts`
- `src/fees/entities/fee-category.entity.ts`
- `src/fees/entities/fee-structure.entity.ts`
- `src/fees/entities/invoice.entity.ts`

**Endpoints:**
- GET `/fees/categories`
- POST `/fees/categories`
- GET `/fees/structures`
- POST `/fees/structures`
- GET `/invoices`
- POST `/invoices`
- GET `/invoices/:id`
- PATCH `/invoices/:id`

---

### 3.2 Payment Processing Module
**Duration:** 10-14 days

**Tasks:**
- [ ] Payment gateway abstraction
- [ ] MTN integration
- [ ] Airtel integration
- [ ] Bank integration (optional)
- [ ] Card integration (optional)
- [ ] Payment verification
- [ ] Webhook handling
- [x] Receipt generation

**Files to Create:**
- `src/payments/payments.module.ts`
- `src/payments/payments.controller.ts`
- `src/payments/payments.service.ts`
- `src/payments/dto/initiate-payment.dto.ts`
- `src/payments/dto/webhook.dto.ts`
- `src/payments/entities/payment.entity.ts`
- `src/payments/entities/payment-channel-config.entity.ts`
- `src/payments/entities/receipt.entity.ts`
- `src/payments/gateways/base.gateway.ts`
- `src/payments/gateways/mtn.gateway.ts`
- `src/payments/gateways/airtel.gateway.ts`

**Endpoints:**
- GET `/payments`
- POST `/payments/initiate`
- POST `/payments/:id/confirm`
- POST `/payments/callback/:channel`
- GET `/payments/:id`
- GET `/payments/:id/receipt`
- POST `/payments/:id/receipt`
- GET `/payments/stats`

---

### 3.3 Payment Configuration Module
**Duration:** 3-5 days

**Tasks:**
- [ ] Payment channel configuration
- [ ] Gateway credentials management
- [ ] Webhook URL registration

**Files to Create:**
- `src/integrations/integrations.module.ts`
- `src/integrations/integrations.controller.ts`
- `src/integrations/integrations.service.ts`
- `src/integrations/dto/channel-config.dto.ts`

**Endpoints:**
- GET `/integrations/channels`
- POST `/integrations/channels`
- PATCH `/integrations/channels/:id`
- DELETE `/integrations/channels/:id`
- POST `/integrations/webhooks`

---

## Phase 4: Notifications

### 4.1 Notification Module
**Duration:** 5-7 days

**Tasks:**
- [ ] Notification service
- [x] SMS integration (see SMS_PLAN.md)
- [x] Email integration
- [ ] In-app notifications
- [ ] Template system

**Files to Create:**
- `src/notifications/notifications.module.ts`
- `src/notifications/notifications.controller.ts`
- `src/notifications/notifications.service.ts`
- `src/notifications/dto/send-notification.dto.ts`
- `src/notifications/entities/notification.entity.ts`
- `src/notifications/providers/sms.provider.ts`
- `src/notifications/providers/email.provider.ts`

**Endpoints:**
- GET `/notifications`
- POST `/notifications/send`
- GET `/notifications/:id`
- PATCH `/notifications/:id/read`

---

### 4.2 Reminder System
**Duration:** 3-5 days

**Tasks:**
- [ ] Automatic fee reminders
- [ ] Cron job scheduler
- [ ] Email templates for reminders

**Files to Create:**
- `src/reminders/reminders.module.ts`
- `src/reminders/reminders.service.ts`
- `src/reminders/reminders.scheduler.ts`

---

## Phase 5: Reporting

### 5.1 Reporting Module
**Duration:** 7-10 days

**Tasks:**
- [x] Financial reports
- [x] Student reports
- [x] Payment analytics
- [x] Export functionality (CSV, PDF)

**Files to Create:**
- `src/reports/reports.module.ts`
- `src/reports/reports.controller.ts`
- `src/reports/reports.service.ts`
- `src/reports/dto/report-query.dto.ts`
- `src/reports/utils/csv-export.ts`
- `src/reports/utils/pdf-export.ts`

**Endpoints:**
- GET `/reports/financial`
- GET `/reports/school/:id`
- GET `/reports/student/:id`
- GET `/reports/download`

---

### 5.2 Audit Logging
**Duration:** 3-5 days

**Tasks:**
- [ ] Audit log service
- [ ] Log interceptor
- [ ] Log query endpoints

**Files to Create:**
- `src/audit/audit.module.ts`
- `src/audit/audit.service.ts`
- `src/audit/interceptors/audit-log.interceptor.ts`
- `src/audit/entities/audit-log.entity.ts`

**Endpoints:**
- GET `/admin/logs`

---

## Phase 6: Integrations

### 6.1 Admin Module
**Duration:** 5-7 days

**Tasks:**
- [ ] Super admin dashboard
- [ ] Tenant usage tracking
- [ ] Error tracking
- [ ] System configuration

**Files to Create:**
- `src/admin/admin.module.ts`
- `src/admin/admin.controller.ts`
- `src/admin/admin.service.ts`

**Endpoints:**
- GET `/admin/overview`
- GET `/admin/usage`
- GET `/admin/logs`
- GET `/admin/errors`

---

### 6.2 Advanced Features (Optional)
**Duration:** 10+ days

**Tasks:**
- [ ] Savings wallet system
- [ ] Loan/financing module
- [ ] Sponsorship module
- [ ] School subscriptions

---

## Testing Strategy

### Unit Tests
- Test each service method
- Mock external dependencies
- Target: 80% code coverage

### Integration Tests
- Test complete API flows
- Use test database
- Test authentication & authorization

### E2E Tests
- Test critical user journeys
- Payment flow end-to-end
- Invoice generation to payment confirmation

---

## Deployment Checklist

### Pre-Launch
- [x] All tests passing
- [ ] Security audit completed
- [ ] Performance testing done
- [ ] Database backups configured
- [ ] Monitoring set up
- [ ] Error tracking configured

### Launch
- [ ] Deploy to staging
- [ ] User acceptance testing
- [ ] Deploy to production
- [ ] Monitor for issues
- [ ] Gather user feedback

---

## Estimated Timeline

| Phase | Duration | Cumulative |
|-------|----------|------------|
| Phase 1: Foundation | 8-13 days | 8-13 days |
| Phase 2: Core Features | 15-21 days | 23-34 days |
 Members:Create MVP
- Phase 3: Payments | 18-26 days | 41-60 days |
- Phase 4: Notifications | 8-12 days | 49-72 days |
- Phase 5: Reporting | 10-15 days | 59-87 days |
- Phase 6: Integrations | 10+ days | 69-97 days |
| **Total** | | **2.5-3.5 months** |

---

## Priority Order for MVP

1. ✅ Authentication (Phase 1.2)
2. ✅ Tenant Middleware (Phase 1.3)
3. School Management (Phase 2.1)
4. Student Management (Phase 2.3)
5. Fee & Billing (Phase 3.1)
6. Payment Processing - MTN only (Phase 3.2)
7. Basic Notifications (Phase 4.1)
8. Basic Reporting (Phase 5.1)

**MVP Target: 6-8 weeks**

---

## SaaS Subscriptions and School Messaging

This plan covers two product capabilities noted in the environment-file comments: charging schools for use of the app (with a trial and access restrictions for nonpayment), and letting each school send SMS, email, and WhatsApp messages using its own provider accounts.

### Billing Boundary: Platform Subscription vs. School Fees

The subscription is a charge from the **platform operator to the school** for using the app. School fees are charges from a **school to its students or guardians**. These are separate billing domains and must remain separate in the database, APIs, user flows, reports, and payment reconciliation.

- [ ] Implement subscription billing in its own module and dedicated data models; do not reuse or change the meaning of the existing school-fee `Payment`, `Invoice`, fee structures, or student billing services.
- [ ] Keep subscription payment references, provider callbacks, status transitions, and reports separate from student fee payments. Shared low-level gateway utilities are acceptable only if they preserve separate records and business rules.
- [ ] Make the payer and beneficiary explicit in UI and receipts: the school pays the platform for app access; a student/guardian pays the school for school fees.

### Current Codebase Context

- The existing `BillingModule`, `Payment`, and `Invoice` models support school fee collection from students and guardians. Keep this workflow distinct from SaaS subscription billing so the payer, payment status, and reporting cannot be confused.
- `School` records already have a `settings` JSON field, but provider credentials should not be stored there. Store secrets separately, encrypted at rest, and never return them from settings APIs.
- `GuardianMessage` records messages, and `GuardianMessagesService` currently sends email only. SMS and WhatsApp are accepted as message types but do not yet have provider delivery implementations.
- The current `Role` enum has no teacher role. Decide how teachers are represented and authorized before implementing teacher recipients.

### Phase A: Confirm Product and Provider Decisions

- [ ] Set trial duration, subscription plans/prices, billing interval, currency, and whether a trial requires a payment method.
- [ ] Define the payment-due grace period, reminder schedule, and what suspended users can still access.
- [ ] Choose direct MTN and Airtel integrations or a mobile-money aggregator; confirm supported country, collection API, settlement, and webhook requirements.
- [ ] Select SMS and WhatsApp Business API providers and document whether each school brings its own provider account, sender identity, or both.
- [x] Decide whether teachers will be represented as users with a new role or through a separate staff model.

**Exit criteria:** pricing, lifecycle policy, provider choices, and teacher identity are agreed before schema and API contracts are finalized.

### Phase B: Subscription Data and Trial Lifecycle

- [x] Add SaaS-specific plan, school subscription, and subscription-payment records in Prisma, owned by a separate subscription-billing module. Link subscriptions to `School`; do not store subscription transactions in student fee `Payment` or `Invoice` records.
- [x] Define explicit lifecycle states, such as `TRIALING`, `ACTIVE`, `PAST_DUE`, `SUSPENDED`, and `CANCELED`, with allowed state transitions and dates.
- [x] Start a trial when a school is created. Make the duration and plan configurable rather than embedding them in school settings or code.
- [x] Add super-admin and school-admin APIs to inspect subscription status and history; restrict plan and pricing administration to authorized platform admins.
- [x] Add migrations, indexes for expiry/status queries, and tests for school creation, trial boundaries, renewals, and state transitions.

**Exit criteria:** a newly created school receives exactly one trial subscription, and subscription state/history can be queried with tenant isolation.

### Phase C: MTN/Airtel Subscription Payments

- [ ] Implement a subscription payment service and a gateway interface with MTN and Airtel (or aggregator) adapters.
- [ ] Add an authenticated flow to select a plan, submit the paying mobile-money number, initiate a collection request, and display pending/confirmed/failed status.
- [ ] Verify provider callbacks server-side; make callback processing idempotent and safe for duplicate, delayed, or out-of-order events.
- [ ] Activate or extend a subscription only after verified provider confirmation. Record provider references and reconciliation outcomes.
- [ ] Add payment-attempt history and safe retry behavior. Keep provider credentials in deployment secrets; keep per-school payment configuration only if the selected commercial model requires it.
- [ ] Test provider sandbox flows, invalid signatures, duplicate callbacks, timeouts, payment failures, and successful renewal.

**Exit criteria:** a confirmed mobile-money payment activates or renews the correct school subscription exactly once, with an auditable payment record.

### Phase D: Expiry Enforcement and Recovery

- [ ] Implement a centralized subscription access policy/guard for protected school operations; do not scatter expiry checks across controllers.
- [ ] Exempt login, subscription status, payment/retry, and support/recovery routes so an expired school can regain service.
- [ ] Add a scheduled job to mark subscriptions past due or suspended and send expiry/payment reminders. Make the job safe to run repeatedly.
- [ ] Define the restriction mode from Phase A (for example, read-only during grace, then block normal school operations) without using `School.is_active` as a substitute for subscription status.
- [ ] Provide clear API/UI responses that explain the restriction and how to restore service.
- [ ] Test active/trial access, grace-period behavior, suspension, recovery after payment, and exemptions for every user role.

**Exit criteria:** expired or unpaid subscriptions are restricted according to policy, paid accounts recover reliably, and tenant data remains intact.

### Phase E: School-Owned SMS, Email, and WhatsApp

> **SMS: superseded 2026-12-20 by [SMS_PLAN.md](SMS_PLAN.md).** Atom uses one platform Africa's Talking account and schools pay in message credits, instead of each school bringing its own provider account. School-owned accounts may come later for large schools. WhatsApp is still open.

- [ ] Define a per-school channel configuration model for provider, sender/account identifiers, status, and encrypted credentials. Keep non-secret UI preferences separate from credentials.
- [ ] Add admin-only endpoints to configure, verify, enable/disable, and rotate channel credentials. Mask credentials on reads and prevent cross-school access.
- [ ] Create a shared delivery interface with channel adapters for SMS, email, and the official WhatsApp Business API.
- [ ] Expand message records/delivery logs to support students, guardians, and teachers; record provider reference, queued/sent/failed status, timestamps, and safe error details.
- [ ] Connect the existing guardian-message flows to the adapters and add staff/teacher recipient selection after Phase A resolves the teacher model.
- [ ] Add queued delivery, bounded retries for transient errors, and per-school usage/error visibility. Respect provider opt-in, WhatsApp template, and messaging rules.
- [ ] Test successful delivery, missing/invalid school credentials, provider outages, retry behavior, and strict school-to-school isolation.

**Exit criteria:** authorized school admins can send through each configured channel to supported recipients, with delivery status and no credential exposure.

### Phase F: Frontend, Operations, and Rollout

- [ ] Add school-admin screens for trial/subscription status, payment initiation, payment history, and recovery.
- [ ] Add super-admin screens for plans, school subscriptions, and payment/reconciliation status.
- [ ] Add school-admin screens to configure/test messaging channels and view delivery history.
- [ ] Document required platform environment variables in `.env.example`; do not put real secrets or per-school credentials in `.env.example` or committed files.
- [ ] Add operational alerts for payment callback failures, subscription jobs, and message delivery failures.
- [ ] Roll out behind feature flags, validate with sandbox/test schools, then enable production providers incrementally.

### End-to-End Acceptance Checks

- A new school receives the configured trial and can use the app during it.
- A confirmed MTN/Airtel payment activates or renews the subscription; duplicate provider callbacks do not double-charge or double-extend it.
- An unpaid/expired subscription follows the agreed grace and suspension policy, while payment recovery remains available.
- A school can configure and use its own SMS, email, and WhatsApp accounts; one school cannot read or use another school's credentials or delivery records.
- Delivery failures are visible and do not appear as successful sends; retries do not create duplicate sends where provider idempotency is available.

