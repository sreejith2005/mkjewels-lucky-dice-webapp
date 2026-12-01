import './styles/app.css';
import './styles/staff.css';
import { api } from './api.js';
import { PREVIEW } from './config.js';
import { $, $$, esc, toast, prettyDate } from './lib/ui.js';
import { installErrorReporting } from './lib/errors.js';
import { customersTab } from './staff-customers.js';

installErrorReporting('staff');

const KEY = 'mk_staff_session';
let session = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { return null; } })();
let scanner = null, scanning = false, starting = false, busy = false, tab = 'scan';

if (PREVIEW) {
  const r = $('#preview-ribbon'); r.hidden = false;
  r.innerHTML = 'Preview mode · demo logins: <b>ADMIN01 / 246810</b> · <b>STORE01 / 135790</b> (Bandra) · <b>ONLINE01 / 112233</b>';
}

function show() {
  const on = !!session;
  $('#s-login').hidden = on; $('#s-work').hidden = !on; $('#logout').hidden = !on;
  $('#who').textContent = on ? `${session.staff.name} · ${session.staff.branch === 'ALL' ? 'All branches' : branchName(session.staff.branch)}` : 'STAFF PORTAL';
}
const branchName = (id) => ((session && session.branches) || []).find((b) => b.id === id)?.name || id;

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('button[type=submit]', e.target); btn.disabled = true; $('#login-err').textContent = '';
  try {
    const res = await api('staffLogin', { staffId: $('#l-id').value, pin: $('#l-pin').value });
    session = { token: res.token, staff: res.staff, branches: res.branches };
    sessionStorage.setItem(KEY, JSON.stringify(session));
    $('#l-pin').value = '';
    show();
  } catch (err) { $('#login-err').textContent = err.message; } finally { btn.disabled = false; }
});
/** Also removes the customer list from the page, so the next person on this device can't see it. */
function signOut() { stopCam(); session = null; sessionStorage.removeItem(KEY); customers.clear(); openTab('scan'); show(); }
$('#logout').addEventListener('click', () => { signOut(); renderEmpty(); });

async function call(action, payload) {
  const token = session && session.token;
  try { return await api(action, { staffToken: token, ...payload }); } catch (err) {
    // Ignore a late reply from an earlier sign-in.
    if (err.code === 'STAFF_AUTH' && session && session.token === token) { toast(err.message, 'error'); signOut(); }
    throw err;
  }
}

/* ---------------- tabs ---------------- */
const customers = customersTab(call);
function openTab(name) {
  if (name !== 'scan') stopCam();   // a scan redeems at once, so the camera never runs out of sight
  tab = name;
  $('#t-scan').hidden = name !== 'scan'; $('#t-customers').hidden = name !== 'customers';
  $$('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === name)));
}
$$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.tab === tab) return;
  openTab(b.dataset.tab);
  window.scrollTo(0, 0);
  if (tab === 'customers') customers.open();
}));

/* ---------------- camera ---------------- */
// A scan redeems at once, so the camera stops after every scan and only restarts when staff ask for the next one.
// Otherwise the same QR, still in view, would be read again and show "Already used" right after a success.
async function startCam() {
  if (busy || scanning || starting) return;
  starting = true;
  try {
    const { default: QrScanner } = await import('qr-scanner');
    if (!scanner) {
      scanner = new QrScanner($('#video'), (res) => {
        if (!scanning || busy || !session || tab !== 'scan') return;
        stopCam();
        if (navigator.vibrate) navigator.vibrate(30);
        redeemScan(res.data || res);
      }, { returnDetailedScanResult: true, preferredCamera: 'environment', maxScansPerSecond: 8, highlightScanRegion: false });
    }
    await scanner.start();
    if (!session || busy || tab !== 'scan') { scanner.stop(); return; }   // signed out or changed tab while it was starting
    scanning = true;
    $('#scanner').classList.add('live'); $('#cam-btn .lbl').textContent = 'Stop camera';
  } catch (e) { toast('Camera unavailable. Allow camera access or search manually.', 'error'); } finally { starting = false; }
}
function stopCam() { if (scanner) scanner.stop(); scanning = false; $('#scanner').classList.remove('live'); $('#cam-btn .lbl').textContent = 'Start camera'; }
$('#cam-btn').addEventListener('click', () => {
  if (scanning) stopCam();
  else if (!busy) { renderEmpty(); startCam(); }
});

