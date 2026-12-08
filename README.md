# RunPlan

**Turn running data into a clear plan for the week ahead.**

RunPlan helps recreational runners decide what to do next, not just review what they have already done. It combines their goals, recent training, and available Garmin recovery data into a personalized weekly plan delivered by email.

**Live product: [runplan.fun](https://runplan.fun)**

## The problem

Runners have plenty of data but still face practical questions: How much should I run this week? Should I push harder or take it easier? Does this plan fit where I am today?

Static training schedules cannot account for every runner's recent activity and recovery. Wearable dashboards provide more information, but interpreting that information is another task. RunPlan aims to close the gap between tracking a run and knowing how to train next.

## Who it is for

Recreational runners who use Garmin and want practical guidance without managing another daily app. Goals include preparing for a 5K through a marathon, building mileage, maintaining fitness, or returning to a running routine.

## The experience

1. **Set a goal.** Choose a running objective, share current training habits, and set preferences.
2. **Connect Garmin.** Bring recent workouts and available recovery measurements into the planning experience.
3. **Get a weekly plan.** Receive a day-by-day schedule on a preferred email day, with personalized adjustments at the top.
4. **Understand and revisit it.** See why the plan changed, review the same weekly plan on the dashboard, and check how recent the underlying data is.

The intended outcome is simple: less time interpreting charts and more confidence about the next week of running.

## See the experience

These excerpts show the real product using fictional runner data, not a customer's account.

### Weekly email

Personalized changes come first, followed by training context and a day-by-day plan.

![Sample weekly email with runner-specific adjustments, a training recap, recovery context, and the start of the weekly schedule. All data is fictional.](docs/images/runplan-weekly-email.png)

### Dashboard

Review weekly volume, adjust training intensity, and understand the recovery signals behind the plan.

![Sample dashboard plan view showing weekly mileage, intensity controls, recovery measurements, personalized adjustments, and workouts. All data is fictional.](docs/images/runplan-dashboard.png)

## Product decisions and intended outcomes

| Decision | Why it matters for the runner |
| --- | --- |
| **Email-first delivery** | Bring the plan into an existing routine rather than require another daily app habit. |
| **Goals grounded in recent training** | Start with the runner's actual activity, not just the distance they hope to race. |
| **Recovery-aware adjustments** | Consider available sleep, resting heart rate, and other recovery signals when adjusting training. Missing measurements are identified rather than treated as normal readings. |
| **Personalization before generic advice** | Lead with changes specific to the runner and leave out generic advice so the email focuses on what matters this week. |
| **Visible data freshness** | Show measurement dates and important limitations, with detailed sync information available on the dashboard. A connected account alone is not proof of current data. |
| **Reliability before expansion** | Prioritize trustworthy plans and predictable delivery over adding more integrations or features. |

## Learning through iteration

Recent improvements came from examining the experience end to end, not just whether an individual feature worked:

- **An email can arrive successfully and still disappoint.** Data freshness and consistency between the email and dashboard matter as much as delivery itself.
- **More content is not necessarily more value.** Detailed sync diagnostics moved to the dashboard, while the email became shorter and led with personalized changes.
- **Recovery guidance needs accurate inputs and careful language.** Reported resting heart rate is distinguished from estimates, and missing-data notices no longer assume the runner failed to wear their device.
- **Basic account access is part of the product.** Password recovery removes a barrier to returning and managing a plan.

These changes emphasize a core product principle: earn trust in the weekly experience before broadening the offering.

## What success looks like

The product's success criteria center on user outcomes:

- **Activation:** A runner connects Garmin, sets a goal, and reaches a useful first plan.
- **Trust:** The runner can understand the recommendations and see whether the supporting data is current or incomplete.
- **Consistency:** Weekly plans arrive predictably and agree across email and the dashboard.
- **Ongoing value:** Runners continue using the plans because they help make training decisions, not simply because an email was opened.

Usage measurement records when a plan is actually shown and when loading fails. Alongside onboarding milestones, this supports measuring first observed plan success and return visits over time, rather than treating email opens as evidence of usefulness.

## Explore RunPlan

Visit **[runplan.fun](https://runplan.fun)** to explore the product and see a sample weekly plan.

For development guidelines and implementation context, see [AGENTS.md](AGENTS.md).
