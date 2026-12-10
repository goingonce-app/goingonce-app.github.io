import qrcode from 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';
import {
  sb, serverNow, $, esc, getParam, setParam, randomCode, cleanCode, shuffle, fetchRoom, fetchBids, fetchBidders,
  totalsByLot, toShares, argmax, countTo, sleep, MAKERS, MAKER_LABEL, mediaHtml, startVideos, MAX_UPLOAD_MB,
} from './shared.js';
import { LOT_SECONDS, POLL_MS, TOTAL_POINTS } from './config.js';

const app = $('#app');
const S = {
  code: null,
  room: null,
  bids: [],
  bidders: [],
  view: '',            // key of what is currently drawn, to avoid redrawing forms
  setupStep: getParam('step') === 'estimates' ? 'estimates' : 'lots',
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

  const key = [r.phase, r.current_lot, r.reveal_step, S.setupStep].join(':');
  if (key === S.view) return update();
  S.view = key;
  ({ setup: r => S.setupStep === 'lots' ? viewLots() : viewEstimates(),
     lobby: viewLobby, preview: viewPreview, lot: viewLot, sold: viewSold, reveal: viewReveal })[r.phase](r);
  update();
}

/** Cheap refresh of live numbers; never rebuilds forms. */
function update() {
  $('#pill-bidders b').textContent = S.bidders.length;
  const r = S.room;
  if (r.phase === 'lobby') {
    const el = $('#joined-n'); if (el) countTo(el, S.bidders.length, 300);
    const names = $('#joined-names');
    if (names) names.textContent = S.bidders.slice(-8).map(b => b.nickname || 'Anonymous').join(' · ');
  }
  if (r.phase === 'lot') {
    const lotBids = S.bids.filter(b => b.lot === r.current_lot && b.points > 0);
    const total = lotBids.reduce((a, b) => a + b.points, 0);
    const el = $('#lot-total'); if (el) countTo(el, total);
    const c = $('#lot-bidders'); if (c) c.textContent = `${lotBids.length} of ${S.bidders.length}`;
  }
  if (r.phase === 'sold') {
    const p = $('#sold-pts');
    if (p && !$('#sold-after').classList.contains('hidden')) countTo(p, lotTotal(r.current_lot));
  }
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
      <button class="btn primary big" id="to-est">Next: sealed estimates →</button>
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
    // A changed number of lots makes older estimates meaningless.
    const estimates = r.estimates.filter(e => e.split.length === r.lots.length);
    await save({ brand: r.brand.trim(), lots: cleanLots(), estimates });
    S.setupStep = 'estimates'; setParam('step', 'estimates'); render();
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
  const names = ['1 · Catalogue', '2 · Sealed estimates', '3 · Lobby'];
  return `<div class="steps">${names.map((n, i) => `<span class="${i === on ? 'on' : i < on ? 'done' : ''}">${i < on ? '✓ ' : ''}${n}</span>`).join('')}</div>`;
}

/* ---------------- setup: sealed estimates ---------------- */

