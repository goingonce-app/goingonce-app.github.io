import {
  sb, serverNow, $, esc, mediaHtml, startVideos, getParam, cleanCode, fetchRoom, fetchBidders, fetchBids,
  computeResults, auctioneerNotes, argmax, MAKER_LABEL, watchForUpdates,
} from './shared.js?v=8';
import { POLL_MS, TOTAL_POINTS } from './config.js?v=8';

const app = $('#app');
const S = {
  code: cleanCode(getParam('room')),
  bidder: bidderId(),
  nickname: '',
  joined: false,
  paddle: null,
  room: null,
  myBids: {},        // lot -> points (confirmed or optimistic)
  allBids: null,     // every bid in the room, loaded for the reveal
  view: '',
  curLot: null,      // lot whose bid is being edited
  sendTimer: null,
  closedToastFor: null,
};

/* ---- local storage (wrapped: private modes can throw) ---- */
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } }
function bidderId() {
  let id = store('goingonce:bidder');
  if (!id || id.length < 4) {
    id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + serverNow().toString(36)).slice(0, 36);
    store('goingonce:bidder', id);
  }
  return id;
}

/* ---- boot ---- */
async function boot() {
  if (!S.code || S.code.length < 4) return viewEnterCode();
  try {
    S.room = await fetchRoom(S.code);
  } catch { return message('No connection', 'Check your internet and refresh the page.'); }
  if (!S.room) return viewEnterCode(`We couldn't find room ${esc(S.code)}. Check the code on the big screen.`);

  const saved = store('goingonce:joined:' + S.code);
  if (saved !== null) {
    S.nickname = saved; S.joined = true;
    await afterJoin();
  } else viewJoin();
}

function viewEnterCode(err = '') {
  app.innerHTML = `<div class="screen">
    <div class="gavel-logo">🔨</div>
    <h1>Going Once</h1>
    <p>Enter the code from the big screen.</p>
    <form id="f" class="screen" style="flex:0;gap:12px">
      <input id="c" type="text" maxlength="8" placeholder="CODE" autocomplete="off" autocapitalize="characters"
        style="text-transform:uppercase;letter-spacing:.3em;font-size:1.6rem" value="${esc(S.code || '')}">
      <button class="btn primary" type="submit">Join</button>
      <div class="status err">${err}</div>
    </form>
    <p class="muted small" style="margin:6px 0 0">or</p>
    ${NEW_AUCTION}
  </div>`;
  $('#f').addEventListener('submit', e => {
    e.preventDefault();
    const c = cleanCode($('#c').value);
    if (c.length >= 4) location.href = 'bid.html?room=' + c;
  });
}

function viewJoin() {
  app.innerHTML = `<div class="screen">
    <div class="eyebrow">${esc(S.room.brand || 'The ad auction')}</div>
    <h1>Grab a paddle</h1>
    <p class="muted">You'll get ${TOTAL_POINTS} points to spend on the ads you'd trust most. Takes under a minute. No sign-up.</p>
    <input id="nick" type="text" maxlength="20" placeholder="Nickname (optional)" autocomplete="nickname">
    <button class="btn primary" id="go">Grab a paddle 🏷️</button>
    <div class="status err" id="err"></div>
    <p class="muted small" style="margin-top:18px">Want to run your own? <a href="host.html">Start an auction</a></p>
  </div>`;
  $('#go').addEventListener('click', join);
  $('#nick').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
}

async function join() {
  $('#go').disabled = true;
  const nickname = $('#nick').value.trim().slice(0, 20);
  const { error } = await sb.from('bidders').upsert(
    { room: S.code, bidder: S.bidder, nickname },
    { onConflict: 'room,bidder', ignoreDuplicates: true },
  );
  if (error) { $('#go').disabled = false; $('#err').textContent = 'Could not join: ' + error.message; return; }
  S.nickname = nickname; S.joined = true;
  store('goingonce:joined:' + S.code, nickname);
  await afterJoin();
}

