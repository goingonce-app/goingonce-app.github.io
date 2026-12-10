import qrcode from 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';
import {
  sb, serverNow, $, esc, getParam, setParam, randomCode, cleanCode, shuffle, fetchRoom, fetchBids, fetchBidders,
  totalsByLot, toShares, argmax, countTo, sleep, MAKERS, MAKER_LABEL, mediaHtml, startVideos, MAX_UPLOAD_MB, computeResults, auctioneerNotes,
  lotStanding, who, watchForUpdates,
} from './shared.js?v=11';
import { LOT_SECONDS, POLL_MS, TOTAL_POINTS } from './config.js?v=11';

const app = $('#app');
const S = {
  code: null,
  room: null,
  bids: [],
  bidders: [],
  view: '',            // key of what is currently drawn, to avoid redrawing forms
  soldShown: new Set(), // lots whose SOLD animation already ran in this tab
  locking: false,
};

/* ---------------- boot ---------------- */

async function boot() {
  let code = cleanCode(getParam('room'));
  try {
    if (!code) {
      code = await createRoom();
    } else {
      const r = await fetchRoom(code);
      if (!r) return fatal(`Room ${esc(code)} doesn't exist.`, true);
    }
    S.code = code;
    setParam('room', code);
    S.room = await fetchRoom(code);
    if (S.room.phase !== 'setup') [S.bids, S.bidders] = await Promise.all([fetchBids(code), fetchBidders(code)]);
    render();
    poll();
    setInterval(tick, 200);
    // Pick up a newer version of the site by itself, but never mid-lot (the host is the clock).
    watchForUpdates(() => S.room?.phase !== 'lot' && !S.locking);
  } catch (e) {
    console.error(e);
    fatal('Could not reach the database. Check your connection and refresh.', true);
  }
}

async function createRoom() {
  for (let i = 0; i < 8; i++) {
    const code = randomCode(4);
    const { error } = await sb.from('rooms').insert({ code, phase: 'setup', lots: [], estimates: [] });
    if (!error) return code;
    if (error.code !== '23505') throw error; // 23505 = code already taken, try another
  }
  throw new Error('Could not find a free room code');
}

function fatal(msg, offerNew) {
  app.innerHTML = `<div class="wrap center"><h2>Hmm.</h2><p class="muted">${msg}</p>
    ${offerNew ? '<a class="btn primary" href="host.html">Start a new auction</a>' : ''}</div>`;
}

async function save(patch) {
  Object.assign(S.room, patch);
  const { error } = await sb.from('rooms').update(patch).eq('code', S.code);
  if (error) { console.error(error); toast('Could not save: ' + error.message); throw error; }
}

async function poll() {
  try {
    if (S.room && S.room.phase !== 'setup') {
      const [bids, bidders] = await Promise.all([fetchBids(S.code), fetchBidders(S.code)]);
      S.bids = bids; S.bidders = bidders;
      update();
    }
  } catch (e) { console.warn('poll failed', e); }
  setTimeout(poll, POLL_MS);
}

/* ---------------- render dispatch ---------------- */

function render() {
  const r = S.room;
  $('#pill-code').classList.remove('hidden');
  $('#pill-code b').textContent = S.code;
  $('#pill-brand').classList.toggle('hidden', !r.brand);
  $('#pill-brand').textContent = r.brand;
  $('#pill-bidders').classList.toggle('hidden', r.phase === 'setup');

  const key = [r.phase, r.current_lot, r.reveal_step].join(':');
  if (key === S.view) return update();
  S.view = key;
  ({ setup: viewLots,
     lobby: viewLobby, preview: viewPreview, lot: viewLot, sold: viewSold, reveal: viewReveal })[r.phase](r);
  update();
}

/** Cheap refresh of live numbers; never rebuilds forms. */
function update() {
  $('#pill-bidders b').textContent = S.bidders.length;
  const r = S.room;
  if (r.phase === 'lobby') {
    const el = $('#joined-n'); if (el) countTo(el, S.bidders.length, 300);
    const w = $('#joined-word'); if (w) w.textContent = S.bidders.length === 1 ? 'person' : 'people';
    const names = $('#joined-names'), key = S.bidders.map(b => b.bidder).join();
    if (names && S.bidders.length && key !== S.namesKey) {
      S.namesKey = key;
      names.innerHTML = S.bidders.map((b, i) => `<span class="paddle-chip"><b>#${i + 1}</b> ${esc(b.nickname || 'Bidder')}</span>`).join('');
    }
  }
  if (r.phase === 'lot') drawStanding();
}

