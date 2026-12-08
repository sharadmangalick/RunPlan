# RunPlan.fun Product Backlog

This file tracks ideas and features discussed but not yet implemented. Items are organized by priority tier and include context to help decide what to work on next.

Last Updated: 2026-12-08

Password recovery: implemented sign-in recovery link, native Supabase reset email, verified PKCE callback, and password-update form. Auth email delivery/rate limits use the project's Supabase Auth mail configuration, independently of training-email preferences.

---

## 🔴 High Priority

### Data Reliability Follow-ups (before feature expansion)

The December Garmin investigation found that fractional cadence was rejected by integer database columns and ingestion errors were not propagated. The fix rounds integer-backed measurements, surfaces failed writes, preserves newer daily corrections, sorts health trends chronologically, and adds a visible recap cutoff.

Resting HR follow-up: Garmin daily uploads included `restingHeartRateInBeatsPerMinute`, but normalization ignored it and labeled sample-derived substitutes as estimated. Push and daily-pull imports now preserve the reported value, a verified-owner repair restores recent processed history without changing observation times, and cached adaptation notices are invalidated. Missing-data guidance no longer assumes the device was not worn.

The correctness rollout now adds transactional, correction-aware source imports and field provenance; real scheduled Garmin/Apple ingestion with durable retries; shared versioned weekly plans across email/web/mobile; UTC instants and zoned weeks/send eligibility; health-only reads with freshness/estimate metadata; and coverage-aware mileage baselines. SQL-backed regression tests cover replay, ordering, rollback and user isolation.

Prioritize the remaining reliability work before iOS or speed-work expansion:
- **Source-level freshness and alerting:** implemented private diagnostics and operational alerts plus user-visible receipt/processing times, actual measurement dates, confirmed-day coverage and incomplete-data warnings across plans, weekly/first-week emails and personal previews. Previews now share the versioned canonical plan instead of using stale caches or silent sample fallbacks.
- **Scheduler timeliness:** added persisted completion heartbeats by clock/component, an independent Supabase Cron backup and a 45-minute watchdog with incident-deduplicated administrator alerts. Manual runs, failures and starts alone never count as a successful scheduled run. GitHub scheduling remains redundant rather than the only clock.
- **Operational ingestion visibility:** implemented transactional batched Garmin recovery, noise classification, bounded retries, retained quarantines and verified reconnect requeueing. Intensity epochs no longer starve real measurements; fitness-age-only events are explicitly ignored. Keep new quarantines under review and never guess identity mappings.
- **Email delivery operations:** unified typed delivery and scheduled recovery are implemented, including opt-out, frozen keys and atomic receipts. The private operator screen now supports audited exact-claim retries, verified-owner upload requeueing and older-email reconciliation against an exact read-only provider receipt. Ambiguous claims are never blindly resent. Remaining product option: offer Monday delivery for a complete recap.
- **Actual email outcomes:** signed provider events distinguish acceptance, recipient-server delivery, delay, failure, bounce and complaint. Permanent bounces/complaints suppress future sends, including frozen retries; duplicate and out-of-order callbacks are safe. Older messages remain unknown unless evidence exists. Server delivery is not proof of inbox placement. Remaining operational work: observe real outcomes over the next scheduled cycle; never manufacture live test emails or bounces.
- **Dependency maintenance:** upgraded to supported Next.js 16 / React 19 / Node 24 and maintained Supabase SSR, with CI regression gates. Removed the obsolete Resend SDK and its 68-package dependency subtree; one bounded HTTP transport now handles all mail. Keep supported patches current and address remaining legacy UI lint warnings separately.
- **Connection operations:** cross-request refreshes are serialized/fenced, reads have bounded backoff/pagination, and freshness is visible on the dashboard. Missing-data notices distinguish missing imports from inactivity and do not promise that reconnecting alone restores data. Further proactive reconnect notifications remain optional.
- **Predictable Garmin sync:** implemented one durable job per user across dashboard, onboarding, mileage and email, with independent workout/sleep/daily outcomes and transactional upload-window checkpoints. A separate bounded reconciler rechecks a rolling 35-day upload horizon; failed windows retain their checkpoints and back off with an eight-failure limit. Recent processed push evidence is per data type, not a blanket success. Upload-time windows no longer falsely establish complete workout-calendar days. Four previously identified stale accounts remain outside automatic repair; additional email-readiness deferral policy is not part of this rollout.
- **Apple sign-in maintenance:** verify the documented 2026-11-19 client-secret expiry was rotated; the old backlog reminder does not establish current production secret validity.
- **Garmin pull configuration blocker:** production verification returned `400 InvalidPullTokenException` independently for workouts, sleep and daily health, including the latest 24-hour window. The client now supports server-only `GARMIN_PULL_TOKEN` separately from user OAuth. Provision the partner application's API Pull Token in Vercel Production, redeploy, then verify actual imported windows. Webhook ingestion remains independent; do not report pull repair as working until production succeeds.

