// GET /api/stats[?times=1]
// Returns unique-visitor counts per event / variant / source, plus reaction times.
import { getStore } from "@netlify/blobs";

async function listKeys(store, prefix) {
  const keys = [];
  for await (const page of store.list({ prefix, paginate: true })) {
    for (const b of page.blobs) keys.push(b.key);
  }
  return keys;
}

export default async (req) => {
  const url = new URL(req.url);
  const store = getStore("blink-events");
  const [evKeys, tKeys] = await Promise.all([listKeys(store, "ev/"), listKeys(store, "t/")]);

  // Only count a conversion if the same visitor was exposed in the same arm,
  // mirroring Flagsmith's "events after exposure" attribution.
  const exposed = new Set();
  for (const k of evKeys) {
    const [, event, variant, source, id] = k.split("/");
    if (event === "exposure") exposed.add(`${variant}/${source}/${id}`);
  }
  const CONVERSIONS = new Set(["second_attempt", "share_click", "first_play_completed"]);

  const counts = {}; // counts[event][variant][source]
  for (const k of evKeys) {
    const [, event, variant, source, id] = k.split("/");
    if (CONVERSIONS.has(event) && !exposed.has(`${variant}/${source}/${id}`)) continue;
    counts[event] ??= {};
    counts[event][variant] ??= { real: 0, sim: 0 };
    counts[event][variant][source] = (counts[event][variant][source] || 0) + 1;
  }

  // One time per visitor (their first), even if an old client sent more.
  const firstTime = { real: new Map(), sim: new Map() };
  for (const k of tKeys) {
    const [, source, rest] = k.split("/");
    const cut = rest.lastIndexOf("_");
    const id = rest.slice(0, cut), ms = Number(rest.slice(cut + 1));
    if (Number.isFinite(ms) && firstTime[source] && !firstTime[source].has(id)) firstTime[source].set(id, ms);
  }
  const cap = (arr, n = 3000) => arr.length <= n ? arr : Array.from({ length: n }, (_, i) => arr[Math.floor((i * arr.length) / n)]);
  const times = { real: cap([...firstTime.real.values()]), sim: cap([...firstTime.sim.values()]) };

  const out = {
    updatedAt: new Date().toISOString(),
    counts,
    timeCounts: { real: firstTime.real.size, sim: firstTime.sim.size },
  };
  if (url.searchParams.get("times") === "1") out.realTimes = times.real;
  else { out.times = times; }

  return Response.json(out, { headers: { "cache-control": "public, max-age=20" } });
};
