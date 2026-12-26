# RunPlan.fun Development Guidelines

> **Note for agents:** This file is the single source of truth for all AI coding tools (Copilot CLI, Claude Code, Aider, Cursor, etc.). `CLAUDE.md` is a thin pointer that redirects Claude Code here.

## Project Overview

**RunPlan** is a personalized running coach that connects to Garmin Connect, analyzes training and recovery data, and delivers customized weekly training plans via email.

- **Live App:** https://runplan.fun
- **README audience:** Non-technical product and portfolio readers; emphasize the user problem, product decisions, goals and outcomes rather than implementation or setup.
- **Target Users:** Recreational runners (5K to marathon AND non-race: base building, injury recovery, general fitness)
- **Stack:** Next.js 16 + React 19 + Supabase SSR + Tailwind CSS, Node 24, deployed on Vercel

---

## Development Workflow

### Before Starting Any Feature Work

**REQUIRED:** Review `/BACKLOG.md` and remind the user of current priorities before implementing.

The user has explicitly requested: *"I have a bad memory, so I would want you to remind me of other priorities on the backlog first."*

**Workflow for every non-trivial request:**
1. Acknowledge the request
2. Check BACKLOG.md for current priorities
3. Remind user of high-priority items and how the request relates
4. Let user make an informed decision
5. Then implement

**Skip backlog check only for:** bug fixes, emergencies, documentation, security patches.

### Keeping AGENTS.md Current

**REQUIRED:** When reviewing or modifying the codebase, always check whether `AGENTS.md` needs updating. Update it whenever:
- New files, directories, or modules are added or renamed
- Architecture patterns change (new adapters, new data flow, etc.)
- Key functions are added, removed, or significantly refactored
- Database tables or schemas change
- New conventions or tooling are adopted
- Information in AGENTS.md has become stale or inaccurate

This ensures future sessions always have accurate context. Small, incremental updates are preferred over large rewrites.

### Prioritization
1. 🔴 High Priority backlog items first
2. 🟡 Quick wins (high impact, low effort)
3. User requests always take precedence, but show trade-offs first
4. New ideas not in backlog → add to backlog first, discuss priority

---

## Architecture Quick Reference

### Key Directories
- `/lib/data/` — Unified data layer (multi-provider deduplication + canonical store)
  - `deduplication.ts` — Fuzzy matching engine (time window + distance + type), field-level merge with provider priority
  - `ingestion.ts` — Validates normalized candidates and calls the service-only `upsert_fitness_source` RPC; source identity, matching, corrections, per-field provider selection and cache invalidation commit atomically under a per-user database lock
  - `process-pending.ts` — Durable Garmin/Apple upload worker with explicit processing outcomes, retries/backoff, attribution retry and a fresh-data/backlog quota; never acknowledge canonical processing before successful writes
    - Garmin measurement batches use `ingest_garmin_batch`: verified routing, per-delivery savepoints, canonical writes and acknowledgement are one transaction. Retry transient errors at most eight times; quarantine invalid/unmatched records without deleting payloads. Verified reconnects automatically requeue identity quarantines. Intensity epochs and fitness-age-only events are explicitly ignored rather than retried.
  - `source-health.ts` — Distinguishes delivery, successful ingestion and actual activity timestamps; inactive runners are not broken feeds. Private cron/admin endpoints expose aggregate alerts and administrator-only source details.
  - `scheduler.ts` — Persists actual starts/completions by component and clock (GitHub/Supabase/manual). A start, manual run or failed response never substitutes for a successful automatic run. The independent watchdog opens one durable incident after 45 minutes without success for the private reliability dashboard; it does not send email. Historical `scheduler_alert` messages remain stored but are never sent or recovered.
  - `freshness.ts` — Per-user, service-only upload status plus canonical measurement/confirmed-day coverage report. Pending delivery is not completed ingestion; estimated-only heart rate is not a measured daily reading. Dashboard, mobile, email and personal previews expose the same report.
  - `recovery.ts` — Bounded private operator queue views and audited recovery. Upload requeues require verified routing; safe email retries target an exact frozen claim, respect opt-out, and retain its original key. Older claims require a provider GET receipt matching recipient, sender, subject, frozen content and the original send window; never blind replay them.
  - `sync.ts` — One durable per-user Garmin job shared by dashboard, onboarding, mileage and email. Independent workout/sleep/daily window commits; concurrent callers join for up to 15 seconds, completed results coalesce for five minutes. Canonical failures propagate; raw push data is never re-stamped/reingested as a fallback. Rejects unresolved recent Apple uploads.
  - `source-access.ts` — Retired-provider eligibility gate before reading cached/current plans; requires an active Garmin connection or existing Apple Health source, without changing saved goals or email opt-in
  - `coverage.ts` — Marks only fully fetched calendar days as known activity coverage; an empty activity list alone never establishes inactivity
  - `leases.ts` — Distributed, expiring database leases with ownership tokens; never replace these with process-local locks
  - `pagination.ts` — Bounded page reads with explicit errors; canonical activities, wellness and coverage must not stop at the Data API row cap
  - `canonical-store.ts` — Read layer: `getCanonicalData()` returns `AllPlatformData` from deduplicated DB
  - `normalizers.ts` — Convert provider-specific formats to canonical candidates; round integer-backed measurements (including fractional Garmin cadence and converted durations) before persistence
  - `fetch.ts` — Write-through helper; ingestion failures must propagate so weekly emails cannot silently use incomplete cached data
  - `index.ts` — Barrel export
  - `__tests__/deduplication.test.ts` — Unit tests for dedup logic