function tick() {
  const r = S.room;
  if (!r || r.phase !== 'lot') return;
  const left = Math.max(0, (new Date(r.lot_ends_at).getTime() - serverNow()) / 1000);
  const t = $('#timer');
  if (t) {
    t.textContent = Math.ceil(left);
    t.classList.toggle('low', left <= 5);
    $('#time-bar').style.width = (left / LOT_SECONDS * 100) + '%';
  }
  if (left <= 0 && !S.locking) closeLot();
}

/* ---------------- setup: lots ---------------- */

function blankLot(maker) { return { title: '', image_url: '', text: '', maker }; }

function viewLots() {
  const r = S.room;
  if (!r.lots.length) r.lots = [blankLot('AI'), blankLot('Hybrid'), blankLot('Human')];
  app.innerHTML = `
  <div class="wrap">
    ${stepsBar(0)}
    <div class="eyebrow">Step 1 · The catalogue</div>
    <h1>What's going under the hammer?</h1>
    <p class="muted">Add 2–4 versions of the same ad. The audience will never see who made which, until the reveal.</p>
    <div class="card" style="max-width:520px">
      <label for="brand">Brand or campaign name</label>
      <input id="brand" type="text" maxlength="60" placeholder="e.g. Oat & Ember winter campaign" value="${esc(r.brand)}">
    </div>
    <hr class="rule">
    <div class="grid" id="lots"></div>
    <div class="row" style="margin-top:22px">
      <button class="btn" id="add-lot">+ Add a lot</button>
      <span class="spacer"></span>
      <span class="status err" id="lots-err"></span>
      <button class="btn primary big" id="to-est">Done: get the code &amp; QR →</button>
    </div>
  </div>`;
  $('#brand').addEventListener('input', e => { r.brand = e.target.value; saveSoon({ brand: r.brand }); });
  $('#add-lot').addEventListener('click', () => {
    if (r.lots.length >= 4) return;
    r.lots.push(blankLot(MAKERS[r.lots.length % 3])); drawLots(); saveLotsSoon();
  });
  $('#to-est').addEventListener('click', async () => {
    const err = validateLots();
    $('#lots-err').textContent = err || '';
    if (err) return;
    clearTimeout(saveTimer); pending = {};
    $('#to-est').disabled = true;
    // Shuffle the running order so lot position gives nothing away.
    const lots = shuffle(cleanLots());
    await save({ brand: r.brand.trim(), lots, estimates: [], phase: 'lobby', current_lot: 0, reveal_step: 0, lot_ends_at: null })
      .catch(() => ($('#to-est').disabled = false));
    setParam('step', null);
    render();
  });
  drawLots();
}