function viewEstimates() {
  const r = S.room;
  const even = evenSplit(r.lots.length);
  app.innerHTML = `
  <div class="wrap">
    ${stepsBar(1)}
    <div class="eyebrow">Step 2 · Sealed estimates</div>
    <h1>Seal your gut feeling.</h1>
    <p class="muted">Each teammate guesses how the room's ${TOTAL_POINTS} points will split across the lots. Pass the laptop around; each estimate is sealed as soon as it's saved.</p>
    <div class="row" style="align-items:flex-start; gap:28px">
      <div class="card" style="flex:1; min-width:300px; max-width:520px">
        <label for="est-name">Teammate name</label>
        <input id="est-name" type="text" maxlength="30" placeholder="e.g. Sam">
        <div style="margin-top:14px">
          ${r.lots.map((l, i) => `
            <div class="est-row">
              <div><span class="lot-num">Lot ${i + 1}</span> ${esc(l.title)} <span class="muted small">(${esc(l.maker)})</span></div>
              <input type="number" min="0" max="100" step="1" inputmode="numeric" data-i="${i}" value="${even[i]}">
            </div>`).join('')}
        </div>
        <div class="row" style="margin-top:12px">
          <div>Total: <span class="counter" id="est-sum">100</span> / 100</div>
          <span class="spacer"></span>
          <button class="btn primary" id="seal">Seal it ✉️</button>
        </div>
        <div class="status err" id="est-err"></div>
      </div>
      <div style="flex:1; min-width:280px">
        <h3>Sealed envelopes <span class="muted" id="env-count"></span></h3>
        <div class="envelopes" id="envelopes"></div>
      </div>
    </div>
    <hr class="rule">
    <div class="row">
      <button class="btn ghost" id="back">← Edit lots</button>
      <span class="spacer"></span>
      <span class="status err" id="open-err"></span>
      <button class="btn primary big" id="open">Shuffle lots &amp; open the lobby →</button>
    </div>
  </div>`;
  const inputs = [...app.querySelectorAll('.est-row input')];
  const sumNow = () => inputs.reduce((a, i) => a + (parseInt(i.value, 10) || 0), 0);
  const refresh = () => {
    const s = sumNow(), el = $('#est-sum');
    el.textContent = s;
    el.className = 'counter ' + (s === 100 ? 'ok' : 'bad');
  };
  inputs.forEach(i => i.addEventListener('input', refresh));
  refresh();
  $('#seal').addEventListener('click', async () => {
    const name = $('#est-name').value.trim();
    const split = inputs.map(i => Math.max(0, Math.min(100, parseInt(i.value, 10) || 0)));
    const sum = split.reduce((a, b) => a + b, 0);
    if (!name) return ($('#est-err').textContent = 'Add a name first.');
    if (sum !== 100) return ($('#est-err').textContent = `The split must add up to exactly 100 (now ${sum}).`);
    if (r.estimates.some(e => e.name.toLowerCase() === name.toLowerCase())) return ($('#est-err').textContent = `${name} already sealed an estimate.`);
    $('#est-err').textContent = '';
    await save({ estimates: [...r.estimates, { name, split }] });
    $('#est-name').value = '';
    inputs.forEach((i, k) => (i.value = even[k]));
    refresh(); drawEnvelopes(); $('#est-name').focus();
  });
  $('#back').addEventListener('click', () => { S.setupStep = 'lots'; setParam('step', null); render(); });
  $('#open').addEventListener('click', openLobby);
  drawEnvelopes();
}