async function afterJoin() {
  // Make sure our row exists (e.g. if the room was reset), then load our bids.
  await sb.from('bidders').upsert({ room: S.code, bidder: S.bidder, nickname: S.nickname }, { onConflict: 'room,bidder', ignoreDuplicates: true });
  await Promise.all([loadPaddle(), loadMyBids()]);
  render();
  setInterval(poll, POLL_MS);
  // Phones pause pages when the screen locks or another app opens: catch up the moment it's back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('pageshow', () => poll());
  window.addEventListener('online', () => poll());
  watchForUpdates(() => !['lot', 'sold'].includes(S.room?.phase));
  setInterval(tick, 200);
}

async function loadPaddle() {
  try {
    const list = await fetchBidders(S.code);
    const i = list.findIndex(b => b.bidder === S.bidder);
    if (i >= 0) S.paddle = i + 1;
  } catch {}
}

async function loadMyBids(includeCurrent = false) {
  const { data } = await sb.from('bids').select('lot,points').eq('room', S.code).eq('bidder', S.bidder);
  if (includeCurrent && S.curLot != null) S.myBids[S.curLot] = 0;
  // The lot being edited is owned by this phone; the server copy may lag behind taps.
  for (const b of data || []) if (includeCurrent || b.lot !== S.curLot) S.myBids[b.lot] = b.points;
}

let polling = false;
async function poll() {
  if (polling) return; // one request at a time
  polling = true;
  try {
    const r = await fetchRoom(S.code);
    if (r) {
      const changed = !S.room || r.phase !== S.room.phase || r.current_lot !== S.room.current_lot;
      S.room = r;
      if (changed) await loadMyBids();
      if (r.phase === 'reveal' && !S.allBids) S.allBids = await fetchBids(S.code).catch(() => null);
      if (!S.paddle) await loadPaddle();
      render();
    }
  } catch (e) { console.warn('poll failed', e); }
  polling = false;
}

/* ---- points ---- */
function spentElsewhere(lot) {
  return Object.entries(S.myBids).reduce((a, [l, p]) => a + (+l === lot ? 0 : p), 0);
}
function available(lot) { return Math.max(0, TOTAL_POINTS - spentElsewhere(lot)); }
function totalSpent() { return Object.values(S.myBids).reduce((a, b) => a + b, 0); }

/* ---- render ---- */
function render() {
  const r = S.room;
  const key = [r.phase, r.current_lot, r.phase === 'reveal' ? r.reveal_step + ':' + !!S.allBids : ''].join(':');
  if (key !== S.view) {
    S.view = key;
    try {
      ({ setup: viewWaiting, lobby: viewWaiting, preview: viewCatalogue, lot: viewLot, sold: viewSold, reveal: viewReveal })[r.phase]();
    } catch (e) {
      console.error(e);
      S.view = ''; // draw it again on the next poll instead of getting stuck
      if (r.phase === 'reveal') S.allBids = null;
    }
  }
  refresh();
}

function paddleHtml() {
  return `<div class="paddle"><div class="head">${S.paddle ?? '…'}</div><div class="stick"></div></div>`;
}

function viewWaiting() {
  const n = S.room.lots.length;
  app.innerHTML = `<div class="screen">
    ${paddleHtml()}
    <h2>You're in!</h2>
    <p style="font-size:1.15rem">Paddle #<span id="pno">${S.paddle ?? '…'}</span>${S.nickname ? ` · ${esc(S.nickname)}` : ''}</p>
    <div class="card" style="text-align:left">
      <b class="gold">How it works</b>
      <p style="margin:.4em 0 0">You get <b>${TOTAL_POINTS} points</b>. ${n >= 2 ? `${n} ads` : 'The ads'} will appear one at a time, 20 seconds each. Spend your points on the ads you'd trust most. Points you spend are gone, so pace yourself.</p>
    </div>
    <p class="muted">Waiting for the host to start… Keep this page open.</p>
  </div>`;
}

function viewCatalogue() {
  const lots = S.room.lots;
  app.innerHTML = `<div class="screen" style="justify-content:flex-start">
    <div class="eyebrow">Tonight's lots</div>
    <h2>Spend ${TOTAL_POINTS} points on the ads you'd trust most</h2>
    <p class="muted">${lots.length} lots, one at a time, 20 seconds each. Points you spend are gone, so pace yourself.</p>
    <div class="catalogue">${lots.map((l, i) => `
      <div class="cat-item">${mediaHtml(l)}
        <div class="meta"><div class="lotno">Lot ${i + 1}</div><div>${esc(l.title)}</div></div></div>`).join('')}</div>
    <p class="muted small">Bidding opens soon. Keep this page open.</p>
  </div>`;
}