function drawLots() {
  const r = S.room;
  const box = $('#lots');
  box.innerHTML = r.lots.map((l, i) => `
    <div class="card lot-edit" data-i="${i}">
      ${r.lots.length > 2 ? `<button class="x" data-act="del" title="Remove lot">×</button>` : ''}
      <div class="lot-num">Lot ${i + 1}</div>
      <label>Title</label>
      <input type="text" data-f="title" maxlength="60" placeholder="e.g. Version ${String.fromCharCode(65 + i)}" value="${esc(l.title)}">
      <label>Image or video</label>
      <div class="thumb-box">${thumbInner(l)}</div>
      <div class="row" style="margin-top:8px">
        <label class="btn ghost" style="margin:0;padding:8px 14px;font-size:.9rem">📷 Upload
          <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime,video/*" data-act="file" hidden></label>
        <span class="status small" data-status></span>
      </div>
      <input type="url" data-f="image_url" placeholder="…or paste an image or video (.mp4) URL" value="${esc(l.image_url)}" style="margin-top:8px">
      <label>Ad text (optional)</label>
      <textarea data-f="text" maxlength="280" placeholder="Headline or copy shown with the image">${esc(l.text)}</textarea>
      <div class="secret" style="margin-top:12px">
        <label>🔒 Who made it? Hidden from the audience</label>
        <select data-f="maker">${MAKERS.map(m => `<option value="${m}" ${l.maker === m ? 'selected' : ''}>${MAKER_LABEL[m]}</option>`).join('')}</select>
      </div>
    </div>`).join('');
  $('#add-lot').disabled = r.lots.length >= 4;

  box.querySelectorAll('.lot-edit').forEach(card => {
    const i = +card.dataset.i;
    card.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', () => {
        r.lots[i][inp.dataset.f] = inp.value.trim();
        if (inp.dataset.f === 'image_url') { delete r.lots[i].media; refreshThumb(card, r.lots[i]); }
        saveLotsSoon();
      });
    });
    card.querySelector('[data-act=del]')?.addEventListener('click', () => { r.lots.splice(i, 1); drawLots(); saveLotsSoon(); });
    card.querySelector('[data-act=file]').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      const st = card.querySelector('[data-status]');
      const video = file.type.startsWith('video/');
      if (file.size > MAX_UPLOAD_MB * 1e6) {
        st.textContent = `Too big (${Math.round(file.size / 1e6)} MB). Max ${MAX_UPLOAD_MB} MB: compress it or paste a link.`;
        e.target.value = ''; return;
      }
      st.textContent = video ? `Uploading video (${Math.round(file.size / 1e6)} MB)…` : 'Uploading…';
      try {
        const url = await uploadMedia(file);
        r.lots[i].image_url = url;
        r.lots[i].media = video ? 'video' : 'image';
        card.querySelector('[data-f=image_url]').value = url;
        refreshThumb(card, r.lots[i]);
        st.textContent = 'Uploaded ✓';
        saveLotsSoon();
      } catch (err) { console.error(err); st.textContent = 'Upload failed: ' + (err.message || err); }
    });
  });
}

function thumbInner(l) {
  return l.image_url ? mediaHtml(l, 'thumb', 'thumb') : `<div class="thumb empty">No image or video yet</div>`;
}

function refreshThumb(card, lot) {
  card.querySelector('.thumb-box').innerHTML = thumbInner(lot);
}

