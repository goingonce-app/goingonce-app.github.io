import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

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
  const { data, error } = await sb.from('bids').select('lot,bidder,nickname,points').eq('room', code);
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
