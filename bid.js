import {
  sb, serverNow, $, esc, mediaHtml, startVideos, getParam, cleanCode, fetchRoom, fetchBidders, fetchBids,
  computeResults, auctioneerNotes, MAKER_LABEL, watchForUpdates, lotStanding, who, spentOnWins, MIN_STEP,
} from './shared.js?v=11';
import { POLL_MS, TOTAL_POINTS } from './config.js?v=11';

const app = $('#app');
const S = {
  code: cleanCode(getParam('room')),
  bidder: bidderId(),
  nickname: '',
  joined: false,
  paddle: null,
  room: null,
  bids: [],          // every bid in the room (during lots and the reveal)
  bidsLoaded: false,
  bidders: [],       // everyone who joined, for "#2 Tomas" labels
  sending: false,
  view: '',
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
    <p class="muted">You get a budget of ${TOTAL_POINTS} points to bid on the ads you'd trust most. Highest bid wins. No sign-up.</p>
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
  await loadPaddle();
  await poll();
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
    S.bidders = list;
    const i = list.findIndex(b => b.bidder === S.bidder);
    if (i >= 0) S.paddle = i + 1;
  } catch {}
}


let polling = false;
async function poll() {
  if (polling) return; // one request at a time
  polling = true;
  try {
    const r = await fetchRoom(S.code);
    if (r) {
      S.room = r;
      if (['lot', 'sold', 'reveal'].includes(r.phase)) {
        const bids = await fetchBids(S.code);
        if (!S.sending) S.bids = bids; // don't let a slow poll undo a bid we just placed
        S.bidsLoaded = true;
        // Fetch names only when someone new shows up in the bids.
        if (S.bids.some(b => !S.bidders.find(x => x.bidder === b.bidder))) S.bidders = await fetchBidders(S.code);
      }
      if (!S.paddle) await loadPaddle();
      render();
    }
  } catch (e) { console.warn('poll failed', e); }
  polling = false;
}

/* ---- budget: you only pay for lots you win ---- */
function budget() { return Math.max(0, TOTAL_POINTS - spentOnWins(S.bids, S.bidder, S.room.current_lot)); }
function wonLots() {
  return S.room.lots.map((_, i) => lotStanding(S.bids, i).top).map((t, i) => (t && t.bidder === S.bidder ? { i, price: t.points } : null)).filter(Boolean);
}