/** Downscale big photos before upload so phones on venue wifi load them quickly. */
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 800_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
    return blob ? new File([blob], 'image.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function uploadMedia(file) {
  const f = await shrink(file);
  const fallback = f.type.startsWith('video/') ? 'mp4' : 'jpg';
  const ext = (f.name.includes('.') ? f.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') : '') || fallback;
  const path = `${S.code}/${Math.round(serverNow())}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage.from('lots').upload(path, f, { contentType: f.type || 'image/jpeg', upsert: false });
  if (error) throw error;
  return sb.storage.from('lots').getPublicUrl(path).data.publicUrl;
}

function cleanLots() {
  return S.room.lots.map(l => ({
    title: l.title.trim(), image_url: l.image_url.trim(), text: (l.text || '').trim(), maker: l.maker,
    ...(l.media ? { media: l.media } : {}),
  }));
}

function validateLots() {
  const lots = S.room.lots;
  if (lots.length < 2) return 'Add at least 2 lots.';
  for (let i = 0; i < lots.length; i++) {
    if (!lots[i].title.trim()) return `Lot ${i + 1} needs a title.`;
    if (!lots[i].image_url.trim()) return `Lot ${i + 1} needs an image or video.`;
  }
  return '';
}

let saveTimer = null, pending = {};
function saveSoon(patch) {
  Object.assign(pending, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { const p = pending; pending = {}; save(p).catch(() => {}); }, 600);
}
function saveLotsSoon() { saveSoon({ lots: cleanLots() }); }

function stepsBar(on) {
  const names = ['1 · Add your ads', '2 · Share the code', '3 · Run the auction'];
  return `<div class="steps">${names.map((n, i) => `<span class="${i === on ? 'on' : i < on ? 'done' : ''}">${i < on ? '✓ ' : ''}${n}</span>`).join('')}</div>`;
}

function siteHost() { const u = new URL('.', location.href); return (u.host + u.pathname).replace(/\/$/, ''); }

function qrSvg(url, cell = 8) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 1, scalable: true });
}

/* ---------------- lobby ---------------- */

function joinUrl() { return new URL('bid.html?room=' + S.code, location.href).href; }

function viewLobby() {
  const r = S.room;
  app.innerHTML = `
  <div class="wrap">
    ${stepsBar(1)}
    <div class="lobby">
      <div class="qr">${qrSvg(joinUrl(), 10)}</div>
      <div>
        <div class="eyebrow">${esc(r.brand || 'Tonight’s sale')} · ${r.lots.length} ads under the hammer</div>
        <h1 style="font-size:clamp(2rem,4vw,3.4rem)">Grab a paddle.</h1>
        <p style="font-size:1.3rem">Scan the QR code, or go to <b class="gold">${esc(siteHost())}</b> and enter the code:</p>
        <div class="code-big">${S.code}</div>
        <hr class="rule">
        <div class="joined"><b id="joined-n">0</b> <span id="joined-word">people</span> joined</div>
        <div class="paddles" id="joined-names"><span class="muted">Waiting for the first person to join…</span></div>
        <div class="row" style="margin-top:24px">
          <button class="btn primary big" id="go">Start the auction →</button>
          <span class="muted small">Start whenever everyone's in. People can still join late.</span>
        </div>
      </div>
    </div>
  </div>`;
  $('#go').addEventListener('click', () => { $('#go').disabled = true; startLot(0); });
  S.namesKey = '';
}

function catalogueHtml(lots) {
  return `<div class="catalogue">${lots.map((l, i) => `
    <div class="cat-item">
      ${mediaHtml(l)}
      <div class="meta"><div class="lotno">Lot ${i + 1}</div><div class="serif" style="font-size:1.25rem">${esc(l.title)}</div>
      ${l.text ? `<div class="muted small">${esc(l.text)}</div>` : ''}</div>
    </div>`).join('')}</div>`;
}

function viewPreview() {
  const r = S.room;
  app.innerHTML = `
  <div class="wrap">
    <div class="eyebrow">${esc(r.brand || 'Tonight’s sale')} · The catalogue</div>
    <h1>Tonight's lots</h1>
    <p style="font-size:1.3rem" class="muted">Everyone has <b class="gold">${TOTAL_POINTS} points</b> to spend on the ads they'd trust most. Spend them wisely: there are ${r.lots.length} lots and you can't go back.</p>
    ${catalogueHtml(r.lots)}
    <div class="row" style="margin-top:30px; justify-content:flex-end">
      <button class="btn primary big" id="start">Open bidding on Lot 1 →</button>
    </div>
  </div>`;
  $('#start').addEventListener('click', () => startLot(0));
}

/* ---------------- lots ---------------- */

const SNIPE_SECONDS = 5;    // a new top bid in the last 5 s resets the clock to 5 s…
const MAX_EXTRA_SECONDS = 30; // …but a lot never runs more than 30 s over

async function startLot(i) {
  S.locking = false;
  S.topKey = '';
  S.extra = 0;
  const ends = new Date(serverNow() + LOT_SECONDS * 1000).toISOString();
  await save({ phase: 'lot', current_lot: i, lot_ends_at: ends });
  render();
}

function viewLot(r) {
  const l = r.lots[r.current_lot];
  app.innerHTML = `
  <div class="stage">
    <div class="art">
      ${mediaHtml(l, 'stage')}
      ${l.text ? `<div class="adtext">“${esc(l.text)}”</div>` : ''}
    </div>
    <div class="side">
      <div class="eyebrow">Lot ${r.current_lot + 1} of ${r.lots.length}</div>
      <div class="lot-title">${esc(l.title)}</div>
      <div class="bar-time"><div id="time-bar" style="width:100%"></div></div>
      <div class="timer" id="timer">${LOT_SECONDS}</div>
      <div class="stat-label">seconds left</div>
      <hr class="rule">
      <div class="stat-label">Current bid</div>
      <div class="bigpts" id="top-pts" data-val="0">0</div>
      <div class="leader" id="leader"><span class="muted">No bids yet. Who'll open?</span></div>
      <ol class="ladder" id="ladder"></ol>
    </div>
  </div>
  <div class="host-bar"><button class="btn ghost" id="hammer">Bring down the hammer now</button></div>`;
  $('#hammer').addEventListener('click', closeLot);
  startVideos(app);
  drawStanding();
  tick();
}

/** Live: highest bid, who holds it, and the bid ladder. Also guards against last-second sniping. */
function drawStanding() {
  const r = S.room;
  const { top, list } = lotStanding(S.bids, r.current_lot);
  const key = top ? `${top.bidder}:${top.points}` : '';
  const el = $('#top-pts');
  if (!el) return;
  countTo(el, top ? top.points : 0, 400);
  if (key !== S.topKey) {
    const fresh = S.topKey !== undefined && key;
    S.topKey = key;
    $('#leader').innerHTML = top
      ? `<span class="gold">${esc(who(S.bidders, top))}</span> <span class="muted">holds the bid</span>`
      : `<span class="muted">No bids yet. Who'll open?</span>`;
    $('#ladder').innerHTML = list.slice(0, 5).map((b, i) =>
      `<li class="${i === 0 ? 'top' : ''}"><span>${esc(who(S.bidders, b))}</span><b>${b.points}</b></li>`).join('');
    if (fresh) {
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      // Real auctioneers don't drop the hammer on a fresh bid: give the room a few more seconds.
      const left = new Date(r.lot_ends_at).getTime() - serverNow();
      if (left > 0 && left < SNIPE_SECONDS * 1000 && (S.extra || 0) < MAX_EXTRA_SECONDS * 1000) {
        const add = SNIPE_SECONDS * 1000 - left;
        S.extra = (S.extra || 0) + add;
        save({ lot_ends_at: new Date(serverNow() + SNIPE_SECONDS * 1000).toISOString() }).catch(() => {});
      }
    }
  }
}

