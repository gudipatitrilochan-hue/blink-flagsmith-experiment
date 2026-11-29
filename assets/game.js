import { Experiment, newId } from "./experiment.js";
import { EVENTS, REAL_PERCENTILE_MIN } from "./config.js";
import { referenceBeat, referenceTop, empiricalBeat, empiricalTop } from "./percentile.js";

const $ = (id) => document.getElementById(id);
const app = $("app"), pad = $("pad"), padTitle = $("pad-title"), padSub = $("pad-sub"), kicker = $("pad-kicker");
const resultEl = $("result"), msEl = $("ms"), verdictEl = $("verdict"), slot = $("variant-slot");
const againBtn = $("again"), shareBtn = $("share"), needle = $("needle"), arcFill = $("arc-fill");

const GAUGE_SLOW = 600, GAUGE_FAST = 100; // left edge = 600 ms, right edge = 100 ms
const ARC_LEN = Math.PI * 100;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- identity & context ----------
function storedId() {
  try {
    let id = localStorage.getItem("blink_uid");
    if (!id) { id = newId("u"); localStorage.setItem("blink_uid", id); }
    return id;
  } catch { return newId("u"); }
}
function storedBest() { try { return Number(localStorage.getItem("blink_best")) || null; } catch { return null; } }
function saveBest(ms) { try { localStorage.setItem("blink_best", String(ms)); } catch {} }

const params = new URLSearchParams(location.search);
const friendMs = (() => { const c = Number(params.get("c")); return c >= 100 && c <= 2000 ? Math.round(c) : null; })();
const sharerTag = (params.get("s") || "").replace(/[^a-z0-9]/gi, "").slice(0, 8);
const MIN_HUMAN_MS = 100; // faster than this is a guess, not a reaction
const GUARD_MS = 400;     // ignore button taps this soon after the result appears
const device = matchMedia("(pointer: coarse)").matches ? "mobile" : "desktop";

const uid = storedId();
const tagOf = (id) => id.replace(/[^a-z0-9]/gi, "").slice(1, 9); // short, non-reversible-enough tag for share links
function firstPlayDone() { try { return localStorage.getItem("blink_first_done") === uid; } catch { return false; } }
function markFirstPlayDone() { try { localStorage.setItem("blink_first_done", uid); } catch {} }
function onceEver(key) { try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, "1"); return true; } catch { return true; } }

const exp = new Experiment({
  id: uid,
  source: "real",
  traits: { device, ref: friendMs ? "challenge" : "direct" },
});

// ---------- state ----------
let state = "loading";
let timer = null, goAt = 0;
let rounds = 0;            // completed valid rounds this session
let sawResult = false;     // has the visitor seen a result screen this session
let roundId = 0;           // bumps every round; stale animations check it
let resultShownAt = 0;
let trackedSecond = false, trackedShare = false;
let best = storedBest();
let lastMs = null;
let realTimes = null;      // sorted real first-play times, when enough exist
const history = [];        // this session's round times

function setState(s) { state = s; app.dataset.state = s; }

function showBest() {
  if (!best) return;
  $("best").hidden = false;
  $("best-ms").textContent = best;
}

// ---------- gauge ----------
(function drawTicks() {
  const g = $("ticks");
  const ns = "http://www.w3.org/2000/svg";
  for (let ms = GAUGE_SLOW - 25; ms > GAUGE_FAST; ms -= 25) {
    if (ms % 100 === 0) continue;
    const p = (GAUGE_SLOW - ms) / (GAUGE_SLOW - GAUGE_FAST), a = Math.PI - p * Math.PI;
    const l = document.createElementNS(ns, "line");
    l.setAttribute("class", "minor");
    l.setAttribute("x1", 120 + Math.cos(a) * 84); l.setAttribute("y1", 125 - Math.sin(a) * 84);
    l.setAttribute("x2", 120 + Math.cos(a) * 80); l.setAttribute("y2", 125 - Math.sin(a) * 80);
    g.append(l);
  }
  for (let ms = GAUGE_SLOW; ms >= GAUGE_FAST; ms -= 100) {
    const p = (GAUGE_SLOW - ms) / (GAUGE_SLOW - GAUGE_FAST);
    const a = Math.PI - p * Math.PI;
    const cx = 120, cy = 125;
    const x1 = cx + Math.cos(a) * 84, y1 = cy - Math.sin(a) * 84;
    const x2 = cx + Math.cos(a) * 76, y2 = cy - Math.sin(a) * 76;
    const tx = cx + Math.cos(a) * 64, ty = cy - Math.sin(a) * 64 + 3;
    const l = document.createElementNS(ns, "line");
    l.setAttribute("x1", x1); l.setAttribute("y1", y1); l.setAttribute("x2", x2); l.setAttribute("y2", y2);
    const t = document.createElementNS(ns, "text");
    t.setAttribute("x", tx); t.setAttribute("y", ty); t.textContent = ms;
    g.append(l, t);
  }
})();