### 1. iOS App — Frontend Build (Apple Health / HealthKit)

**Status**: Backend ready, iOS scaffold exists, ready for real integration

**Source**: User idea (2026-05-20)

**Description**: Build a slim native iOS app (SwiftUI) that lets Apple Watch / iPhone runners sign up, set goals, connect Apple Health, import workouts, and get adaptive coaching via the existing RunPlan engine.

**What's Done**:
- ✅ 14 mobile API endpoints deployed and smoke-tested on production
- ✅ Token auth with refresh flow (Bearer tokens via Supabase JWT)
- ✅ Apple Sign In token exchange endpoint
- ✅ DB tables: `apple_health_workouts`, `apple_health_daily_metrics`, `workout_feedback`
- ✅ iOS app scaffold at `RunPlan-iOS/` repo (30 SwiftUI files, mock API client, all screens stubbed)
- ✅ HealthKit service abstraction with mock mode for simulator

**What's Left (iOS frontend)**:
- Wire real API client to deployed endpoints (replace MockAPIClient)
- Apple Developer account setup / provisioning profiles
- HealthKit entitlement + capability in Xcode
- Test Apple Sign In end-to-end
- Test HealthKit data import on real device
- TestFlight build for 5-10 beta users
- App Store submission (privacy labels, review guidelines)

**Expected Impact**: High (unlocks Apple Watch users, largest wearable market segment)

**Effort**: Medium (scaffold exists, backend ready — mainly integration + device testing)

**Next Step**: Open `RunPlan-iOS/` project, wire APIClient to production endpoints, test on real device

---

### 2. Add Speed Work / Pace-Specific Workouts to Plans

**Status**: Ready to plan

**Source**: User feedback (2026-02-20)

**Description**: Current plans lack speed-specific work. Add interval sessions, VO2max workouts, and threshold runs with pace zones derived from user data.

**Why It Matters**:
- High value for experienced runners who want to hit time goals, not just complete distances
- Currently plans are volume-focused without enough pace/speed variety
- Builds on the "Get Faster" goal type (already implemented)

**Key Features**:
- VO2max-based pace zone calculation
- Interval sessions (e.g. 6x800m at 5K pace)
- Threshold/tempo workouts with specific paces
- Fartlek and progression runs
- Speed work frequency based on experience level and goal

**Expected Impact**: Medium-High (differentiator for experienced runners)

**Effort**: Large (planner logic overhaul for speed sessions, VO2max intervals, threshold work)

**Next Step**: Research pace-based training plan generation; consider integrating VO2max data for pace zones

---

## 🟡 Medium Priority

### 3. Non-Negotiable Workouts / Plan Adaptation

**Status**: Ready to plan

**Source**: User feedback (2026-02-20)

**Description**: Allow users to mark certain workouts as non-negotiable (e.g. "I always run with my club on Wednesdays") and have the plan adapt around them.

**Why It Matters**:
- Real runners have fixed commitments; plans that ignore these feel generic
- User feedback: "It would be good to be able to adapt it with non-negotiable workouts that are already in the plan."

**Expected Impact**: Medium (improves plan adherence and user satisfaction)