async function closeLot() {
  if (S.locking || S.room.phase !== 'lot') return;
  S.locking = true;
  try {
    await save({ phase: 'sold' }); // locks bids via RLS
  } catch { S.locking = false; return; }
  S.bids = await fetchBids(S.code).catch(() => S.bids);
  render();
}

function viewSold(r) {
  const i = r.current_lot;
  const last = i >= r.lots.length - 1;
  const { top } = lotStanding(S.bids, i);
  app.innerHTML = `
  <div class="overlay" id="sold">
    <div id="callout"></div>
    <div id="sold-after" class="hidden">
      <div class="sold-line">Lot ${i + 1} <span class="muted">·</span> <i>${esc(r.lots[i].title)}</i></div>
      ${top
        ? `<div class="sold-line">SOLD to <b class="gold">${esc(who(S.bidders, top))}</b> for <b class="gold" id="sold-pts">${top.points}</b> points</div>`
        : `<div class="sold-line muted">No bids. The lot is passed.</div>`}
    </div>
  </div>
  <div class="host-bar sold-bar hidden" id="sold-bar">
    <button class="btn primary big" id="next">${last ? 'On to the results →' : `Next: Lot ${i + 2} →`}</button>
  </div>`;
  $('#next').addEventListener('click', async () => {
    if (last) { await save({ phase: 'reveal', reveal_step: 0 }); render(); }
    else startLot(i + 1);
  });
  if (S.soldShown.has(i)) return showSoldAfter();
  S.soldShown.add(i);
  runGavel().then(showSoldAfter);
}

async function runGavel() {
  const c = $('#callout');
  const say = (html, cls = '') => { if (c) c.innerHTML = `<div class="callout ${cls}">${html}</div>`; };
  say('Going once…'); await sleep(1300);
  say('Going twice…'); await sleep(1300);
  if (!c) return;
  c.innerHTML = `<div class="gavel swing">🔨</div><div class="callout sold">SOLD!</div>`;
  await sleep(380);
  $('#sold')?.classList.add('shake');
  await sleep(900);
}

function showSoldAfter() {
  const el = $('#sold-after'); if (!el) return;
  el.classList.remove('hidden');
  $('#sold')?.classList.add('done');
  $('#sold-bar')?.classList.remove('hidden'); // shrink the gavel so the Next button always fits
  const c = $('#callout');
  if (c && !c.querySelector('.sold')) c.innerHTML = `<div class="gavel">🔨</div><div class="callout sold" style="animation:none">SOLD!</div>`;
  const p = $('#sold-pts');
  if (p) { const v = +p.textContent; p.dataset.val = 0; countTo(p, v, 900); }
}

/* ---------------- reveal ---------------- */

