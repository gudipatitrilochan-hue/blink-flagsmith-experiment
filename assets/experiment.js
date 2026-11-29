// Experiment layer: Flagsmith assignment + exposure + events, mirrored to /api/track
// so the live results page can show the same numbers.
import { FLAGSMITH_ENV_KEY, FLAG_NAME } from "./config.js";

export const SDK_URL = "https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.4.0/index.mjs";
export const VARIANTS = ["control", "rank", "challenge"];
const INIT_TIMEOUT_MS = 3500;

export function newId(prefix = "u") {
  const rnd = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${rnd}`;
}

export function hashToVariant(id) {
  // Deterministic local assignment, used ONLY when no Flagsmith key is configured.
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return VARIANTS[(h >>> 0) % VARIANTS.length];
}

export function normalise(flag) {
  // A disabled flag means "experiment off": everyone sees control.
  if (!flag || !flag.enabled) return "control";
  const v = String(flag.value ?? "").trim().toLowerCase();
  return VARIANTS.includes(v) ? v : "control";
}

export function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

// Lazy SDK load: a blocked or slow CDN must never stop the game from starting.
let sdkModule = null;
export async function loadSdk() {
  if (!sdkModule) sdkModule = await withTimeout(import(SDK_URL), INIT_TIMEOUT_MS);
  return sdkModule;
}

// Mirror an event to our own counter. Never throws; analytics must not break the game.
// keepalive lets the request finish even if the page is closing.
export function mirror(payload) {
  try {
    return fetch("/api/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch { return Promise.resolve(); }
}

/**
 * One visitor's experiment session.
 * mode: "flagsmith" (assigned by Flagsmith), "local" (no key configured),
 *       "off" (Flagsmith failed: show control, record nothing).
 */
export class Experiment {
  constructor({ id, source = "real", traits = {} }) {
    this.id = id;
    this.source = source;
    this.traits = { source, ...traits };
    this.mode = FLAGSMITH_ENV_KEY ? "flagsmith" : "local";
    this.variant = "control";
    this.flag = null;
    this.exposed = false;
    this.fs = null;
  }

  async init() {
    if (this.mode === "local") {
      this.variant = hashToVariant(this.id);
      return this.variant;
    }
    try {
      const { createFlagsmithInstance } = await loadSdk();
      const fs = createFlagsmithInstance();
      await withTimeout(fs.init({
        environmentID: FLAGSMITH_ENV_KEY,
        identity: this.id,
        traits: this.traits,
        enableEvents: true,
        cacheFlags: false,
        enableAnalytics: false,
      }), INIT_TIMEOUT_MS);
      this.fs = fs;
      // Read without recording exposure; exposure is recorded when the variant
      // actually differs on screen (the first result screen).
      this.flag = fs.getAllFlags()[FLAG_NAME] || null;
      this.variant = normalise(this.flag);
    } catch (err) {
      // Never guess a variant: a guessed arm could differ from what Flagsmith
      // assigned this visitor before, and would pollute both data sets.
      console.warn("[blink] Flagsmith unavailable; showing control and recording nothing", err);
      this.mode = "off";
      this.variant = "control";
      this.fs = null;
    }
    return this.variant;
  }

  get enrolled() {
    if (this.mode === "local") return true;
    if (this.mode === "off") return false;
    return !!(this.flag?.enabled && this.flag?.experiment?.inExperiment);
  }

  /** Call once, when the first result screen (where variants differ) is shown. */
  expose() {
    if (this.exposed || !this.enrolled) return;
    this.exposed = true;
    if (this.fs) {
      // Same payload the SDK's getExperimentFlag() sends, just deferred to display time.
      this.fs.trackExposureEvent(FLAG_NAME, {
        value: this.flag.variant ?? this.variant,
        metadata: { experiment_id: this.flag.experiment.id },
      });
    }
    mirror({ event: "exposure", id: this.id, variant: this.variant, source: this.source, mode: this.mode });
  }

  /** Track a metric event in Flagsmith and mirror it (enrolled visitors only). */
  track(event, { value } = {}) {
    if (!this.enrolled) return;
    if (this.fs) {
      try { this.fs.trackEvent(event, value === undefined ? undefined : { value }); } catch (e) { console.warn(e); }
    }
    mirror({ event, id: this.id, variant: this.variant, source: this.source, mode: this.mode, value });
  }

  async flush() {
    if (this.fs) { try { await this.fs.flushEvents(); } catch {} }
  }
}
