// POST /api/track  { event, id, variant, source, mode, value? }
// Each event is stored once per visitor (key includes the visitor id), so counts
// are "unique visitors who did X", matching Flagsmith's Occurrence metrics.
import { getStore } from "@netlify/blobs";

const EVENTS = new Set(["exposure", "first_play_completed", "second_attempt", "share_click", "challenge_visit"]);
const VARIANTS = new Set(["control", "rank", "challenge"]);
const SOURCES = new Set(["real", "sim"]);
const ID_RE = /^[a-z]{1,4}-[A-Za-z0-9-]{8,64}$/;

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let body;
  try { body = await req.json(); } catch { return new Response("Bad JSON", { status: 400 }); }
  const { event, id, variant, source } = body || {};
  if (!EVENTS.has(event) || !VARIANTS.has(variant) || !SOURCES.has(source) || !ID_RE.test(String(id))) {
    return new Response("Invalid event", { status: 400 });
  }
  const store = getStore("blink-events");
  const writes = [store.set(`ev/${event}/${variant}/${source}/${id}`, "1")];
  if (event === "first_play_completed") {
    const ms = Math.round(Number(body.value));
    if (ms >= 80 && ms <= 2000) writes.push(store.set(`t/${source}/${id}_${ms}`, "1"));
  }
  await Promise.all(writes);
  return new Response(null, { status: 204 });
};