- `/lib/platforms/` — Platform adapters (factory pattern with `PlatformAdapter` interface)
  - `garmin/` — Garmin Connect OAuth + Health/Activity API, `webhook-data.ts` reads pushed health data from `garmin_webhook_deliveries`, `webhook-routing.ts` resolves an incoming webhook's Garmin user id to a `platform_connections` row (used by every handler under `/app/api/webhooks/garmin/`)
    - Daily summaries report resting HR as `restingHeartRateInBeatsPerMinute`; retain it as measured in both push and pull normalization. Legacy `restingHeartRate` remains supported. Sample-derived estimates and snapshot minima are not reported resting HR and remain excluded from recovery rules.
    - `GARMIN_PULL_TOKEN` is a server-only partner-app credential added as the `token` query parameter on data reads, never identity reads or logs. It is separate from per-user OAuth tokens; `InvalidPullTokenException` does not establish a need for user reconnect. Configure it in Vercel Production and redeploy; never commit the value.
    - `sync.ts` — Isolated per-dataset upload-window reads through the existing adapter; all workout types survive. Persist rotated credentials before pulling. Recent push fallback is tracked separately for each type; sleep cannot confirm workouts.
  - `apple-health/` — Apple Health adapter (reads from DB; data pushed from iOS app via mobile API)
  - `interface.ts` — Common interface, `displayDistance()`, `distanceLabel()`
  - `retirement.ts` — Shared retired-provider notice; never expose retired sources as active connection choices
  - `refresh.ts` — Per-connection distributed refresh lease, reread current credentials under the lease, preserve identities, and fence persistence against lease expiry/reconnects; diagnostics use the same path
  - `http.ts` — Bounded jittered retries for idempotent reads only, typed HTTP status/backoff, honor short Retry-After or defer long backoff; never automatically replay OAuth POSTs. Garmin failures inspect at most 8 KiB for allowlisted reason codes; never persist response payloads.