**Effort**: Large (new data model for fixed workouts + planner adaptation logic)

**Next Step**: Design UX for marking fixed workout slots; determine how planner redistributes remaining volume

---

### 4. Strava Integration Retirement

**Status**: Retired by product decision. Do not add Strava sign-in, sync, or marketing claims. Garmin Connect remains the supported web integration; Apple Health backend work remains separate.

---

### 5. Social Proof Numbers

**Status**: Waiting for sufficient user base

**Description**: Display active user count, total plans generated, or other social proof metrics on landing page.

**Why It Matters**:
- Builds trust through "wisdom of the crowd"
- Most effective when numbers are significant (500+ users)

**Dependencies**: Sufficient user base to make numbers impressive

**Expected Impact**: Low-Medium (5-10% trust increase)

---

### 6. Testimonials Section

**Status**: Waiting for real user testimonials

**Description**: Add authentic user success stories with photos, names, and specific results.

**Dependencies**: Collect 5-10 real user testimonials with permission

**Expected Impact**: Medium (15-20% trust increase)

---

## 🟢 Low Priority / Future Ideas

### 8. Interactive Email Preview
Upgrade static email preview on landing page to show multiple scenarios (beginner/marathon/recovery).

### 9. A/B Testing Framework
Infrastructure for testing headlines, CTAs, layout. Needs 500+ weekly visitors to be useful.

### 10. Video Demo
30-60 second explainer video for landing page. Needs video production.

### 11. FAQ Expansion
Current FAQ has 7 questions. Expand based on actual user questions.

### 12. Decision Log
Create `/docs/DECISIONS.md` to record non-obvious architectural choices.

---

## 🛠 Technical Debt

### Webpack Cache Warnings
- **Issue**: "Serializing big strings (102kiB) impacts deserialization performance"
- **Priority**: Low (dev server only)

### TypeScript Types for Supabase
- **Issue**: Some operations require `as any` casting
- **Fix**: Regenerate Supabase types from schema
- **Priority**: Low

### Apple OAuth Secret Rotation
- **Issue**: Apple client secret JWT expires every 6 months
- **Current expiry**: 2026-11-19
- **Fix**: Run `npx tsx scripts/generate-apple-secret.ts` and update Supabase
- **Priority**: Set calendar reminder

---

## ✅ Completed Items

See `docs/COMPLETED_WORK.md` for details.

- ✅ iOS Mobile API Backend (2026-05-21) — 14 endpoints: auth, onboarding, apple-health ingestion, today/plan/insights/progress, feedback. All deployed + smoke-tested.
- ✅ iOS App Scaffold (2026-05-21) — SwiftUI app in `RunPlan-iOS/` repo with all screens, mock data, HealthKit abstraction
- ✅ Training Insights / Physiological Feedback (2026-05-20) — pace trends, compliance, recovery, sleep insights in weekly emails
- ✅ Social Auth — Google OAuth (2026-05-20)
- ✅ Social Auth — Apple Sign In (2026-05-20)
- ✅ Email deduplication — prevent duplicate sends on cron retries (2026-05-20)
- ✅ Stale data resync email — notify users when platform data is >14 days old (2026-05-20)
- ✅ Garmin OAuth 2.0 migration (2026-03-03)
- ✅ Mobile UX Audit & Fixes (2026-03-03)
- ✅ Don't Report Resting HR for Strava-Only Users (2026-03-03)
- ✅ Run Frequency Support (2026-03-03)
- ✅ Return from Injury Goal (2026-03-03)
- ✅ Update Homepage for Non-Race Runners (2026-03-03)
- ✅ Sample Week Comparison (2026-02-06)
- ✅ Ultra Marathon Distance Display (2026-02-20)
- ✅ "Get Faster" Fitness Goal (2026-02-20)
- ✅ Custom Race Distance & Race Name (2026-02-20)
- ✅ Dual Unit Display (2026-02-20)
- ✅ Configurable Taper (2026-02-20)
- ✅ Health Snapshot Empty States (2026-02-20)
- ✅ Next.js Config Warning fix (2026-03-03)