function gaugeP(ms) {
  const c = Math.min(GAUGE_SLOW, Math.max(GAUGE_FAST, ms));
  return (GAUGE_SLOW - c) / (GAUGE_SLOW - GAUGE_FAST);
}

function setGauge(p, ms) {
  needle.style.transform = `rotate(${-90 + p * 180}deg)`;
  arcFill.style.strokeDasharray = `${ARC_LEN}`;
  arcFill.style.strokeDashoffset = `${ARC_LEN * (1 - p)}`;
  msEl.textContent = Math.round(ms);
}

function animateGauge(target, myRound) {
  const dur = reduceMotion ? 1 : 1100;
  const start = performance.now();
  const pEnd = gaugeP(target);
  const ease = (t) => 1 - Math.pow(1 - t, 4); // ease-out quart, slight overshoot below
  return new Promise((done) => {
    function frame(now) {
      if (myRound !== undefined && myRound !== roundId) return done();
      const t = Math.min(1, (now - start) / dur);
      const e = ease(t);
      // needle wobble at the end, like a real dial settling
      const wobble = t < 1 ? Math.sin(t * Math.PI * 3) * (1 - t) * 0.04 : 0;
      const p = Math.min(1, Math.max(0, pEnd * e + wobble));
      const shownMs = GAUGE_SLOW + (target - GAUGE_SLOW) * e;
      setGauge(p, t === 1 ? target : Math.max(target, shownMs));
      if (t < 1) requestAnimationFrame(frame); else done();
    }
    requestAnimationFrame(frame);
  });
}

function verdictFor(ms) {
  if (ms < 180) return "Inhuman. Are you a cat?";
  if (ms < 220) return "Lightning fast.";
  if (ms < 260) return "Sharp reflexes.";
  if (ms < 310) return "Solid. Right around average.";
  if (ms < 400) return "Warming up. Go again.";
  return "Sleepy fingers. One more?";
}