- `/lib/training/` — Core training logic
  - `context.ts` — Shared canonical analysis/adaptations/weekly-plan snapshot for dashboard, email and mobile; cache key includes data revision, complete config, units, time zone, local day, plan week and algorithm version
  - `constants.ts` — Shared constants: `RACE_DISTANCES`, `PHASE_MULTIPLIERS`, `INTENSITY_MULTIPLIERS`, `LONG_RUN_PCT`, `RACE_NAMES`
  - `planner.ts` — Orchestrator: `generateTrainingPlan()`, `generateDailyPlan()`, phase logic, mileage calc
  - `run-variation.ts` — Dynamic run count variation (`calculateRunCountVariation()`, cycles, guardrails)
  - `coaching.ts` — `generateCoachingNotes()`, `generateRecoveryRecommendations()`
  - `plans/recovery.ts` — Recovery/injury plan generator
  - `plans/taper.ts` — Taper phase plan generator
  - `plans/race-week.ts` — Race week plan generator
  - `plans/frequency-aware.ts` — Frequency-aware plan generator (`selectRunDays()`)
  - `pace-utils.ts` — Shared pace conversion and zone calculation
  - `mileage-utils.ts` — Long run cap logic (`capLongRun()`)
  - `analyzer.ts` — Health data analysis (RHR, sleep, stress, body battery)
    - Sort dated health readings oldest-first before comparing baseline and current windows; never rely on provider/database ordering
  - `adaptations.ts` — Recovery-based plan adjustments
  - `insights.ts` — Training insights engine: pace/volume trends, consistency streaks, plan compliance, Garmin health insights
  - `emailer.ts` — Weekly email generation (orchestrator, imports from `email/`). Lead with actual Personalized Adjustments directly below the header; omit the section when empty. Coach's Corner and generic coaching-note fallbacks are retired from emails, not the mobile insights engine.
  - `email/health-snapshot.ts` — Health metric snapshot builder
  - `email/week-context.ts` — Date helpers, prior week recap, plan explanation
  - `email/html-sections.ts` — HTML generators for recap and explanation
  - `first-week-emailer.ts` — First week onboarding email
  - `__tests__/planner.test.ts` — Unit tests (vitest)
  - `__tests__/insights.test.ts` — Insights engine tests
  - `__tests__/emailer.test.ts` — Weekly-email section ordering, optional adjustments and retired coaching-section regressions
- `/lib/encryption.ts` — AES-256 encrypt/decrypt for OAuth tokens
- `/lib/emails/delivery.ts` — All outbound mail uses typed, frozen deliveries with distributed leases, provider idempotency and atomic receipt/history. Weekly and first-week plans share a pending scope/cooldown; welcome, signup notifications, each nudge and migration notices have independent once-per-user scopes. Resume before provider sync; ambiguous sends older than 23 hours or with changed recipients require operator review, never blind replay.
- `/lib/emails/provider.ts` — Sole outbound transport: bounded Resend HTTP POST, mandatory idempotency key and verified receipt; no SDK or automatic POST retries.
  - `events.ts` and `/app/api/webhooks/resend/` — Verify raw-body Svix HMAC, rotating signatures and a five-minute timestamp window; bound requests to 64 KiB. Persist only minimal signed event metadata, never email content. Provider acceptance, recipient-server delivery, delay, failure, bounce and complaint are distinct; delivery does not prove inbox placement. Permanent bounces/complaints suppress future sends through a lease-checked preflight RPC. Duplicates and pre-receipt/out-of-order callbacks are safe; never regenerate or automatically resend bounced accepted messages.
  - `verifyEmailReceipt()` performs a read-only provider lookup for operator reconciliation; provider receipt IDs are unique across deliveries.
- `/lib/emails/welcome.ts` — Await independently tracked welcome/admin notifications. The public pre-confirmation trigger verifies a recent authoritative auth registration and derives recipient/name server-side; OAuth callbacks use Next.js `after()` with the verified exchanged identity rather than untracked self-HTTP.
- `/lib/auth/email-trigger.ts` — Scheduled calls require an exact configured bearer secret; manual calls require verified user auth, self-only targeting unless the established administrator
- `/lib/auth/session-cookies.ts` — Adapts legacy auth-helper array cookies for maintained SSR auth; still verify authorization with `getUser()`, and retain chunk names for cleanup
- `/proxy.ts` — Next.js request proxy refreshes verified auth and propagates session cookies, including redirects
- `/lib/dates.ts` — Explicit IANA-zone local dates and Monday-based calendar helpers; Sunday previews next week while today's workout uses the current week
- `/lib/database.generated.ts` — Supabase-generated schema (`supabase gen types typescript --linked`); `database.types.ts` preserves application enum types on top of generated tables/relationships
- `/components/` — React components (most are `'use client'`)
- `/components/PlanViewTracker.tsx` — Records one plan view per mounted surface only when actual plan content intersects the viewport; disable dashboard tracking behind the onboarding overlay. Refreshes/rerenders do not create extra views.
- `/lib/analytics.ts` — Privacy-minimal plan-view/load-failure events and queued analytics identification; preserve early events before the Google tag loads. No health readings, workout details, goals, plan payloads, emails or error text in event parameters.
- `/lib/__tests__/analytics.test.ts` — Analytics queue ordering, existing transport reuse, disabled configuration and server-rendering regressions.
- `/docs/images/` — README portfolio screenshots from the actual email renderer and dashboard with consistently analyzed fictional data. Keep the sample labels visible; never publish real account or health data.
- `/app/api/` — API routes (Next.js App Router)
- `/app/api/mobile/` — Mobile API endpoints (Bearer token auth via `lib/mobile/auth.ts`)
  - `auth/apple/` — Apple Sign In token exchange
  - `auth/refresh/` — Token refresh (POST refresh_token → new access_token)
  - `me/` — User profile + connected sources
  - `onboarding/state/` — Resume interrupted onboarding
  - `onboarding/goals/` — Submit training goals
  - `onboarding/complete/` — Mark onboarding done
  - `apple-health/workouts/` — Upload HealthKit workouts
  - `apple-health/import-preview/` — Analyze uploaded workouts
  - `apple-health/daily-metrics/` — Upload daily health metrics (resting HR, HRV, sleep, steps)
  - `today/` — Today's recommendation
  - `plan/week/` — Weekly plan
  - `insights/latest/` — Coaching insights
  - `progress/summary/` — Progress stats
  - `feedback/` — Post-workout feedback
