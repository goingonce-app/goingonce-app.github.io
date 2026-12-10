import {
  sb, serverNow, $, esc, mediaHtml, startVideos, getParam, cleanCode, fetchRoom, fetchBidders, fetchBids,
  computeResults, auctioneerNotes, argmax, MAKER_LABEL, casUpdate,
} from './shared.js?v=6';
import { POLL_MS, TOTAL_POINTS } from './config.js?v=6';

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
  // Before the lobby opens, only the team has the code: send them to seal their guess.
  if (getParam('seal') !== null || (S.room.phase === 'setup' && getParam('bidder') === null)) return sealFlow();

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
  poll();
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

async function poll() {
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
  setTimeout(poll, POLL_MS);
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
    ({ setup: viewWaiting, lobby: viewWaiting, preview: viewCatalogue, lot: viewLot, sold: viewSold, reveal: viewReveal })[r.phase]();
  }
  refresh();
}

function paddleHtml() {
  return `<div class="paddle"><div class="head">${S.paddle ?? '…'}</div><div class="stick"></div></div>`;
}

function viewWaiting() {
  app.innerHTML = `<div class="screen">
    ${paddleHtml()}
    <h2>Paddle #<span id="pno">${S.paddle ?? '…'}</span>${S.nickname ? ` · ${esc(S.nickname)}` : ''}</h2>
    <p class="muted">You're in. Waiting for the auctioneer to open the sale…</p>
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
  const r = S.room, step = r.reveal_step;
  if (!S.allBids) {
    app.innerHTML = `<div class="screen"><div style="font-size:4rem">👀</div><h1>The results are in</h1><p class="muted">Loading…</p></div>`;
    return;
  }
  const res = computeResults(r, S.allBids);
  const spent = r.lots.map((_, i) => S.myBids[i] || 0);
  const myTop = spent.some(Boolean) ? argmax(spent) : -1;
  const titles = ['The results', 'Who made what?', "The team's guesses", "Auctioneer's notes"];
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
    body = !res.teams.length ? `<p class="muted">The team didn't seal any guesses this time.</p>` : `
      <p class="muted">Before you bid, the team sealed their guesses. Here's how their gut did:</p>
      <div class="m-list">${res.teams.map(t => `
        <div class="m-env">
          <div><div class="m-title">${esc(t.name)}</div>
          <div class="muted small">Backed Lot ${t.pick + 1} · off by ${t.error} points</div></div>
          <span class="m-stamp ${t.called ? 'yes' : 'no'}">${t.called ? '✅ Called it' : '❌ Gut was wrong'}</span>
        </div>`).join('')}</div>`;
  }
  if (step === 3) {
    body = `<ol class="notes m-notes">${auctioneerNotes(r, res).map(n => `<li>${n}</li>`).join('')}</ol>
      <p class="muted" style="margin-top:22px">Thanks for bidding, Paddle #${S.paddle ?? ''}!</p>
      ${NEW_AUCTION}`;
  }

  app.innerHTML = `<div class="screen" style="justify-content:flex-start; text-align:left">
    <div class="eyebrow">${esc(r.brand || 'The reveal')} · ${step + 1} / 4</div>
    <h2>${titles[step]}</h2>
    ${body}
    ${step < 3 ? `<p class="muted small center" style="margin-top:auto">The next reveal appears here when the auctioneer moves on.</p>` : ''}
  </div>`;
}

/* ================= Team: seal your own estimate ================= */
// Opened from the host's team QR (bid.html?room=CODE&seal=1). Each teammate types
// their own name and split on their own phone; the host never sees the numbers.

const SEAL = { lotsKey: '', values: [], name: '', timer: null };
const sealKey = () => 'goingonce:sealed:' + S.code;
const lotsReady = r => r.lots.length >= 2 && r.lots.every(l => l.title && l.image_url);

function sealFlow() {
  sealRender();
  clearInterval(SEAL.timer);
  SEAL.timer = setInterval(async () => {
    try { const r = await fetchRoom(S.code); if (r) { S.room = r; sealRender(); } } catch {}
  }, 1500);
}

function sealRender() {
  const r = S.room;
  const mine = store(sealKey());
  if (mine && r.estimates.some(e => e.name === mine)) return sealDone(mine);
  if (r.phase !== 'setup') return sealClosed();
  if (!lotsReady(r)) {
    if (SEAL.lotsKey !== 'waiting') {
      SEAL.lotsKey = 'waiting';
      app.innerHTML = `<div class="screen"><div style="font-size:3.5rem">✉️</div><h2>Almost ready</h2>
        <p class="muted">The host is still adding the ads. This page updates by itself.</p></div>`;
    }
    return;
  }
  const key = JSON.stringify(r.lots);
  if (key === SEAL.lotsKey) return; // nothing changed: keep what they're typing
  const changed = SEAL.lotsKey && SEAL.lotsKey !== 'waiting';
  if (SEAL.values.length !== r.lots.length) SEAL.values = evenSplit(r.lots.length);
  SEAL.lotsKey = key;
  sealForm(changed);
}

function evenSplit(n) {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

function sealForm(changed) {
  const r = S.room;
  app.innerHTML = `<div class="screen" style="justify-content:flex-start; text-align:left; gap:12px">
    <div class="eyebrow">${esc(r.brand || 'Going Once')} · Team only</div>
    <h2 style="margin:0">Seal your guess</h2>
    <p class="muted" style="margin:0">How will the audience split their 100 points across these ads? Your envelope stays sealed until the reveal.</p>
    ${changed ? '<p class="status err" style="margin:0">The host just changed the ads. Check your numbers.</p>' : ''}
    <input id="s-name" type="text" maxlength="30" placeholder="Your name" autocomplete="given-name" value="${esc(SEAL.name)}">
    <div class="m-list">${r.lots.map((l, i) => `
      <div class="m-rank seal-row">
        ${mediaHtml(l)}
        <div class="m-body">
          <div class="m-title">Lot ${i + 1} · ${esc(l.title)}</div>
          <div class="muted small">${MAKER_LABEL[l.maker] || esc(l.maker)}</div>
          <div class="stepper">
            <button type="button" data-i="${i}" data-d="-5">−5</button>
            <input type="number" inputmode="numeric" min="0" max="100" data-i="${i}" value="${SEAL.values[i]}">
            <button type="button" data-i="${i}" data-d="5">+5</button>
          </div>
        </div>
      </div>`).join('')}</div>
    <div class="seal-foot">
      <div>Total <b id="s-sum" class="counter">100</b><span class="muted"> / 100</span></div>
      <button class="btn primary" id="s-go" style="width:auto;min-height:52px">Seal it ✉️</button>
    </div>
    <div class="status err" id="s-err"></div>
    <p class="muted small center">Not on the team? <a href="bid.html?room=${esc(S.code)}&bidder=1">Join as a bidder</a></p>
  </div>`;
  const inputs = [...app.querySelectorAll('.stepper input')];
  const sync = () => {
    SEAL.values = inputs.map(x => Math.max(0, Math.min(100, parseInt(x.value, 10) || 0)));
    const sum = SEAL.values.reduce((a, b) => a + b, 0);
    $('#s-sum').textContent = sum;
    $('#s-sum').className = 'counter ' + (sum === 100 ? 'ok' : 'bad');
  };
  inputs.forEach(x => x.addEventListener('input', sync));
  app.querySelectorAll('.stepper button').forEach(b => b.addEventListener('click', () => {
    const x = inputs[+b.dataset.i];
    x.value = Math.max(0, Math.min(100, (parseInt(x.value, 10) || 0) + +b.dataset.d));
    sync();
  }));
  $('#s-name').addEventListener('input', e => (SEAL.name = e.target.value));
  $('#s-go').addEventListener('click', seal);
  sync();
}

async function seal() {
  const name = $('#s-name').value.trim().slice(0, 30);
  const split = SEAL.values.slice();
  const sum = split.reduce((a, b) => a + b, 0);
  const err = m => ($('#s-err').textContent = m);
  if (!name) return err('Add your name first.');
  if (sum !== 100) return err(`Your numbers must add up to exactly 100 (now ${sum}).`);
  $('#s-go').disabled = true;
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const r = await fetchRoom(S.code);
      S.room = r;
      if (r.phase !== 'setup') return sealClosed();
      if (JSON.stringify(r.lots) !== SEAL.lotsKey) { SEAL.lotsKey = ''; sealRender(); return; }
      if (r.estimates.some(e => e.name.toLowerCase() === name.toLowerCase())) {
        $('#s-go').disabled = false;
        return err(`Someone called ${name} already sealed a guess. Add an initial?`);
      }
      const ok = await casUpdate(S.code, { estimates: r.estimates, lots: r.lots, phase: 'setup' },
        { estimates: [...r.estimates, { name, split }] });
      if (ok) {
        store(sealKey(), name);
        S.room.estimates = [...r.estimates, { name, split }];
        return sealDone(name);
      }
      await new Promise(res => setTimeout(res, 150 + Math.random() * 300)); // a teammate saved at the same moment: retry
    }
    err('Busy right now, try again.');
  } catch (e) { err('Could not save: ' + (e.message || e)); }
  $('#s-go').disabled = false;
}

function sealDone(name) {
  if (SEAL.lotsKey === 'done') return;
  SEAL.lotsKey = 'done';
  app.innerHTML = `<div class="screen">
    <div class="envelope" style="margin:0 auto">${esc(name)}</div>
    <h2>Sealed.</h2>
    <p class="muted">Your guess stays in the envelope until the reveal. No peeking, no changing your mind.</p>
    <a class="btn" href="bid.html?room=${esc(S.code)}&bidder=1">Join the auction as a bidder too</a>
  </div>`;
}

function sealClosed() {
  if (SEAL.lotsKey === 'closed') return;
  SEAL.lotsKey = 'closed';
  clearInterval(SEAL.timer);
  app.innerHTML = `<div class="screen"><div style="font-size:3.5rem">🔒</div><h2>Envelopes are closed</h2>
    <p class="muted">The auction has started, so no more guesses can be sealed.</p>
    <a class="btn primary" href="bid.html?room=${esc(S.code)}">Join as a bidder</a></div>`;
}

function message(title, body) {
  app.innerHTML = `<div class="screen"><h2>${esc(title)}</h2><p class="muted">${esc(body)}</p></div>`;
}

boot();
