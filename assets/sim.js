// Traffic simulator. Each simulated visitor is a fresh Flagsmith identity
// (trait source=sim), gets its variant from Flagsmith exactly like a real player,
// and sends the same events. Behaviour rates below are INVENTED; they are the
// "ground truth" the experiment should recover. Real players are reported separately.
import { FLAGSMITH_ENV_KEY, FLAG_NAME, EVENTS } from "./config.js";
import { newId, mirror, loadSdk, hashToVariant, normalise } from "./experiment.js";
import { sampleReaction, referenceBeat } from "./percentile.js";

const API = "https://edge.api.flagsmith.com/api/v1/";

// ---- invented behaviour model ----
export const MODEL = {
  finishFirstRound: 0.9,
  secondAttempt: {
    control: () => 0.40,
    // ranking helps more when the news is good: 0.36 at the bottom, 0.50 at the top
    rank: (beat) => 0.36 + 0.14 * (beat / 100),
    challenge: () => 0.44,
  },
  share: { control: 0.03, rank: 0.05, challenge: 0.11 },
  friendOpensChallenge: 0.45,
  mobileShare: 0.7,
};

let fs = null; // one shared SDK instance, used only to send events
async function events() {
  if (!FLAGSMITH_ENV_KEY) return null;
  if (fs) return fs;
  const { createFlagsmithInstance } = await loadSdk();
  fs = createFlagsmithInstance();
  await fs.init({ environmentID: FLAGSMITH_ENV_KEY, enableEvents: true, cacheFlags: false, enableAnalytics: false });
  return fs;
}

async function assign(id, traits) {
  if (!FLAGSMITH_ENV_KEY) return { variant: hashToVariant(id), enrolled: true, flag: null };
  const res = await fetch(API + "identities/", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Environment-Key": FLAGSMITH_ENV_KEY },
    body: JSON.stringify({
      identifier: id,
      traits: Object.entries(traits).map(([trait_key, trait_value]) => ({ trait_key, trait_value })),
    }),
  });
  if (!res.ok) throw new Error(`Flagsmith identities ${res.status}`);
  const data = await res.json();
  const f = (data.flags || []).find((x) => x.feature?.name === FLAG_NAME);
  const exp = f?.metadata?.experiment;
  return {
    variant: f ? normalise({ enabled: f.enabled, value: f.feature_state_value }) : "control",
    enrolled: !!(f && f.enabled && exp?.in_experiment),
    flag: f ? { variant: f.variant, experimentId: exp?.id } : null,
  };
}

/** Run one simulated visitor. Returns a summary, plus a friend to spawn (or null). */
export async function visit({ ref = "direct", friendMs = null } = {}) {
  const id = newId("sim");
  const device = Math.random() < MODEL.mobileShare ? "mobile" : "desktop";
  const traits = { source: "sim", device, ref };
  const a = await assign(id, traits);
  const out = { id, variant: a.variant, enrolled: a.enrolled, ref, played: false, again: false, shared: false, friend: null };
  if (!a.enrolled) return out;

  const sdk = await events();
  const send = (event, value) => {
    if (sdk) sdk.trackEvent(event, { identifier: id, traits, ...(value !== undefined ? { value } : {}) });
    mirror({ event, id, variant: a.variant, source: "sim", mode: sdk ? "flagsmith" : "local", value });
  };

  if (ref === "challenge") send(EVENTS.challengeVisit, friendMs);
  if (Math.random() > MODEL.finishFirstRound) return out; // bounced before first result

  const ms = sampleReaction();
  out.played = true; out.ms = ms;
  if (sdk && a.flag) {
    sdk.trackExposureEvent(FLAG_NAME, { identifier: id, traits, value: a.flag.variant ?? a.variant, metadata: { experiment_id: a.flag.experimentId } });
  }
  mirror({ event: "exposure", id, variant: a.variant, source: "sim", mode: sdk ? "flagsmith" : "local" });
  send(EVENTS.firstPlay, ms);

  const pAgain = MODEL.secondAttempt[a.variant](referenceBeat(ms));
  if (Math.random() < pAgain) { out.again = true; send(EVENTS.secondAttempt); }
  if (Math.random() < MODEL.share[a.variant]) {
    out.shared = true; send(EVENTS.shareClick);
    if (a.variant === "challenge" && Math.random() < MODEL.friendOpensChallenge) out.friend = { ref: "challenge", friendMs: ms };
  }
  return out;
}

export async function flushAll() { if (fs) { try { await fs.flushEvents(); } catch {} } }
export const mode = () => (FLAGSMITH_ENV_KEY ? "flagsmith" : "local");