- `/lib/mobile/auth.ts` — Bearer token auth helper for mobile endpoints
- `/app/dashboard/page.tsx` — Dynamic server wrapper; `DashboardClient.tsx` is the dashboard client component (query-string hooks cannot be statically prerendered)
- `/app/forgot-password/` and `/app/reset-password/` — Native Supabase Auth recovery emails (not training-email deliveries). Browser PKCE requests redirect through `/auth/callback?next=/reset-password`; the callback exchanges the one-time code and only allows that exact recovery destination, without welcome mail. Reset requires a server-verified session, matching passwords and the Auth provider's password policy. Open the link in the requesting browser; invalid/expired links lead to a new-link prompt. Allow this callback URL in Supabase Auth redirect configuration.
- `/app/page.tsx` — Landing page
- `/components/DataFreshnessCard.tsx` — User-visible measurement dates, receipt/processing timestamps and confirmed-day coverage; a recent plan-generation time alone is not proof of fresh data.
  - Weekly/first-week emails use only a compact freshness summary: short measurement dates in the user's time zone, a material warning when needed, and a link to `/dashboard#data-freshness`. Dataset outcomes, raw timestamps, queues and historical-repair diagnostics stay on the dashboard, not in the email.
- `/components/ReliabilityOperations.tsx` and `/app/api/admin/reliability/` — Verified-admin-only operational views and audited, same-origin recovery controls; raw payloads and credentials never leave service storage.
- `/app/api/preview-email/` — Authenticated previews use `getTrainingContext()` and actual canonical data, never the compatibility cache or silent sample fallback. Anonymous samples are explicitly labeled; personal responses are private/no-store.
- `/app/opengraph-image.tsx` — Social preview image uses the Node.js runtime; its renderer exceeds the Hobby Edge Function size cap after the Next.js upgrade

