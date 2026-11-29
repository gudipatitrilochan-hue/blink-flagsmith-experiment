# Blink

A 10-second reaction-time game that runs a three-arm A/B/C test with **Flagsmith Experimentation**.

The screen turns green, you tap, and a speedometer gauge sweeps to your time. What you see under the gauge depends on your variant.

| Variant | Flag value | What's different after the first round |
|---|---|---|
| A (control) | `control` | Your time only |
| B | `rank` | "You beat 87% of players · Top 10% is under 216 ms" |
| C | `challenge` | The share button becomes a glowing **Challenge a friend** link that carries your score (`?c=223`) |

**Hypothesis:** showing players where they rank (B), or giving them someone to beat (C), makes more of them play a second round than the time alone (A).

**Primary metric:** `second_attempt`, a click on "Try again" after the first result. It fires within about 10 seconds, so four days is enough.

## Files

| File | What it does |
|---|---|
| `index.html`, `assets/game.js`, `assets/app.css` | The game |
| `assets/experiment.js` | Flagsmith assignment, exposure and events, mirrored to `/api/track` |
| `assets/config.js` | **Paste your Flagsmith key here** |
| `assets/percentile.js` | "You beat X%" (reference curve, then real Blink data after 300 real plays) |
| `results.html` | Live results: rates, 95% intervals, chance to beat control, split check, real vs simulated |
| `sim.html`, `assets/sim.js` | Traffic simulator (each bot is a real Flagsmith identity with `source=sim`) |
| `netlify/functions/track.mjs`, `stats.mjs` | Tiny event counter for the live results page (Netlify Blobs) |

## 1. Set up Flagsmith (about 10 minutes)

1. Sign up at flagsmith.com and create a project, e.g. **Blink**. Use its **Production** environment.
2. Experimentation needs a **connected warehouse**. In the environment's Experimentation settings, choose the **managed Flagsmith warehouse** (the simplest option). Without it, events are rejected.
3. Create a feature flag:
   - Name: `benchmark` (exact).
   - Turn it **on** (enabled). Exposures are only recorded for enabled flags.
   - Value: `control`. This is the control.
   - Add two **multivariate** variations with values `rank` and `challenge`. Give each a **label** (e.g. `rank`, `challenge`); exposures are attributed by label.
4. Create metrics (Metrics → Create Metric). The event names must match exactly:

   | Name | Event name | Measure | Direction |
   |---|---|---|---|
   | Played again | `second_attempt` | Occurrence | Higher is better |
   | Shared | `share_click` | Occurrence | Higher is better |
   | First reaction time | `first_play_completed` | Mean | Informational |

5. Create the experiment:
   - Name: *Blink: rank vs challenge*
   - Hypothesis: copy from above
   - Flag: `benchmark`
   - Primary metric: **Played again** (`second_attempt`), expected to increase
   - Rollout: 100%, **Split evenly**
   - Start it.
6. Copy the environment's **client-side key** (Settings → Keys). Paste it into `assets/config.js`:

   ```js
   export const FLAGSMITH_ENV_KEY = "your-client-side-key";
   ```

   Client-side keys are meant to be public, so it's fine in the browser.

Without a key, Blink runs in **local mode**: variants are assigned in the browser and only the live results page counts events. Use that for testing, not for the real experiment.

## 2. Run locally

```bash
cd ~/Downloads/blink && npm install && netlify dev
```

Open http://localhost:8888. The simulator is at `/sim.html` and the results at `/results.html`.

## 3. Deploy

```bash
cd ~/Downloads/blink && netlify deploy --prod
```

The first run asks you to create or link a Netlify site. Netlify Blobs (the event counter) works automatically on deployed sites.

## 4. Run the experiment (Thursday → Sunday)

- **Share the link early.** Use "Bet you can't beat 200 ms" in class groups, WhatsApp, Instagram stories, and a QR code on a slide.
- **Simulated traffic:** open `/sim.html` on the deployed site. Run batches spread across the days, for example 300 visitors at 2 s apart, a few times a day. Events older than 10 days are rejected, so don't backfill.
- **Check the split** on `/results.html` once a day. If it shows a *sample ratio mismatch*, stop and fix the cause before trusting anything.
- **Stop on Sunday at 18:00** as pre-registered. In Flagsmith, click **End Experiment**. That freezes the results.

## The simulator's invented behaviour

These rates are made up. They are the "ground truth" the experiment should recover, so you can show that the pipeline measures correctly.

| | A control | B rank | C challenge |
|---|---|---|---|
| Plays again | 40% | 36% to 50% (higher for faster players) | 44% |
| Shares | 3% | 5% | 11% |

90% of bots finish a first round. In C, 45% of shared challenges bring a friend, who becomes a new bot visitor tagged `ref=challenge`.

Report **real players and simulated players separately**. Real traffic is the actual finding; simulated traffic shows the setup works at scale.

## What to present on Sunday

1. The hypothesis and plan, written before the data came in (on the results page).
2. The Flagsmith results screen: exposures, lift, chance to be best, 95% credible interval.
3. Real players (the actual finding) vs simulated (the pipeline check), side by side.
4. The split check passed (or what you did when it didn't).
5. The segment finding: does ranking help fast players more than slow ones?
6. Viral loop: friends brought in per challenge player.
7. Decision and what you'd test next.

## Notes

- Exposure is recorded when the first result screen appears, not on page load, because that is where variants differ. Visitors who leave before finishing a round aren't in the test, in every variant equally.
- Each visitor gets a random anonymous ID stored in their browser, so they always see the same variant.
- `/sim.html` is public on the deployed site. Traffic it creates is always tagged `source=sim`.
- The live results page (`/api/track`) has no login, so someone determined could post fake events to it. Treat it as a convenient mirror; **Flagsmith's results are the official numbers**.
- Decide the finding on **real players only**. Flagsmith mixes real and simulated identities in one experiment; if it lets you filter by the `source` trait, use `source = real`, otherwise rely on the real-only view of the live results page.
- If Flagsmith can't be reached (blocked CDN, outage, 3.5 s timeout), visitors see control and nothing is recorded, so a failure can never put the same person in two arms.
- Taps faster than 100 ms count as a guess (false start), not a result.
