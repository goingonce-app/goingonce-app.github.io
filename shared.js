import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, APP_VERSION } from './config.js?v=10';

/* Server clock sync. Devices' clocks can be off by many seconds, which would make
   countdowns disagree. Every Supabase response carries a Date header (1 s resolution);
   each one bounds the offset, and intersecting the bounds converges to well under a second. */
let lo = -Infinity, hi = Infinity, offset = 0;
async function timedFetch(...args) {
  const sent = Date.now();
  const res = await fetch(...args);
  const got = Date.now();
  const d = Date.parse(res.headers.get('date') || '');
  if (!Number.isNaN(d)) {
    const l = d - got, h = d + 1000 - sent;
    if (Math.max(lo, l) > Math.min(hi, h)) { lo = l; hi = h; } // clock jumped: start over
    else { lo = Math.max(lo, l); hi = Math.min(hi, h); }
    offset = (lo + hi) / 2;
  }
  return res;
}
/** Current time on the database's clock, in ms. Use this, not Date.now(), for countdowns. */
export const serverNow = () => Date.now() + offset;

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: timedFetch },
});

export const MAKERS = ['AI', 'Hybrid', 'Human'];
export const MAKER_LABEL = { AI: '🤖 AI-made', Hybrid: '🤝 Hybrid', Human: '✍️ Human-made' };

export const $ = (sel, root = document) => root.querySelector(sel);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function cleanCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function getParam(name) {
  return new URLSearchParams(location.search).get(name);
}

export function setParam(name, value) {
  const u = new URL(location.href);
  if (value == null) u.searchParams.delete(name); else u.searchParams.set(name, value);
  history.replaceState(null, '', u);
}

export function randomCode(len = 4) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O — easy to read aloud
  let s = '';
  for (let i = 0; i < len; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

export function lotLetter(i) { return String(i + 1); }

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function fetchRoom(code) {
  const { data, error } = await sb.from('rooms').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  return data;
}

export async function fetchBids(code) {
  const { data, error } = await sb.from('bids').select('lot,bidder,nickname,points,updated_at').eq('room', code);
  if (error) throw error;
  return data || [];
}

export async function fetchBidders(code) {
  const { data, error } = await sb.from('bidders').select('bidder,nickname,joined_at').eq('room', code).order('joined_at');
  if (error) throw error;
  return data || [];
}

/** Total points per lot index. */
export function totalsByLot(bids, nLots) {
  const t = Array(nLots).fill(0);
  for (const b of bids) if (b.lot < nLots) t[b.lot] += b.points;
  return t;
}

/** Turn raw totals into percentage shares that sum to 100 (largest remainder). */
export function toShares(totals) {
  const sum = totals.reduce((a, b) => a + b, 0);
  if (!sum) return totals.map(() => 0);
  const raw = totals.map(t => (t / sum) * 100);
  const floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - floor[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) floor[i]++; });
  return floor;
}

export function argmax(arr) {
  let best = 0;
  arr.forEach((v, i) => { if (v > arr[best]) best = i; });
  return best;
}

/** Cheap count-up animation for big numbers. */
export function countTo(el, target, ms = 600) {
  const from = Number(el.dataset.val || 0);
  if (from === target) { el.textContent = target; return; }
  el.dataset.val = target;
  const start = performance.now();
  const step = now => {
    const p = Math.min(1, (now - start) / ms);
    el.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3)));
    if (p < 1 && el.dataset.val == target) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- media: each lot is an image or a video ---------- */

export const MAX_UPLOAD_MB = 50; // Supabase free plan per-file limit

/** A lot is a video if it says so, or if its URL ends in a video extension. */
export function isVideo(lot) {
  if (lot?.media === 'video') return true;
  if (lot?.media === 'image') return false;
  return /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(lot?.image_url || '');
}

/**
 * Markup for a lot's image or video.
 * mode 'thumb' = still frame with a ▶ badge (catalogue, setup, reveal)
 * mode 'stage' = big screen: plays with sound, loops
 * mode 'phone' = plays muted and inline, tap to unmute
 */
export function mediaHtml(lot, mode = 'thumb', cls = '') {
  const url = esc(lot.image_url);
  if (!isVideo(lot)) return `<img class="${cls}" src="${url}" alt="">`;
  if (mode === 'thumb') {
    return `<span class="media-wrap ${cls}"><video class="${cls}" src="${url}#t=0.5" muted playsinline preload="metadata"></video><span class="play-badge">▶</span></span>`;
  }
  return `<span class="media-wrap media-live"><video class="${cls}" data-live="${mode}" src="${url}" loop playsinline preload="auto"${mode === 'phone' ? ' muted autoplay' : ''}></video><button class="sound-btn hidden" type="button">🔊 Tap for sound</button></span>`;
}