### Database (Supabase)
- Always use Supabase client, never raw SQL
- RLS enabled on all tables
- Server: `/lib/supabase-server.ts` | Client: `/lib/supabase-browser.ts` | API: `/lib/supabase.ts`
- Table naming: snake_case, UUIDs for PKs, `created_at`/`updated_at` timestamps
- Key tables: `user_profiles`, `platform_connections`, `training_configs`, `plan_history`, `apple_health_workouts`, `apple_health_daily_metrics`, `workout_feedback`, `canonical_activities`, `canonical_daily_metrics`
- Connection status is constrained to `active`, `expired`, `error` or `deregistered`; Garmin deregistration must persist before its delivery is acknowledged.
- Garmin quarantine records remain `processed=false` but are excluded from actionable polling. `classify_garmin_backlog` performs bounded, skip-locked classification; never assign unmatched records using a guessed/legacy owner. Apple retries also stop at eight attempts; a corrected raw upload resets its attempts through the existing queue trigger.
- `fitness_operation_leases` and `email_deliveries` are service-only operational tables, intentionally inaccessible to browser/anonymous roles. Completion RPCs verify ownership and commit atomically. Never log frozen email payloads or store them after confirmed delivery.
- Migration `20261208120000` adds delivery/history `message_type` and scoped pending uniqueness while preserving existing weekly keys/leases. Legacy history remains unclassified unless an explicit nudge/migration marker proves its purpose; unknown legacy training receipts conservatively prevent duplicate introductions.
- Migration `20261208130000` adds service-only recovery audit/requeue/status functions, unique provider receipts and honest Apple canonical-processing timestamps. Existing Apple processing times stay unknown; corrections clear them. The queue trigger excludes this operational column and runs before the processing-time trigger. Legacy history remains unclassified unless an explicit nudge/migration marker proves its purpose; unknown legacy training receipts conservatively prevent duplicate introductions.
- Migrations `20261208140000`–`20261208170000` add private scheduler runs/incidents, minimal provider events, suppressions, Vault configuration and independent Supabase Cron. Applied intermediate async dispatch functions are removed by 170000: the managed pg_net queue has inherited client privileges, so active jobs use synchronous `http` calls that never persist bearer headers there. `fitness_automation_status()` exposes configuration/job status, never secrets.
- Migrations `20261208180000`/`20261208190000` add service-only sync jobs, per-dataset state and upload-window outcomes. Claims and commits fence owner, expiry, user, Garmin identity and reconnect generation; ordinary token refresh does not change that generation. Candidate imports/checkpoints commit atomically. Historical replay uses the requested upload-window end as observation time, never replay time, so newer webhook corrections win.
- Migration `20261208200000` adds private dataset-failure health counts, including paused repairs; receipt/processing success cannot hide failed workout/sleep/daily pulls. Scheduler health v2 tracks eight component/clock pairs, while the old six-pair RPC remains compatible for the additive rollout. Manual GitHub dispatches identify as `manual`, not a successful automatic clock tick. Claims and commits fence owner, expiry, user, Garmin identity and reconnect generation; ordinary token refresh does not change that generation. Candidate imports/checkpoints commit atomically. Historical replay uses the requested upload-window end as observation time, never replay time, so newer webhook corrections win.
- Migration `20261208210000` persists allowlisted, owner-fenced sync error codes without provider payloads. Automatic repair also excludes credentials expired and untouched for over 35 days. OAuth token-response `user_id` is not proof of the Wellness identity: initial exchange resolves `/user/id`, refresh preserves stored Wellness metadata, and a mismatch during sync requires an exact live `/user/id` match before any dataset read. Never rewrite routing from an OAuth subject or guessed identifier. Claims and commits fence owner, expiry, user, Garmin identity and reconnect generation; ordinary token refresh does not change that generation. Candidate imports/checkpoints commit atomically. Historical replay uses the requested upload-window end as observation time, never replay time, so newer webhook corrections win.
- Migration `20261208230000` repairs reported daily resting HR from recent processed uploads with an exact active user/Garmin routing match. It changes only resting HR through the canonical source transaction, keeps original delivery observation times and newer measured corrections, and does not requeue or re-stamp raw uploads. Plan context version `canonical-v5` invalidates older cached adaptation notices.
- `/api/cron/reconcile-fitness` has a separate 210-second pass budget, up to two fairly selected users, and at most one live and one historical 24-hour window per dataset per pass. Automatic live reads always cover the latest 24 hours, independently of the historical cursor. It requires verified active routing and a delivery within 48 hours; stale feeds remain an operator issue. Failures back off exponentially, respect Retry-After, and stop automatic retries after eight failures; manual refresh rearms historical repair without bypassing backoff. Historical checkpoints advance oldest-first within a rolling 35-day upload horizon. A checked window is not a proof of complete activity-calendar coverage: canonical reads exclude legacy Garmin coverage rows inferred from upload times. Other providers' explicit complete-day proof remains intact.
- Strava is retired: OAuth/sync URLs return 410, no scheduler or active adapter remains, and new connections/deliveries are database-fenced. `user_profiles.strava_retired_at` preserves the transition notice; retired-only users must connect a supported source before new plans. Keep historical provider/provenance values and applied migrations. Never relabel old Strava data as Garmin.
- Retirement migrations `20261208100000`/`20261208110000` fence new writes, preserve account/history and remove obsolete sync RPCs/table after credential disposal. The temporary credential-retirement endpoint was removed after cutover; the original service-only ingestion-health function and coverage-revision trigger remain.
- Complete-day coverage changes invalidate cached plans; incremental Garmin/Apple wellness retains partial-merge semantics.
- Canonical source tables: `fitness_source_records` uniquely keys `(user_id, provider, kind, source_id)` and records field observation times; `fitness_data_state` versions cache inputs; `fitness_sync_coverage` records fully observed activity dates. Historical merged values are explicitly `legacy`, not invented provider provenance.
- `plan_history` is the authoritative per-user/week snapshot with `input_version`; `generated_plans` is a compatibility cache. Canonical/config/connection changes invalidate it via revision triggers.
- Apple raw tables are a durable outbox: corrections requeue automatically, `canonical_processed` becomes true only after ingestion, and failed uploads retain `canonical_error`/attempts/backoff. Garmin uses `processing_status` to distinguish processed, failed, pending and intentionally ignored epochs.
- Health zeros are measurements, absent values stay absent. Recovery inputs require recent measured data; estimated RHR is labeled and excluded from recovery adjustments. Body Battery is a daily-high average, not a measured waking average.
- **New tables (from Oct 30, 2026) require explicit GRANTs** — Supabase no longer auto-exposes `public` schema tables to the Data API. User-facing tables need `GRANT SELECT, INSERT, UPDATE, DELETE ON public.<table> TO authenticated, service_role;` (plus sequence privileges if applicable) alongside RLS policies. Service-only operational tables must instead revoke client access and grant only `service_role`.

