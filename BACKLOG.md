# RunPlan.fun Product Backlog

This file tracks ideas and features discussed but not yet implemented. Items are organized by priority tier and include context to help decide what to work on next.

Last Updated: 2026-05-20

---

## 🔴 High Priority

### 1. Training Insights / Physiological Feedback

**Status**: Ready to plan

**Source**: User feedback (2026-02-20)

**Description**: Provide feedback on current fitness, compliance with plan, and physiological insights. Users want to understand how to modulate effort based on what's actually happening physiologically — not just follow a static plan.

**Why It Matters**:
- This is the core value proposition — adaptive coaching based on real data
- Currently plans are generated but don't deeply analyze actual vs. prescribed training
- User feedback: "I never follow a plan 100%... but I'm keen to gain insights on how to modulate my effort based on what's actually happening to me physiologically."

**Key Features**:
- Track actual training vs planned (compliance analysis)
- Weekly compliance insights in emails and dashboard
- Trend analysis for pace, HR, and effort over time
- Physiological feedback: "Your easy pace has improved 15s/mi over 4 weeks"
- Flag mismatches: "You ran your easy runs too fast this week"

**Expected Impact**: High (core differentiator, directly addresses user retention)

**Effort**: Large (compliance tracking, actual vs planned analysis, trend insights)

**Next Step**: Track actual training vs planned; generate weekly compliance insights; add trend analysis for pace/HR/effort

---

### 2. iOS App with Apple Health / HealthKit Integration

**Status**: Idea / prototype candidate

**Source**: User idea (2026-05-20)

**Description**: Build a minimal iPhone native app that connects to Apple Health (HealthKit) to pull workout, HR, sleep, resting HR, HRV, and other health data — then syncs normalized data to RunPlan.fun. Most useful Apple Watch data ends up in Apple Health on the iPhone anyway, so this unlocks the Apple Watch user base without needing a watchOS app.

**Why It Matters**:
- Apple Watch is the most popular fitness wearable — opens a huge new user segment
- HealthKit provides workouts, distance, HR, calories, sleep, resting HR, HRV
- No Garmin/Strava account needed — reduces signup friction for Apple-only users
- Apple Sign In is now configured (required for App Store)

**Design Principles**:
- Keep it minimal — the app is primarily a data bridge, not a full training platform
- Consider embedding the existing web dashboard via WebView for plan/insights display
- Avoid duplicating backend logic in native code
- Normalize HealthKit data to match existing `AllPlatformData` interface

**Key HealthKit Data Available**:
- `HKWorkoutType` — workouts with distance, duration, HR zones
- `HKQuantityType.restingHeartRate` — resting HR
- `HKQuantityType.heartRateVariabilitySDNN` — HRV
- `HKCategoryType.sleepAnalysis` — sleep stages and duration
- `HKQuantityType.stepCount` — daily steps
- `HKQuantityType.vo2Max` — estimated VO2 max

**Expected Impact**: High (unlocks Apple Watch users, largest wearable market segment)

**Effort**: Large (new native app, HealthKit permissions, data sync API, App Store submission)

**Next Step**: Prototype a minimal Swift/SwiftUI app that requests HealthKit permissions, pulls last 7 days of workouts + sleep, and POSTs to a new `/api/healthkit-sync` endpoint

**MVP Spec (Minimal Viable App)**:

1. **Today Tab**
   - Today's planned workout
   - Simple "Do / Modify / Skip" recommendation
   - Last workout recap
   - "You're on track / take it easy" coach note

2. **Apple Health Connection**
   - Import Apple Watch workouts
   - Show last synced workout
   - Show which Health permissions are enabled/missing

3. **Weekly Coach Note**
   - "What happened last week"
   - "What changed in your plan"
   - "One thing to watch"

4. **Plan View**
   - 7-day schedule
   - Tap a workout to see purpose, duration, and effort

5. **Post-Workout Feedback**
   - RPE (rate of perceived exertion)
   - "How did this feel?"
   - Optional fatigue/soreness note

---

### 3. Add Speed Work / Pace-Specific Workouts to Plans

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

### 4. Non-Negotiable Workouts / Plan Adaptation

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

### 5. Additional OAuth Providers (Strava Sign-In)

**Status**: Ready to implement (Apple + Google now live)

**Description**: Add Strava OAuth for signup/login. Users already have Strava accounts, so this reduces friction further.

**Why It Matters**:
- Running-specific — users likely already have a Strava account
- Same pattern as Google/Apple (one Supabase call)

**Expected Impact**: Low-Medium (3-5% additional conversions, but high relevance for target audience)

**Effort**: Small (same `signInWithOAuth` pattern, Strava already configured for data sync)

---

### 6. Social Proof Numbers

**Status**: Waiting for sufficient user base

**Description**: Display active user count, total plans generated, or other social proof metrics on landing page.

**Why It Matters**:
- Builds trust through "wisdom of the crowd"
- Most effective when numbers are significant (500+ users)

**Dependencies**: Sufficient user base to make numbers impressive

**Expected Impact**: Low-Medium (5-10% trust increase)

---

### 7. Testimonials Section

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