function evenSplit(n) {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

function drawEnvelopes() {
  const r = S.room;
  $('#env-count').textContent = `(${r.estimates.length})`;
  $('#envelopes').innerHTML = r.estimates.length
    ? r.estimates.map((e, i) => `<div class="envelope"><button class="del" data-i="${i}" title="Remove">×</button>${esc(e.name)}</div>`).join('')
    : `<p class="muted">No envelopes yet. Add at least one to compare gut vs. room.</p>`;
  $('#envelopes').querySelectorAll('.del').forEach(b => b.addEventListener('click', async () => {
    if (!confirm(`Tear up ${r.estimates[b.dataset.i].name}'s envelope?`)) return;
    await save({ estimates: r.estimates.filter((_, i) => i !== +b.dataset.i) });
    drawEnvelopes();
  }));
}

async function openLobby() {
  const r = S.room;
  if (!r.estimates.length) return ($('#open-err').textContent = 'Seal at least one estimate first.');
  // Shuffle the running order so lot position gives nothing away; keep each estimate aligned with its lot.
  const order = shuffle(r.lots.map((_, i) => i));
  const lots = order.map(i => r.lots[i]);
  const estimates = r.estimates.map(e => ({ name: e.name, split: order.map(i => e.split[i]) }));
  setParam('step', null);
  await save({ lots, estimates, phase: 'lobby', current_lot: 0, reveal_step: 0, lot_ends_at: null });
  render();
}

/* ---------------- lobby / preview ---------------- */

function joinUrl() { return new URL('bid.html?room=' + S.code, location.href).href; }

function viewLobby() {
  const qr = qrcode(0, 'M');
  qr.addData(joinUrl());
  qr.make();
  app.innerHTML = `
  <div class="wrap">
    <div class="lobby">
      <div class="qr">${qr.createSvgTag({ cellSize: 10, margin: 1, scalable: true })}</div>
      <div>
        <div class="eyebrow">${esc(S.room.brand || 'Tonight’s sale')} · Lots shuffled ✓</div>
        <h1 style="font-size:clamp(2rem,4vw,3.4rem)">Grab a paddle.</h1>
        <p style="font-size:1.4rem">Scan the code, or go to <b class="gold">${esc(new URL('bid.html', location.href).host + new URL('bid.html', location.href).pathname)}</b> and enter:</p>
        <div class="code-big">${S.code}</div>
        <hr class="rule">
        <div class="joined"><b id="joined-n">0</b> bidders in the room</div>
        <p class="muted" id="joined-names"></p>
        <div class="row" style="margin-top:20px">
          <button class="btn primary big" id="go">Show the catalogue →</button>
        </div>
      </div>
    </div>
  </div>`;
  $('#go').addEventListener('click', async () => { await save({ phase: 'preview' }); render(); });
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

async function startLot(i) {
  S.locking = false;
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
      <div class="bigpts" id="lot-total" data-val="0">0</div>
      <div class="stat-label">points bid</div>
      <div style="margin-top:18px; font-size:1.3rem"><span id="lot-bidders" class="gold">0</span> <span class="muted">paddles bidding</span></div>
    </div>
  </div>
  <div class="host-bar"><button class="btn ghost" id="hammer">Bring down the hammer now</button></div>`;
  $('#hammer').addEventListener('click', closeLot);
  startVideos(app);
  tick();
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

function lotTotal(i) { return S.bids.filter(b => b.lot === i).reduce((a, b) => a + b.points, 0); }

function viewSold(r) {
  const i = r.current_lot;
  const last = i >= r.lots.length - 1;
  app.innerHTML = `
  <div class="overlay" id="sold">
    <div id="callout"></div>
    <div id="sold-after" class="hidden">
      <div class="sold-line">Lot ${i + 1} <span class="muted">·</span> <i>${esc(r.lots[i].title)}</i></div>
      <div class="sold-line" id="sold-for">SOLD for <b class="gold" id="sold-pts">${lotTotal(i)}</b> points</div>
      <div style="margin-top:36px">
        <button class="btn primary big" id="next">${last ? 'On to the reveal →' : `Next: Lot ${i + 2} →`}</button>
      </div>
    </div>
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
  const c = $('#callout');
  if (c && !c.querySelector('.sold')) c.innerHTML = `<div class="gavel">🔨</div><div class="callout sold" style="animation:none">SOLD!</div>`;
  const total = lotTotal(S.room.current_lot);
  if (!total) { $('#sold-for').innerHTML = '<span class="muted">No bids. The lot is passed.</span>'; return; }
  const p = $('#sold-pts'); p.dataset.val = 0; countTo(p, total, 900);
}

/* ---------------- reveal ---------------- */

function results() {
  const r = S.room;
  const totals = totalsByLot(S.bids, r.lots.length);
  const shares = toShares(totals);
  const grand = totals.reduce((a, b) => a + b, 0);
  const winner = argmax(totals);
  const teams = r.estimates.map(e => {
    const diffs = e.split.map((g, i) => g - shares[i]);
    const error = Math.round(diffs.reduce((a, d) => a + Math.abs(d), 0) / 2);
    const pick = argmax(e.split);
    // "Called it" = the lot this teammate rated highest really was (joint) top of the room.
    return { ...e, diffs, error, pick, called: grand > 0 && totals[pick] === totals[winner] };
  });
  return { totals, shares, grand, winner, teams };
}

function viewReveal(r) {
  const step = r.reveal_step;
  const res = results();
  const titles = ['The results', 'Who made what?', 'Open the envelopes', "Auctioneer's notes"];
  const body = [revealRanking, revealMakers, revealEnvelopes, revealNotes][step](r, res);
  app.innerHTML = `
  <div class="wrap">
    <div class="eyebrow">${esc(r.brand || 'The reveal')} · ${step + 1} / 4</div>
    <h1>${titles[step]}</h1>
    ${body}
  </div>
  <div class="host-bar">
    ${step > 0 ? '<button class="btn ghost" id="prev">←</button>' : ''}
    ${step < 3 ? `<button class="btn primary big" id="next">${['Lift the curtain →', 'Open the envelopes →', "Auctioneer's notes →"][step]}</button>`
               : '<a class="btn primary big" href="host.html">New auction</a>'}
  </div>`;
  $('#next')?.addEventListener('click', async () => { await save({ reveal_step: step + 1 }); render(); });
  $('#prev')?.addEventListener('click', async () => { await save({ reveal_step: step - 1 }); render(); });
  requestAnimationFrame(() => requestAnimationFrame(() => animateReveal(step, res)));
}

function revealRanking(r, res) {
  if (!res.grand) return `<p class="muted" style="font-size:1.3rem">No bids came in. Every lot went unsold.</p>`;
  const order = r.lots.map((_, i) => i).sort((a, b) => res.totals[b] - res.totals[a]);
  const max = Math.max(...res.totals, 1);
  return `<div class="reveal-list">${order.map(i => `
    <div class="rank ${i === res.winner ? 'win' : ''}">
      ${mediaHtml(r.lots[i])}
      <div><div class="name">${i === res.winner ? '🏆 ' : ''}Lot ${i + 1} · ${esc(r.lots[i].title)}</div>
        <div class="bar"><div data-w="${(res.totals[i] / max) * 100}"></div></div></div>
      <div class="pts">${res.totals[i]}<small>${res.shares[i]}% of points</small></div>
    </div>`).join('')}</div>
    <p class="muted" style="margin-top:20px">${res.grand} points from ${new Set(S.bids.filter(b => b.points > 0).map(b => b.bidder)).size} bidders.</p>`;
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
        <div style="margin-top:10px">${i === res.winner && res.grand ? '🏆 ' : ''}<b class="gold">${res.shares[i]}%</b> of the room's points</div>
      </div>
    </div>`).join('')}</div>`;
}

function revealEnvelopes(r, res) {
  if (!r.estimates.length) return `<p class="muted">No sealed estimates this time.</p>`;
  return `<div class="env-results">${res.teams.map((t, k) => `
    <div class="letter" style="animation-delay:${k * 0.25}s">
      <span class="stamp ${t.called ? 'yes' : 'no'}" style="animation-delay:${0.6 + k * 0.25}s">${t.called ? '✅ Called it' : '❌ Gut was wrong'}</span>
      <h3>${esc(t.name)}</h3>
      <table><tr><th>Lot</th><th>Guess</th><th>Room</th><th>Gap</th></tr>
      ${r.lots.map((l, i) => `<tr><td>${i + 1} · ${esc(l.maker)}</td><td>${t.split[i]}</td><td>${res.shares[i]}</td><td>${t.diffs[i] > 0 ? '+' : ''}${t.diffs[i]}</td></tr>`).join('')}
      </table>
      <p style="margin:10px 0 0"><b>Off by ${t.error} points</b> <span style="opacity:.7">(points in the wrong place)</span></p>
    </div>`).join('')}</div>`;
}

function notes(r, res) {
  if (!res.grand) return ['No bids were placed, so the room gave no verdict. Run it again with a bigger crowd.'];
  const out = [];
  const w = r.lots[res.winner];
  const hasAI = r.lots.some(l => l.maker === 'AI');
  let n1 = `The room's favourite was Lot ${res.winner + 1}, “${esc(w.title)}”, the <b>${w.maker === 'AI' ? 'AI-made' : w.maker === 'Human' ? 'human-made' : 'hybrid'}</b> version, with ${res.shares[res.winner]}% of all points.`;
  if (hasAI) n1 += w.maker === 'AI'
    ? ' On this brief, AI was inside its frontier.'
    : ' On this brief, the AI version fell outside its frontier.';
  out.push(n1);

  const m = res.teams.length;
  const wrong = res.teams.filter(t => !t.called).length;
  if (!m) out.push('Nobody sealed an estimate, so there was no gut feeling to test this time.');
  else if (!wrong) out.push(`All ${m} teammate${m > 1 ? 's' : ''} backed the winner. That's rare: marketers pick the better-selling ad only about half the time.`);
  else out.push(`${wrong} of ${m} teammate${m > 1 ? 's' : ''} backed the wrong lot. Gut feeling is a hypothesis, not a result.`);

  if (m) {
    const avg = r.lots.map((_, i) => Math.round(res.teams.reduce((a, t) => a + t.split[i], 0) / m));
    const gaps = avg.map((a, i) => Math.abs(a - res.shares[i]));
    const g = argmax(gaps);
    out.push(gaps[g] === 0
      ? 'The team average matched the room exactly, lot for lot. Remarkable.'
      : `Biggest gap: the team expected Lot ${g + 1} (${r.lots[g].maker}) to take ${avg[g]}% of points; the room gave it ${res.shares[g]}%. That's ${gaps[g]} points of blind spot.`);
  } else {
    const byMaker = {};
    r.lots.forEach((l, i) => (byMaker[l.maker] = (byMaker[l.maker] || 0) + res.shares[i]));
    out.push('Points by maker: ' + Object.entries(byMaker).map(([k, v]) => `${k} ${v}%`).join(', ') + '.');
  }
  return out;
}

function revealNotes(r, res) {
  return `<ol class="notes">${notes(r, res).map((n, i) => `<li style="animation-delay:${i * 0.5}s">${n}</li>`).join('')}</ol>`;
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