### Styling
- Tailwind CSS, mobile-first (60%+ traffic is mobile)
- Bright gradient color scheme (orange/coral primary, blue accents, white backgrounds)
- Test at 375px (mobile), 768px (tablet), 1440px (desktop)

### Analytics
- Google Analytics via `/components/GoogleAnalytics.tsx`
- Track: page views, CTA clicks, signup completion, platform connections
- Plan outcomes: `plan_viewed` and `plan_load_failed`, with only `surface: dashboard | onboarding`. Existing pseudonymous `user_id` associates visits across sessions; identification does not emit another page view. Tracking is disabled without `NEXT_PUBLIC_GA_MEASUREMENT_ID`.
- A view requires a nonempty plan and visible plan content, not a successful dashboard request, refresh, failed load or background dashboard behind onboarding. Onboarding rejects empty successful responses and clears old errors on retry.
- Activation: count the first observed `plan_viewed` for newly onboarded users, using the existing onboarding cohort. Existing users' first event after rollout is not proof of a first-ever plan. Returning usage: distinct identified users viewing plans on multiple days/weeks in the analytics reporting time zone; collapse surfaces and refreshes within the same reporting period. A view is not proof of following a workout or improved fitness.
- Delivery outcomes remain in the operational email records; do not treat acceptance, delivery or opens as plan usage. The README describes success criteria, not unmeasured adoption/retention results.

---

## Code Conventions

- **TypeScript strict mode** — No implicit any, use Supabase generated types
- **Server components by default** — `'use client'` only when hooks/browser APIs needed
- **Environment variables** — `NEXT_PUBLIC_*` for browser, no prefix for server-only
- **Encryption required** — All OAuth tokens via `/lib/encryption.ts`
- **API routes** — `/app/api/[feature]/route.ts`, export GET/POST/etc, check auth first
- **Auth clients** — `await createServerClient()` uses async Next.js cookies and `@supabase/ssr`; browser code imports only `supabase-browser.ts`. Do not reintroduce deprecated auth-helpers or synchronous cookies.

---

## Git & PR Standards

### Commits
- Descriptive message explaining "why" not "what" (50 char summary line)
- One logical change per commit
- Always co-author the commit with the AI agent that assisted, using that tool's standard `Co-Authored-By:` footer (e.g. `Co-Authored-By: Claude <noreply@anthropic.com>` for Claude Code, or the equivalent for Copilot / Aider / Cursor / etc.)
- Never commit `.env` or credentials
- Never force push to main

### Pull Requests
- Use `gh` CLI for all GitHub operations
- Title under 70 chars, body with `## Summary` + `## Test plan`
- Review all commits with `git log main...HEAD` before creating
- **After creating a PR, merge it automatically** with `gh pr merge <num> --squash --delete-branch` unless the user has asked to leave it open for review. Then `git checkout main && git pull` to sync local. Skip auto-merge only if: tests/build are failing, the change touches production-critical code (auth, payments, webhooks in unfamiliar ways), or the user explicitly said "don't merge".

---

## Testing