// ---------- variant slot (the ONLY thing that differs between arms) ----------
function renderVariant(ms) {
  slot.innerHTML = "";
  shareBtn.className = "btn ghost";
  shareBtn.textContent = "Share score";

  if (exp.variant === "rank") {
    const useReal = realTimes && realTimes.length >= REAL_PERCENTILE_MIN;
    const beat = useReal ? empiricalBeat(ms, realTimes) : referenceBeat(ms);
    const top10 = useReal ? empiricalTop(10, realTimes) : referenceTop(10);
    slot.innerHTML = `
      <div class="rank">
        <div class="rank-head"><div class="rank-big">You beat <b>${beat}%</b> of players</div></div>
        <div class="rank-bar"><span></span></div>
        <div class="rank-foot">Top 10% is under <b>${top10} ms</b>${useReal ? " · from real Blink players" : ""}</div>
      </div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const bar = slot.querySelector(".rank-bar span"); if (bar) bar.style.width = `${beat}%`;
    }));
  } else if (exp.variant === "challenge") {
    shareBtn.className = "btn challenge";
    shareBtn.textContent = "Challenge a friend";
  }
}

// ---------- round flow ----------
function toIdle() {
  setState("idle");
  resultEl.hidden = true;
  pad.hidden = false;
  kicker.textContent = "Reaction test";
  padTitle.textContent = rounds ? "Go again" : "How fast are you?";
  padSub.textContent = "Tap anywhere to start. Wait for green, then tap as fast as you can.";
}

function startRound() {
  clearTimeout(timer);
  roundId += 1;
  clearConfetti();
  setState("waiting");
  resultEl.hidden = true;
  pad.hidden = false;
  $("round-no").textContent = rounds + 1;
  kicker.textContent = `Round ${rounds + 1}`;
  padTitle.textContent = "Wait for green…";
  padSub.textContent = "Don't tap yet";
  const delay = 1400 + Math.random() * 2600;
  timer = setTimeout(() => {
    setState("go");
    padTitle.textContent = "TAP!";
    kicker.textContent = "Now";
    padSub.textContent = "";
    // timestamp the frame on which green is actually painted
    goAt = performance.now();
    requestAnimationFrame((ts) => { goAt = ts; });
  }, delay);
}

function falseStart(title = "Too soon!", sub = "Tap to try again") {
  clearTimeout(timer);
  setState("early");
  kicker.textContent = "False start";
  padTitle.textContent = title;
  padSub.textContent = sub;
  if (navigator.vibrate) navigator.vibrate(60);
}

async function finishRound(ms) {
  const myRound = roundId;
  rounds += 1;
  lastMs = ms;
  const firstEver = !sawResult;
  if (!best || ms < best) { best = ms; saveBest(ms); }
  showBest();

  setState("result");
  pad.hidden = true;
  resultEl.hidden = false;
  resultShownAt = performance.now();
  verdictEl.textContent = "";
  verdictEl.classList.remove("show");
  setGauge(0, GAUGE_SLOW);
  history.push(ms);
  renderHistory();
  renderVariant(ms);
  renderFriend(ms);

  if (firstEver) {
    sawResult = true;
    exp.expose();                                   // variant is now on screen
    if (!firstPlayDone()) {                         // once per visitor, not per page load
      markFirstPlayDone();
      exp.track(EVENTS.firstPlay, { value: ms });
    }
    exp.flush();
  }

  await animateGauge(ms, myRound);
  if (myRound !== roundId) return;                  // player already started another round
  verdictEl.textContent = verdictFor(ms);
  verdictEl.classList.add("show");
  if (ms < 200) confetti();
}

function renderHistory() {
  const box = $("history");
  if (history.length < 2) { box.hidden = true; return; }
  box.hidden = false;
  const last = history.slice(-8);
  const max = Math.max(...last), min = Math.min(...last);
  $("history-bars").innerHTML = last.map((v, i) => {
    // faster = taller bar
    const h = 30 + (max === min ? 50 : ((max - v) / (max - min)) * 70);
    return `<div class="${i === last.length - 1 ? "last" : ""}"><i style="height:${h}%;animation-delay:${i * 40}ms"></i><small>${v}</small></div>`;
  }).join("");
  const avg = Math.round(history.reduce((a, b) => a + b, 0) / history.length);
  $("history-avg").textContent = `avg ${avg} ms`;
}

function renderFriend(ms) {
  const el = $("friend-line");
  if (!friendMs) { el.hidden = true; return; }
  el.hidden = false;
  const d = Math.abs(friendMs - ms);
  el.textContent = ms < friendMs ? `You beat your friend by ${d} ms.`
    : ms === friendMs ? "Dead heat with your friend."
    : `Your friend wins by ${d} ms. Rematch?`;
}

// ---------- input ----------
function ripple(e) {
  const r = pad.getBoundingClientRect();
  const dot = document.createElement("span");
  dot.className = "ripple";
  const x = (e.clientX ?? r.left + r.width / 2) - r.left;
  const y = (e.clientY ?? r.top + r.height / 2) - r.top;
  dot.style.left = `${x}px`; dot.style.top = `${y}px`;
  pad.appendChild(dot);
  setTimeout(() => dot.remove(), 600);
}

function onPress(e) {
  if (e.type === "keydown" && !(e.key === " " || e.key === "Enter")) return;
  if (e.type === "keydown" && e.repeat) return;
  if (e.type === "pointerdown" && e.pointerType === "mouse" && e.button !== 0) return; // ignore right/middle click
  e.preventDefault();
  // Event timestamp = when the input happened, not when this handler got to run.
  const now = e.timeStamp > 0 && Math.abs(performance.now() - e.timeStamp) < 1000 ? e.timeStamp : performance.now();
  if (state === "go") {
    const ms = Math.round(now - goAt);
    if (ms < MIN_HUMAN_MS) { falseStart("Too fast to be real", "That was a guess. Tap to try again"); return; }
    ripple(e);
    finishRound(ms);
  } else if (state === "waiting") {
    falseStart();
  } else if (state === "idle" || state === "early") {
    ripple(e);
    startRound();
  }
}
pad.addEventListener("pointerdown", onPress);
pad.addEventListener("click", (e) => e.preventDefault());
// Keyboard play works wherever focus is, except on the result buttons (they handle their own keys).
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLButtonElement && e.target !== pad) return;
  if (state === "result") {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); againBtn.click(); }
    return;
  }
  onPress(e);
});

const tooSoon = () => performance.now() - resultShownAt < GUARD_MS; // stray tap from the round itself

againBtn.addEventListener("click", () => {
  if (state !== "result" || tooSoon()) return;
  if (sawResult && !trackedSecond) {
    trackedSecond = true;
    exp.track(EVENTS.secondAttempt);                // PRIMARY METRIC
    exp.flush();
  }
  startRound();
});

shareBtn.addEventListener("click", async () => {
  if (state !== "result" || tooSoon()) return;
  if (!trackedShare) { trackedShare = true; exp.track(EVENTS.shareClick); exp.flush(); }
  const base = `${location.origin}${location.pathname}`;
  const isChallenge = exp.variant === "challenge";
  const url = isChallenge ? `${base}?c=${lastMs}&s=${tagOf(uid)}` : base;
  const text = isChallenge
    ? `I got ${lastMs} ms on Blink. Think you're faster? Beat me:`
    : `I got ${lastMs} ms on Blink. How fast are you?`;
  try {
    if (navigator.share) { await navigator.share({ title: "Blink", text, url }); return; }
  } catch (err) { if (err && err.name === "AbortError") return; }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast("Link copied. Paste it anywhere.");
  } catch {
    toast(url);
  }
});