/* ---- render ---- */
function render() {
  const r = S.room;
  const key = [r.phase, r.current_lot, r.phase === 'reveal' ? r.reveal_step + ':' + S.bidsLoaded : '', r.phase === 'sold' ? S.bidsLoaded : ''].join(':');
  if (key !== S.view) {
    S.view = key;
    try {
      ({ setup: viewWaiting, lobby: viewWaiting, preview: viewCatalogue, lot: viewLot, sold: viewSold, reveal: viewReveal })[r.phase]();
    } catch (e) {
      console.error(e);
      S.view = ''; // draw it again on the next poll instead of getting stuck
      if (r.phase === 'reveal') S.bidsLoaded = false;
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
      <p style="margin:.4em 0 0">You have a budget of <b>${TOTAL_POINTS} points</b>. ${n >= 2 ? `${n} ads` : 'The ads'} go under the hammer one at a time. Outbid the others to win the ads you'd trust most. The highest bid wins, and you only pay for what you win.</p>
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
  app.innerHTML = `<div class="screen" style="gap:10px">
    <div class="row" style="justify-content:space-between">
      <span class="eyebrow" style="margin:0">Lot ${i + 1} of ${r.lots.length}</span>
      <span class="timer" id="timer" style="font-size:2.4rem">20</span>
    </div>
    ${mediaHtml(l, 'phone', 'lot-img')}
    <div class="serif" style="font-size:1.4rem">${esc(l.title)}</div>
    ${l.text ? `<div class="muted small"><i>“${esc(l.text)}”</i></div>` : ''}
    <div class="standing" id="standing"></div>
    <div class="chips">
      <button class="chip" id="b1">Bid 5</button>
      <button class="chip" id="b2">Bid 10</button>
      <button class="chip all" id="all">All in</button>
    </div>
    <div class="muted">Your budget: <b id="budget">100</b> points <span class="small">(you only pay if you win)</span></div>
    <div class="status" id="st"></div>
  </div>`;
  $('#b1').addEventListener('click', () => placeBid(+$('#b1').dataset.v));
  $('#b2').addEventListener('click', () => placeBid(+$('#b2').dataset.v));
  $('#all').addEventListener('click', () => placeBid(+$('#all').dataset.v));
  startVideos(app);
  tick();
}

async function placeBid(points) {
  const r = S.room, lot = r.current_lot;
  if (r.phase !== 'lot' || timeLeft() <= 0 || S.sending || !points) return;
  const { top } = lotStanding(S.bids, lot);
  if (top && top.bidder === S.bidder) return flash("You're already the highest bidder.");
  if (top && points <= top.points) return flash('Someone just bid higher. Try again.');
  if (points > budget()) return flash("That's more than your budget.");
  S.sending = true;
  navigator.vibrate?.(20);
  const row = { room: S.code, lot, bidder: S.bidder, nickname: S.nickname, points, updated_at: new Date(serverNow()).toISOString() };
  // Show it straight away; the next poll confirms it.
  S.bids = [...S.bids.filter(b => !(b.lot === lot && b.bidder === S.bidder)), row];
  refresh();
  flash('Bidding…');
  const { error } = await sb.from('bids').upsert(row, { onConflict: 'room,lot,bidder' });
  if (error) {
    console.warn(error);
    flash('Bidding is closed for this lot.');
    S.bids = await fetchBids(S.code).catch(() => S.bids);
  } else flash(`You bid ${points} ✓`);
  S.sending = false;
  refresh();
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
    ['#b1', '#b2', '#all'].forEach(s => $(s) && ($(s).disabled = true));
    const st = $('#st'); if (st && !st.dataset.closed) { st.dataset.closed = 1; st.textContent = 'Going once… going twice…'; }
  }
}

function refresh() {
  const r = S.room;
  const p = $('#pno'); if (p && S.paddle) p.textContent = S.paddle;
  const h = app.querySelector('.paddle .head'); if (h && S.paddle) h.textContent = S.paddle;
  if (r.phase !== 'lot' || !$('#standing')) return;
  const { top } = lotStanding(S.bids, r.current_lot);
  const mine = !!top && top.bidder === S.bidder;
  const cash = budget();
  $('#budget').textContent = cash;
  $('#standing').className = 'standing' + (mine ? ' mine' : top ? ' other' : '');
  $('#standing').innerHTML = !top ? `<span class="muted">No bids yet. Open the bidding!</span>`
    : mine ? `🏆 You're the highest bidder at <b>${top.points}</b>`
    : `Current bid <b>${top.points}</b> · ${esc(who(S.bidders, top))}`;
  const base = top ? top.points : 0;
  const opts = [base + MIN_STEP, base + 2 * MIN_STEP];
  [['#b1', opts[0]], ['#b2', opts[1]]].forEach(([id, v]) => { const b = $(id); b.dataset.v = v; b.textContent = `Bid ${v}`; });
  $('#all').dataset.v = cash;
  $('#all').textContent = `All in: ${cash}`;
  if (timeLeft() > 0) {
    $('#b1').disabled = mine || S.sending || opts[0] > cash;
    $('#b2').disabled = mine || S.sending || opts[1] > cash;
    $('#all').disabled = mine || S.sending || cash <= base;
  }
}

function viewSold() {
  const r = S.room, i = r.current_lot;
  const last = i >= r.lots.length - 1;
  if (!S.bidsLoaded) { app.innerHTML = `<div class="screen"><div class="gavel">🔨</div><div class="callout sold" style="font-size:4.5rem">SOLD!</div></div>`; return; }
  const { top, list } = lotStanding(S.bids, i);
  const myBid = list.find(b => b.bidder === S.bidder);
  const won = top && top.bidder === S.bidder;
  app.innerHTML = `<div class="screen">
    <div class="gavel">🔨</div>
    <div class="callout sold" style="font-size:4.5rem">SOLD!</div>
    <p style="font-size:1.3rem">${!top ? 'No bids. The lot is passed.'
      : won ? `🎉 You won Lot ${i + 1} for <b class="gold">${top.points}</b> points!`
      : `Lot ${i + 1} SOLD to <b class="gold">${esc(who(S.bidders, top))}</b> for <b class="gold">${top.points}</b>.`}</p>
    ${myBid && !won ? `<p class="muted">Your bid was ${myBid.points}. You keep those points.</p>` : ''}
    <p class="muted">Budget left: <b>${TOTAL_POINTS - spentOnWins(S.bids, S.bidder, i + 1)}</b> · ${last ? 'That was the last lot. The results will appear here.' : 'Next lot coming up…'}</p>
  </div>`;
}

const NEW_AUCTION = `<a class="btn" href="host.html">Start your own auction</a>`;

function viewReveal() {
  const r = S.room, step = Math.min(r.reveal_step, 2);
  if (!S.bidsLoaded) {
    app.innerHTML = `<div class="screen"><div style="font-size:4rem">👀</div><h1>The results are in</h1><p class="muted">Loading…</p></div>`;
    return;
  }
  const res = computeResults(r, S.bids);
  const won = wonLots();
  const titles = ['The results', 'Who made what?', "Auctioneer's notes"];
  const lotLine = i => `Lot ${i + 1} · ${esc(r.lots[i].title)}`;
  const sold = i => {
    const t = res.lots[i].top;
    if (!t) return '<span class="muted">Unsold</span>';
    return t.bidder === S.bidder ? `<b class="gold">Won by you</b> for ${t.points}` : `SOLD to ${esc(who(S.bidders, t))} for ${t.points}`;
  };
  let body = '';

  if (step === 0) {
    const order = r.lots.map((_, i) => i).sort((a, b) => res.totals[b] - res.totals[a]);
    const max = Math.max(...res.totals, 1);
    body = !res.grand ? `<p class="muted">No bids came in. Every lot went unsold.</p>` : `
      <div class="m-list">${order.map(i => `
        <div class="m-rank ${i === res.winner ? 'win' : ''}">
          ${mediaHtml(r.lots[i])}
          <div class="m-body">
            <div class="m-title">${i === res.winner ? '🏆 ' : ''}${lotLine(i)}</div>
            <div class="m-bar"><div style="width:${(res.totals[i] / max) * 100}%"></div></div>
            <div class="small">${sold(i)}</div>
          </div>
        </div>`).join('')}</div>
      <p class="m-verdict">${won.length
        ? `You won ${won.length} lot${won.length > 1 ? 's' : ''} for ${won.reduce((a, w) => a + w.price, 0)} of your ${TOTAL_POINTS} points.`
        : "You didn't win a lot this time."}</p>`;
  }
  if (step === 1) {
    body = `<div class="m-list">${r.lots.map((l, i) => `
      <div class="m-rank ${i === res.winner && res.grand ? 'win' : ''}">
        ${mediaHtml(l)}
        <div class="m-body">
          <div class="m-title">${lotLine(i)}</div>
          <div class="m-maker ${esc(l.maker)}">${MAKER_LABEL[l.maker] || esc(l.maker)}</div>
          <div class="small">${sold(i)}</div>
        </div>
      </div>`).join('')}</div>
      ${won.length ? `<p class="m-verdict">You bought: ${won.map(w => `<b class="gold">${MAKER_LABEL[r.lots[w.i].maker] || esc(r.lots[w.i].maker)}</b>`).join(', ')}.</p>` : ''}`;
  }
  if (step === 2) {
    body = `<ol class="notes m-notes">${auctioneerNotes(r, res, S.bidders).map(n => `<li>${n}</li>`).join('')}</ol>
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