function viewLot() {
  const r = S.room, i = r.current_lot, l = r.lots[i];
  if (S.curLot !== i) { S.curLot = i; if (S.myBids[i] == null) S.myBids[i] = 0; }
  app.innerHTML = `<div class="screen" style="gap:10px">
    <div class="row" style="justify-content:space-between">
      <span class="eyebrow" style="margin:0">Lot ${i + 1} of ${r.lots.length}</span>
      <span class="timer" id="timer" style="font-size:2.4rem">20</span>
    </div>
    ${mediaHtml(l, 'phone', 'lot-img')}
    <div class="serif" style="font-size:1.4rem">${esc(l.title)}</div>
    ${l.text ? `<div class="muted small"><i>“${esc(l.text)}”</i></div>` : ''}
    <div class="mybid">Your bid <b id="mine">0</b><span class="muted">Points left: <span id="left">100</span></span></div>
    <div class="chips">
      <button class="chip" id="minus">−10</button>
      <button class="chip" id="plus">+10</button>
      <button class="chip all" id="all">All in</button>
    </div>
    <div class="status" id="st"></div>
  </div>`;
  $('#plus').addEventListener('click', () => setBid(S.myBids[i] + 10));
  $('#minus').addEventListener('click', () => setBid(S.myBids[i] - 10));
  $('#all').addEventListener('click', () => setBid(available(i)));
  startVideos(app);
  tick();
}

function setBid(v) {
  const r = S.room, i = r.current_lot;
  if (r.phase !== 'lot' || i !== S.curLot || timeLeft() <= 0) return;
  v = Math.max(0, Math.min(available(i), v));
  if (v === S.myBids[i]) { if (v === available(i) && v > 0) flash("That's all your points."); return; }
  S.myBids[i] = v;
  navigator.vibrate?.(15);
  refresh();
  $('#st').textContent = 'Saving…';
  clearTimeout(S.sendTimer);
  S.sendTimer = setTimeout(() => sendBid(i, v), 250);
}

async function sendBid(lot, points) {
  const { error } = await sb.from('bids').upsert(
    { room: S.code, lot, bidder: S.bidder, nickname: S.nickname, points, updated_at: new Date().toISOString() },
    { onConflict: 'room,lot,bidder' },
  );
  const st = $('#st');
  if (error) {
    console.warn(error);
    if (st) st.textContent = 'Bidding is closed for this lot.';
    loadMyBids(true).then(refresh); // fall back to what the server has
  } else if (st && S.myBids[lot] === points) st.textContent = 'Bid placed ✓';
}

function flash(msg) { const st = $('#st'); if (st) st.textContent = msg; }

function timeLeft() {
  const r = S.room;
  if (r.phase !== 'lot' || !r.lot_ends_at) return 0;
  return Math.max(0, (new Date(r.lot_ends_at).getTime() - serverNow()) / 1000);
}

function tick() {
  const t = $('#timer'); if (!t) return;
  const left = timeLeft();
  t.textContent = Math.ceil(left);
  t.classList.toggle('low', left <= 5);
  if (left <= 0) {
    ['#plus', '#minus', '#all'].forEach(s => $(s) && ($(s).disabled = true));
    const st = $('#st'); if (st && !st.dataset.closed) { st.dataset.closed = 1; st.textContent = 'Going once… going twice…'; }
  }
}

function refresh() {
  const r = S.room;
  const p = $('#pno'); if (p && S.paddle) p.textContent = S.paddle;
  const h = app.querySelector('.paddle .head'); if (h && S.paddle) h.textContent = S.paddle;
  if (r.phase === 'lot' && $('#mine')) {
    const i = r.current_lot, mine = S.myBids[i] || 0, left = available(i) - mine;
    $('#mine').textContent = mine;
    $('#left').textContent = left;
    if (timeLeft() > 0) {
      $('#plus').disabled = left <= 0;
      $('#all').disabled = left <= 0;
      $('#minus').disabled = mine <= 0;
    }
  }
}