/* ---------------- redeem ---------------- */
// One random ID per scan or tap, kept until the server gives a final answer. Retrying with the same ID is safe:
// if the coupon was redeemed but the reply was lost, the server returns that same success.
const attempts = new Map();
function attemptId(key) {
  if (!attempts.has(key)) attempts.set(key, 's' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
  return attempts.get(key);
}
const FINAL = { REDEEMED: 'Already used', EXPIRED: 'Expired', BAD_TOKEN: 'Not recognised', NOT_FOUND: 'Not recognised' };
const channelOf = (via) => (via === 'Online Claim QR' ? 'ONLINE' : 'STORE');
const fromRecord = (r) => ({ name: r.name, mobileEnd: String(r.mobile).slice(-4), offer: r.offer, couponCode: r.couponCode, at: r.redeemedAt });

async function scanCall(qr, scanId) {
  try { return (await call('staffScan', { qr, scanId })).redeemed; } catch (err) {
    if (err.message !== 'Unknown action.') throw err;
    // Older backend without staffScan: look the QR up, then redeem it.
    const { record: r, via } = await call('staffLookup', { query: qr });
    if (!/QR$/.test(via)) throw Object.assign(new Error('This QR code is not valid.'), { code: 'BAD_TOKEN' });
    return fromRecord((await call('staffRedeem', { couponCode: r.couponCode, channel: channelOf(via), scanId })).record);
  }
}
const redeemScan = (qr) => redeem(qr, (id) => scanCall(qr, id));
const redeemFound = (r, via) => redeem(r.couponCode, async (id) => fromRecord((await call('staffRedeem', { couponCode: r.couponCode, channel: channelOf(via), scanId: id })).record));

async function redeem(key, send) {
  if (busy) return;
  stopCam(); setBusy(true); showLoading('Redeeming…');
  try {
    const c = await send(attemptId(key));
    attempts.delete(key);
    showResult('ok', 'Redeemed', `${offerHtml(c)}${who(c)}<p class="hint">Redeemed ${esc(c.at)}. This coupon can’t be used again.</p>`);
    if (navigator.vibrate) navigator.vibrate([20, 60, 30]);
  } catch (err) {
    if (FINAL[err.code]) {
      attempts.delete(key);
      showResult('bad', FINAL[err.code], `<p class="hint">${esc(err.message)}</p>`);
    } else {
      showResult('bad', 'Not confirmed', `<p class="hint">${esc(err.message)}</p><p class="hint">Don’t give the discount yet. Tap Try again to check. The coupon can’t be redeemed twice.</p>`, () => redeem(key, send));
    }
  } finally { setBusy(false); customers.stale(); }
}

// The tabs are off too, so staff always see whether the coupon was redeemed.
function setBusy(on) { busy = on; [$('#cam-btn'), $('#search-form button'), ...$$('[data-tab]')].forEach((b) => { b.disabled = on; }); }
const offerHtml = (c) => `<p class="res-offer gold-text">${esc(c.offer)}%</p><p class="res-off">off making charges</p>`;
const who = (c) => `<p class="res-name">${esc(c.name)}</p><p class="hint">Mobile ending ${esc(c.mobileEnd)} · <span class="mono">${esc(c.couponCode)}</span></p>`;
function reveal() { if (window.innerWidth < 960) $('#record').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function showLoading(text) {
  $('#record').innerHTML = `<div class="card empty-rec"><span class="spinner big"></span><p class="hint">${esc(text)}</p></div>`;
  reveal();
}
function showResult(tone, title, body, retry) {
  $('#record').innerHTML = `<div class="card empty-rec scan-result ${tone}" role="status"><svg class="icon big-ic"><use href="#i-${tone === 'ok' ? 'check' : 'x'}"/></svg>
    <p class="display">${esc(title)}</p>${body}
    ${retry ? '<button class="btn btn-gold btn-lg btn-block" id="btn-retry" type="button">Try again</button>' : ''}
    <button class="btn ${retry ? 'btn-ghost' : 'btn-gold btn-lg'} btn-block" id="btn-next" type="button"><svg class="icon"><use href="#i-scan"/></svg>Scan next</button></div>`;
  if (retry) $('#btn-retry').onclick = retry;
  $('#btn-next').onclick = () => {
    renderEmpty(); $('#q').value = '';
    $('.scan-col').scrollIntoView({ behavior: 'smooth', block: 'start' });
    startCam();
  };
  reveal();
}

/* ---------------- search (when a QR can't be scanned) ---------------- */
// A typed number can match the wrong customer, so a search never redeems by itself: staff tap Redeem once.
$('#search-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#q').value.trim(); if (q) lookup(q); });

async function lookup(query) {
  if (busy) return;
  stopCam(); setBusy(true); showLoading('Looking up…');
  try {
    const { record: r, via } = await call('staffLookup', { query });
    const c = fromRecord(r);
    if (r.couponStatus === 'ACTIVE') {
      $('#record').innerHTML = `<div class="card empty-rec scan-result">${offerHtml(c)}${who(c)}
        <button class="btn btn-gold btn-lg btn-block" id="btn-redeem" type="button">Redeem coupon</button><p class="hint">This can’t be undone.</p></div>`;
      $('#btn-redeem').onclick = () => redeemFound(r, via);
      reveal();
    } else if (r.couponStatus === 'REDEEMED') showResult('bad', 'Already used', `${who(c)}<p class="hint">Redeemed ${esc(r.redeemedAt)} by ${esc(r.redeemedBy)}.</p>`);
    else if (r.couponStatus === 'EXPIRED') showResult('bad', 'Expired', `${who(c)}<p class="hint">Expired on ${esc(prettyDate(r.expiresOn))}.</p>`);
    else showResult('bad', 'No coupon yet', `<p class="res-name">${esc(r.name)}</p><p class="hint">This customer hasn’t rolled the dice yet.</p>`);
  } catch (err) {
    showResult('bad', FINAL[err.code] || 'Search failed', `<p class="hint">${esc(err.message)}</p>`);
  } finally { setBusy(false); }
}

function renderEmpty() { $('#record').innerHTML = '<div class="card empty-rec"><p class="display gold-text">Ready to scan</p><p class="hint">Scan the customer’s QR code to redeem their coupon.</p></div>'; }

show();
