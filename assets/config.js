// Blink configuration.
// Paste your Flagsmith CLIENT-SIDE environment key below. It is safe to publish:
// client-side keys are designed to live in browser code.
// Leave it empty to run in "local" mode (variants assigned in the browser, no Flagsmith).
export const FLAGSMITH_ENV_KEY = "";

// The multivariate flag that drives the experiment.
// Control value: "control". Variations: "rank" and "challenge".
export const FLAG_NAME = "benchmark";

// Exact event names. These must match the metric event names in Flagsmith.
export const EVENTS = {
  firstPlay: "first_play_completed",
  secondAttempt: "second_attempt",
  shareClick: "share_click",
  challengeVisit: "challenge_visit",
};

// Once this many real first-play times are collected, variant B ("rank")
// switches from the reference formula to percentiles from real Blink players.
export const REAL_PERCENTILE_MIN = 300;