function viewSold() {
  const r = S.room, i = r.current_lot, mine = S.myBids[i] || 0;
  const last = i >= r.lots.length - 1;
  app.innerHTML = `<div class="screen">
    <div class="gavel">🔨</div>
    <div class="callout sold" style="font-size:4.5rem">SOLD!</div>
    <p style="font-size:1.25rem">${mine ? `You bid <b class="gold">${mine}</b> points on Lot ${i + 1}.` : `You sat out Lot ${i + 1}.`}</p>
    <p class="muted">Points left: <b>${TOTAL_POINTS - totalSpent()}</b> · ${last ? 'That was the last lot. The results will appear here.' : 'Next lot coming up…'}</p>
  </div>`;
}

const NEW_AUCTION = `<a class="btn" href="host.html">Start your own auction</a>`;

function viewReveal() {
  const r = S.room, step = Math.min(r.reveal_step, 2);
  if (!S.allBids) {
    app.innerHTML = `<div class="screen"><div style="font-size:4rem">👀</div><h1>The results are in</h1><p class="muted">Loading…</p></div>`;
    return;
  }
  const res = computeResults(r, S.allBids);
  const spent = r.lots.map((_, i) => S.myBids[i] || 0);
  const myTop = spent.some(Boolean) ? argmax(spent) : -1;
  const titles = ['The results', 'Who made what?', "Auctioneer's notes"];
  const lotLine = i => `Lot ${i + 1} · ${esc(r.lots[i].title)}`;
  let body = '';

  if (step === 0) {
    const order = r.lots.map((_, i) => i).sort((a, b) => res.totals[b] - res.totals[a]);
    body = !res.grand ? `<p class="muted">No bids came in. Every lot went unsold.</p>` : `
      <div class="m-list">${order.map(i => `
        <div class="m-rank ${i === res.winner ? 'win' : ''}">
          ${mediaHtml(r.lots[i])}
          <div class="m-body">
            <div class="m-title">${i === res.winner ? '🏆 ' : ''}${lotLine(i)}</div>
            <div class="m-bar"><div style="width:${res.shares[i]}%"></div></div>
            <div class="muted small">${res.totals[i]} points · ${res.shares[i]}%${spent[i] ? ` · <b class="gold">you: ${spent[i]}</b>` : ''}</div>
          </div>
        </div>`).join('')}</div>
      <p class="m-verdict">${myTop < 0 ? 'You sat this auction out.'
        : res.totals[myTop] === res.totals[res.winner] ? '🎯 Your biggest bid went to the winner.'
        : `Your biggest bid went to Lot ${myTop + 1}. The room preferred Lot ${res.winner + 1}.`}</p>`;
  }
  if (step === 1) {
    body = `<div class="m-list">${r.lots.map((l, i) => `
      <div class="m-rank ${i === res.winner && res.grand ? 'win' : ''}">
        ${mediaHtml(l)}
        <div class="m-body">
          <div class="m-title">${lotLine(i)}</div>
          <div class="m-maker ${esc(l.maker)}">${MAKER_LABEL[l.maker] || esc(l.maker)}</div>
          <div class="muted small">${res.shares[i]}% of points${spent[i] ? ` · <b class="gold">you: ${spent[i]}</b>` : ''}</div>
        </div>
      </div>`).join('')}</div>
      ${myTop >= 0 ? `<p class="m-verdict">You trusted the <b class="gold">${MAKER_LABEL[r.lots[myTop].maker] || esc(r.lots[myTop].maker)}</b> version most.</p>` : ''}`;
  }
  if (step === 2) {
    body = `<ol class="notes m-notes">${auctioneerNotes(r, res).map(n => `<li>${n}</li>`).join('')}</ol>
      <p class="muted" style="margin-top:22px">Thanks for bidding, Paddle #${S.paddle ?? ''}!</p>
      ${NEW_AUCTION}`;
  }

  app.innerHTML = `<div class="screen" style="justify-content:flex-start; text-align:left">
    <div class="eyebrow">${esc(r.brand || 'The reveal')} · ${step + 1} / 3</div>
    <h2>${titles[step]}</h2>
    ${body}
    ${step < 2 ? `<p class="muted small center" style="margin-top:auto">The next reveal appears here when the auctioneer moves on.</p>` : ''}
  </div>`;
}

function message(title, body) {
  app.innerHTML = `<div class="screen"><h2>${esc(title)}</h2><p class="muted">${esc(body)}</p></div>`;
}

boot();