addEventListener("pagehide", () => { exp.flush(); });

// ---------- extras ----------
let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2400);
}

let confettiRun = 0;
function clearConfetti() {
  confettiRun += 1;
  const c = $("confetti"); c.getContext("2d").clearRect(0, 0, c.width, c.height);
}
function confetti() {
  if (reduceMotion) return;
  const run = ++confettiRun;
  const c = $("confetti"), ctx = c.getContext("2d");
  const dpr = devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = ["#22e07a", "#ffb020", "#5b8cff", "#ff3b5c", "#eef1f7"];
  const parts = Array.from({ length: 120 }, () => ({
    x: innerWidth / 2, y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 12, vy: Math.random() * -11 - 3,
    s: 4 + Math.random() * 5, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const start = performance.now();
  (function tick(now) {
    if (run !== confettiRun) return;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    if (now - start < 1800) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })(start);
}

async function loadRealTimes() {
  try {
    const r = await fetch("/api/stats?times=1");
    if (!r.ok) return;
    const data = await r.json();
    if (Array.isArray(data.realTimes)) realTimes = data.realTimes.slice().sort((a, b) => a - b);
  } catch {}
}

// ---------- boot ----------
(async function boot() {
  showBest();
  if (friendMs) {
    const b = $("challenge-banner");
    b.hidden = false;
    b.innerHTML = `A friend got <b>${friendMs} ms</b>. Can you beat it?`;
  }
  await exp.init();
  app.dataset.variant = exp.variant; // handy for debugging; not visible
  if (exp.variant === "rank") loadRealTimes();     // only the rank arm needs percentiles
  // A viral visit: someone opened a challenge link that isn't their own. Count once per link.
  const ownLink = sharerTag && sharerTag === tagOf(uid);
  if (friendMs && !ownLink && onceEver(`blink_cv_${sharerTag}_${friendMs}`)) {
    exp.track(EVENTS.challengeVisit, { value: friendMs });
    exp.flush();
  }
  toIdle();
})();