### Unit Tests (Vitest)
- **Run:** `npm test` (alias for `vitest run`)
- **Location:** `/lib/training/__tests__/planner.test.ts`
- **REQUIRED:** After modifying any file under `/lib/training/`, always run `npm test` and verify all tests pass before committing. If tests fail, fix them before proceeding.
- When adding new functions or modifying existing logic in training modules, add or update corresponding tests.

### Before Committing
1. Run `npm test` if any `/lib/training/` files changed
2. Test at 375px mobile width for UI changes
3. Check browser console for errors
4. For DB changes: verify RLS policies work

Integration points: Garmin OAuth, Apple Health uploads, email delivery, webhook processing.

CI (`.github/workflows/ci.yml`) runs locked installs, noninteractive ESLint, type-check, all regressions and a production build on Node 24 without production credentials. Run `npm run lint`, `npm run typecheck`, `npm test -- --silent`, and `npm run build`. Legacy JSX typography and new React compiler effect/immutability diagnostics are warnings pending a separate UI cleanup; core hook and Next correctness rules remain enforced. The build intentionally uses webpack rather than changing bundlers during the framework upgrade.

The transactional source regression suite runs the actual SQL migrations against embedded Postgres (PGlite), including replay/corrections, provider order, out-of-order field observations, rollback, raw outbox requeueing and RLS. `.github/workflows/fitness-scheduler.yml` schedules email eligibility and durable upload processing every 15 minutes using the repository's `CRON_SECRET`; actual GitHub schedule execution can be delayed. Set repository variable `FITNESS_SCHEDULER_ENABLED=true` only after verifying the new production worker is deployed; it is also the scheduler kill switch. Email eligibility checks each user's local day/time and remains due until the end of that day. Manual dispatch processes uploads only unless `run_email` is selected. Vercel keeps only the daily onboarding nudge because Hobby rejects sub-daily cron expressions.

The scheduler also checks `/api/cron/data-health` and opens one deduplicated operational GitHub issue on failures. Only aggregate counts go into Actions logs; health payloads, user identifiers and per-user readings belong exclusively in service-only storage and authenticated `/api/admin/data-health`. Garmin delivery silence beyond 48 hours is an alert for users with weekly reporting enabled, not incomplete onboarding or opted-out accounts. Ingestion overdue by 30 minutes and recent owned quarantines are always alerts; unowned quarantines remain visible warnings until a verified reconnect establishes attribution. Operators can requeue a repaired Garmin quarantine by setting `processing_status='pending'`, `quarantine_reason=NULL`, `attempts=0` and `next_attempt_at=now()` via the service client; never set `processed=true` to hide errors.

`/api/cron/recover-emails` has a separate scheduler job/runtime budget from weekly generation. It recovers up to ten frozen pending messages per pass, reports older ambiguous claims for operator review, and respects current training-email opt-in. Recovery failures feed the existing aggregate operational alert; manual workflow dispatch still sends no mail unless `run_email` is selected.

Supabase Cron independently invokes ingestion, weekly eligibility, pending-mail recovery, the watchdog and reconciliation every 15 minutes (offsets 0/2/4/8/10). Five `fitness-independent-*` jobs call `invoke_fitness_job()` using a Vault-held secret and bounded synchronous HTTPS; no bearer secret enters pg_net queues or cron command text. GitHub remains a redundant clock and manual fallback. Both clocks must complete successfully within 45 minutes; watchdog incidents remain visible privately, but scheduler alert email is retired, including pending retries. Enable only after deploying the instrumented routes: service-only `configure_fitness_automation(null,null,true)`. To stop all automated mail, disable both the GitHub variable and this database configuration. Never use a real weekly/recovery invocation as a test; `invoke_fitness_job('ingestion')` is the mail-free operational check. The webhook signing secret is also in Vault and read only through a service-only RPC. Suppression never changes a user's subscription preferences and is not automatically cleared by a late delivery callback.

Email recap ranges follow calendar weeks, but include only activities available by send time. Show the UTC data cutoff explicitly; a Sunday-morning email cannot include later Sunday uploads. Email retry lookups use `email_history.sent_at` (there is no `created_at` column).

The scheduler does not call retired provider endpoints. Old Strava OAuth and sync URLs are 410 tombstones, not authenticated jobs or reconnection instructions. Do not restore them or infer current data access from historical email labels.