/** Start any live videos inside root. Big screen tries sound first; falls back to muted. */
export function startVideos(root = document) {
  root.querySelectorAll('video[data-live]').forEach(v => {
    const btn = v.parentElement.querySelector('.sound-btn');
    const showBtn = () => btn?.classList.toggle('hidden', !v.muted);
    btn?.addEventListener('click', () => { v.muted = false; v.play().catch(() => {}); showBtn(); });
    if (v.dataset.live === 'phone') {
      v.addEventListener('click', () => { v.muted = !v.muted; showBtn(); });
      v.play().catch(() => {});
      showBtn();
      return;
    }
    v.muted = false;
    v.play().then(showBtn).catch(() => { v.muted = true; v.play().catch(() => {}); showBtn(); });
  });
}

/* ---------- auction maths, shared by host and phones ---------- */
// Real auction rules: on each lot every bidder has one standing bid (their highest).
// The lot goes to the highest bid; on a tie, whoever got there first wins.
// You only pay for lots you win, out of a budget of TOTAL_POINTS.

export const MIN_STEP = 5;

/** Bids on one lot, best first, plus the leader (or null). */
export function lotStanding(bids, lot) {
  const list = bids.filter(b => b.lot === lot && b.points > 0)
    .sort((a, b) => b.points - a.points || String(a.updated_at).localeCompare(String(b.updated_at)));
  return { top: list[0] || null, list };
}

/** "#2 Tomas" for a bid or bidder row. */
export function who(bidders, row) {
  if (!row) return '';
  const i = bidders.findIndex(b => b.bidder === row.bidder);
  const name = row.nickname || bidders[i]?.nickname || 'Bidder';
  return i >= 0 ? `#${i + 1} ${name}` : name;
}

/** Points a bidder has already spent on lots they won, before `beforeLot`. */
export function spentOnWins(bids, bidderId, beforeLot) {
  let spent = 0;
  for (let i = 0; i < beforeLot; i++) {
    const { top } = lotStanding(bids, i);
    if (top && top.bidder === bidderId) spent += top.points;
  }
  return spent;
}

/** Everything the reveal needs, from the room and all its bids. */
export function computeResults(r, bids) {
  const lots = r.lots.map((_, i) => {
    const { top, list } = lotStanding(bids, i);
    return { price: top ? top.points : 0, top, count: list.length };
  });
  const totals = lots.map(l => l.price);
  const shares = toShares(totals);
  const grand = totals.reduce((a, b) => a + b, 0);
  const winner = argmax(totals);
  const bidders = new Set(bids.filter(b => b.points > 0).map(b => b.bidder)).size;
  return { lots, totals, shares, grand, winner, bidders };
}

const makerWord = m => (m === 'AI' ? 'AI-made' : m === 'Human' ? 'human-made' : 'hybrid');

/** Three rule-based sentences for the end of the reveal (HTML; user text escaped). */
export function auctioneerNotes(r, res, bidders = []) {
  if (!res.grand) return ['No bids were placed, so the room gave no verdict. Run it again with a bigger crowd.'];
  const out = [];
  const w = res.winner, L = r.lots[w], top = res.lots[w].top;
  let n1 = `Top price: Lot ${w + 1}, “${esc(L.title)}”, the <b>${makerWord(L.maker)}</b> version, SOLD to ${esc(who(bidders, top))} for ${top.points} points.`;
  if (r.lots.some(l => l.maker === 'AI')) n1 += L.maker === 'AI'
    ? ' On this brief, AI was inside its frontier.'
    : ' On this brief, the AI version fell outside its frontier.';
  out.push(n1);

  const c = argmax(res.lots.map(l => l.count));
  out.push(res.lots[c].count > 1
    ? `Biggest bidding war: Lot ${c + 1} (${makerWord(r.lots[c].maker)}), with ${res.lots[c].count} people competing for it.`
    : 'No real bidding wars: no lot drew more than one bidder. Try a bigger room.');

  const byMaker = {};
  r.lots.forEach((l, i) => (byMaker[l.maker] = (byMaker[l.maker] || 0) + res.totals[i]));
  const parts = Object.entries(byMaker).sort((a, b) => b[1] - a[1]).map(([m, v]) => `${makerWord(m)} ${v}`);
  out.push(`Points paid by maker: ${parts.join(', ')}. If that's not what your team expected, that's exactly what this test is for.`);
  return out;
}

/**
 * GitHub Pages lets browsers keep old copies of pages for ~10 minutes, so a phone could
 * run yesterday's code. Every 20 s, ask for version.txt (bypassing every cache); if a newer
 * version is live and it's a safe moment, reload. Bids and paddle live in the database
 * and localStorage, so a reload loses nothing.
 */
export function watchForUpdates(safeNow) {
  const check = async () => {
    try {
      const res = await fetch('version.txt?t=' + Date.now(), { cache: 'no-store' });
      const live = (await res.text()).trim();
      if (!res.ok || !/^\d+$/.test(live) || +live <= APP_VERSION || !safeNow()) return;
      // Reload at most once per new version, so a slow cache can't cause a reload loop.
      try { if (sessionStorage.getItem('goingonce:reloadedFor') === live) return; sessionStorage.setItem('goingonce:reloadedFor', live); } catch {}
      location.reload();
    } catch {}
  };
  setInterval(check, 20000);
  check();
}