function results() { return computeResults(S.room, S.bids); }

function viewReveal(r) {
  const step = r.reveal_step;
  const res = results();
  const titles = ['The results', 'Who made what?', "Auctioneer's notes"];
  const body = [revealRanking, revealMakers, revealNotes][Math.min(step, 2)](r, res);
  app.innerHTML = `
  <div class="wrap">
    <div class="eyebrow">${esc(r.brand || 'The reveal')} · ${Math.min(step, 2) + 1} / 3</div>
    <h1>${titles[Math.min(step, 2)]}</h1>
    ${body}
  </div>
  <div class="host-bar">
    ${step > 0 ? '<button class="btn ghost" id="prev">←</button>' : ''}
    ${step < 2 ? `<button class="btn primary big" id="next">${['Lift the curtain →', "Auctioneer's notes →"][step]}</button>`
               : '<a class="btn primary big" href="host.html">New auction</a>'}
  </div>`;
  $('#next')?.addEventListener('click', async () => { await save({ reveal_step: step + 1 }); render(); });
  $('#prev')?.addEventListener('click', async () => { await save({ reveal_step: step - 1 }); render(); });
  requestAnimationFrame(() => requestAnimationFrame(() => animateReveal(step, res)));
}

function soldLine(res, i) {
  const t = res.lots[i].top;
  return t ? `SOLD to <b class="gold">${esc(who(S.bidders, t))}</b> for <b class="gold">${t.points}</b>` : '<span class="muted">Unsold</span>';
}

function revealRanking(r, res) {
  if (!res.grand) return `<p class="muted" style="font-size:1.3rem">No bids came in. Every lot went unsold.</p>`;
  const order = r.lots.map((_, i) => i).sort((a, b) => res.totals[b] - res.totals[a]);
  const max = Math.max(...res.totals, 1);
  return `<div class="reveal-list">${order.map(i => `
    <div class="rank ${i === res.winner ? 'win' : ''}">
      ${mediaHtml(r.lots[i])}
      <div><div class="name">${i === res.winner ? '🏆 ' : ''}Lot ${i + 1} · ${esc(r.lots[i].title)}</div>
        <div class="bar"><div data-w="${(res.totals[i] / max) * 100}"></div></div>
        <div class="muted" style="margin-top:6px">${soldLine(res, i)}${res.lots[i].count > 1 ? ` · ${res.lots[i].count} bidders` : ''}</div></div>
      <div class="pts">${res.totals[i]}<small>points</small></div>
    </div>`).join('')}</div>
    <p class="muted" style="margin-top:20px">${res.bidders} bidders took part.</p>`;
}

function revealMakers(r, res) {
  return `
  <div class="curtain" id="curtain"><div></div><div></div></div>
  <div class="flips">${r.lots.map((l, i) => `
    <div class="flip" data-i="${i}">
      <div class="face">${mediaHtml(l)}<div class="meta"><div class="lot-num">Lot ${i + 1}</div><div class="serif" style="font-size:1.2rem">${esc(l.title)}</div></div></div>
      <div class="face back ${esc(l.maker)}">
        <div class="muted small">Lot ${i + 1} · ${esc(l.title)}</div>
        <div class="maker">${MAKER_LABEL[l.maker] || esc(l.maker)}</div>
        <div style="margin-top:10px">${i === res.winner && res.grand ? '🏆 ' : ''}${soldLine(res, i)}</div>
      </div>
    </div>`).join('')}</div>`;
}

function revealNotes(r, res) {
  return `<ol class="notes">${auctioneerNotes(r, res, S.bidders).map((n, i) => `<li style="animation-delay:${i * 0.5}s">${n}</li>`).join('')}</ol>`;
}

function animateReveal(step) {
  if (step === 0) app.querySelectorAll('.rank .bar > div').forEach((d, k) => setTimeout(() => (d.style.width = d.dataset.w + '%'), 150 + k * 250));
  if (step === 1) {
    setTimeout(() => $('#curtain')?.classList.add('up'), 300);
    app.querySelectorAll('.flip').forEach((f, k) => setTimeout(() => f.classList.add('on'), 1700 + k * 700));
    setTimeout(() => $('#curtain')?.remove(), 2000);
  }
}

/* ---------------- misc ---------------- */

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

boot();
