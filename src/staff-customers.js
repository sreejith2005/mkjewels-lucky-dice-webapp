// Staff portal, Customers tab: everyone who played and filled in the form. Read-only, so it never redeems anything.
// Customer details stay in memory only (never in browser storage), and clear() removes them when staff sign out.
import { $, esc, prettyDate, time12 } from './lib/ui.js';

const FILTERS = [['ALL', 'All'], ['ACTIVE', 'Active'], ['REDEEMED', 'Used'], ['EXPIRED', 'Expired'], ['ENQUIRY', 'Enquiries'], ['VISIT', 'Store visits']];
const STATUS = { ACTIVE: 'Active', REDEEMED: 'Used', EXPIRED: 'Expired' };
const VISIT = { STORE_VISIT_BOOKED: 'Visit booked', VISITED: 'Visited' };
const APPT = { CONFIRMED: 'Booked', CANCELLED: 'Cancelled', VISITED: 'Visited', WALK_IN: 'Walk-in' };
const FRESH_MS = 120000;   // opening the tab again after this long reloads the list

// Staff can edit the Sheet by hand, so show anything that isn't a normal date as it is.
const day = (s) => (/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(s || '') ? prettyDate(s.slice(0, 10)) : s || '');
const when = (s) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s || '') ? `${day(s)}, ${time12(s.slice(11, 16))}` : day(s));
const slot = (s) => (/^\d{2}:\d{2}$/.test(s || '') ? time12(s) : s || '');
const people = (n) => `${n.toLocaleString('en-IN')} customer${n === 1 ? '' : 's'}`;

export function customersTab(call) {
  const host = $('#cu-list'), more = $('#cu-more'), note = $('#cu-note'), input = $('#cu-q');
  let q = '', filter = 'ALL', next = '', shown = 0, counts = null, loadedAt = 0;
  let run = 0;   // goes up with every load and on clear(), so late replies are ignored
  const byCode = new Map();

  /* ---------- list ---------- */
  function paintFilters() {
    $('#cu-filters').innerHTML = FILTERS.map(([id, label]) => `<button class="chip${id === filter ? ' on' : ''}" type="button" data-filter="${id}" aria-pressed="${id === filter}">${label}${counts ? ` <b>${Number(counts[id] || 0).toLocaleString('en-IN')}</b>` : ''}</button>`).join('');
  }
  function message(title, text, retry) {
    host.innerHTML = `<div class="card empty-rec"><p class="display">${esc(title)}</p><p class="hint">${esc(text)}</p>${retry ? '<button class="btn btn-gold" type="button" data-retry>Try again</button>' : ''}</div>`;
  }
  const failText = (err) => (err.message === 'Unknown action.' ? 'This needs the latest backend (Code.gs). Please ask your admin to deploy it.' : err.message);

  async function load(add) {
    const mine = ++run;
    more.disabled = true;
    if (!add) {
      next = ''; shown = 0; loadedAt = 0; byCode.clear(); more.hidden = true; note.textContent = '';
      host.innerHTML = '<div class="card empty-rec" role="status"><span class="spinner big"></span><p class="hint">Loading customers…</p></div>';
    } else more.textContent = 'Loading…';
    try {
      const res = await call('staffCustomers', { q, filter, before: next });
      if (mine !== run) return;
      counts = res.counts; next = res.next; loadedAt = add ? loadedAt : Date.now();
      paintFilters();
      res.customers.forEach((c) => byCode.set(c.couponCode, c));
      shown += res.customers.length;
      const html = res.customers.map((c) => `<details class="cu-row" data-code="${esc(c.couponCode)}"><summary>${summary(c)}</summary><div class="cu-body"></div></details>`).join('');
      if (add) host.insertAdjacentHTML('beforeend', html);   // keeps opened customers open
      else if (html) host.innerHTML = html;
      else message('No customers found', q || filter !== 'ALL' ? 'Try another search or filter.' : 'Customers appear here after they play and fill in the form.');
      note.textContent = res.total ? (next ? `Showing ${shown.toLocaleString('en-IN')} of ${people(res.total)}` : people(res.total)) : '';
      more.hidden = !next;
      more.textContent = 'Show more';
    } catch (err) {
      if (mine !== run) return;
      if (add) { more.textContent = 'Couldn’t load more. Try again'; note.textContent = failText(err); } else message('Couldn’t load customers', failText(err), true);
    } finally { if (mine === run) more.disabled = false; }
  }

  function summary(c) {
    const tags = [`<span class="cu-tag" data-status="${esc(c.status)}">${esc(STATUS[c.status] || c.status)}</span>`];
    if (c.enquired) tags.push('<span class="cu-tag">Enquiry</span>');
    if (VISIT[c.visitStatus]) tags.push(`<span class="cu-tag">${VISIT[c.visitStatus]}</span>`);
    return `<span class="cu-name"><b>${esc(c.name)}</b><small>${esc(c.mobile)}</small></span>
      <span class="cu-place">${esc(c.city)}<small>${esc(c.pincode)}</small></span>
      <span class="cu-dice">${esc(c.dice.join(' + '))}<small>Total ${esc(c.total)}</small></span>
      <span class="cu-offer">${esc(c.offer)}%</span>
      <span class="cu-tags">${tags.join('')}</span>
      <span class="cu-date">${esc(day(c.issuedOn))}<small class="mono">${esc(c.couponCode)}</small></span>`;
  }

  /* ---------- one customer ---------- */
  const facts = (rows) => `<dl class="cu-facts">${rows.filter(([, v]) => v).map(([k, v, html]) => `<div><dt>${k}</dt><dd>${html ? v : esc(v)}</dd></div>`).join('')}</dl>`;
  const block = (title, html) => `<h3 class="eyebrow">${title}</h3>${html}`;

  function body(c, d) {
    const place = [c.city, c.state, c.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');
    const basics = facts([
      ['Mobile', `<a href="tel:${esc(c.mobile.replace(/[^\d+]/g, ''))}">${esc(c.mobile)}</a>`, true],
      ['City', place], ['PIN code', c.pincode], ['Birthday', day(c.birthday)], ['Anniversary', day(c.anniversary)],
      ['Invited by', c.invitedBy], ['Came from', c.source], ['Customer ID', c.customerId]
    ]);
    const red = d && d.redemption;
    const used = red ? (red.channel === 'ONLINE' ? 'Online' : ['Store', red.branch].filter(Boolean).join(', ')) : '';
    const coupon = facts([
      ['Coupon code', c.couponCode], ['Discount', `${c.offer}% off making charges`], ['Winning dice', `${c.dice.join(' + ')} = ${c.total}${c.jackpot ? ' (jackpot)' : ''}`],
      ['Played', when(c.playedAt)], ['Coupon issued', day(c.issuedOn)], ['Valid until', day(c.expiresOn)], ['Status', STATUS[c.status] || c.status],
      ['Used on', when(c.redeemedAt)], ['Used at', used], ['Redeemed by', c.redeemedBy]
    ]);
    return block('Customer', basics) + block('Coupon', coupon) + `<div class="cu-extra">${d ? extra(c, d) : ''}</div>`;
  }

  function extra(c, d) {
    let out = '';
    if (d.rolls.length) {
      const best = d.rolls.findIndex((r) => r.offer === c.offer && r.dice.join() === c.dice.join());
      out += block('Dice rolls', `<ol class="cu-rolls">${d.rolls.map((r, i) => `<li${i === best ? ' class="cu-best"' : ''}><span>${esc(r.dice.join(' + '))} = ${esc(r.total)}</span><b>${esc(r.offer)}%</b>${i === best ? '<small>Best roll</small>' : ''}</li>`).join('')}</ol>`);
    }
    const e = d.enquiry;
    if (e) out += block('Online enquiry', facts([['Interested in', e.interests.join(', ')], ['Contact by', e.method], ['Preferred time', [day(e.date), e.time].filter(Boolean).join(', ')], ['Sent', when(e.submittedAt)], ['Notes', e.notes]]));
    d.visits.forEach((v) => {
      out += block('Store visit', facts([['Status', APPT[v.status] || v.status], ['Store', [v.branch, v.city].filter(Boolean).join(', ')], ['Date and time', [day(v.date), slot(v.time)].filter(Boolean).join(', ')], ['Interested in', v.interests.join(', ')], ['Booking ID', v.id], ['Notes', v.notes]]));
    });
    return out;
  }

  async function openRow(row) {
    const code = row.dataset.code, c = byCode.get(code);
    if (!c || row.dataset.state) return;   // already loaded or loading
    row.dataset.state = 'loading';
    const box = $('.cu-body', row);
    box.innerHTML = body(c, null);
    $('.cu-extra', box).innerHTML = '<p class="hint cu-wait" role="status"><span class="spinner"></span>Loading rolls, enquiry and visits…</p>';
    try {
      const d = await call('staffCustomer', { couponCode: code });
      if (!row.isConnected) return;
      byCode.set(code, d.customer);   // newer than the list
      $('summary', row).innerHTML = summary(d.customer);
      box.innerHTML = body(d.customer, d);
      row.dataset.state = 'done';
    } catch (err) {
      if (!row.isConnected) return;
      delete row.dataset.state;
      $('.cu-extra', box).innerHTML = `<p class="err">${esc(failText(err))}</p><button class="btn btn-ghost btn-sm" type="button" data-again>Try again</button>`;
    }
  }

  /* ---------- actions ---------- */
  host.addEventListener('toggle', (e) => { if (e.target.open) openRow(e.target); }, true);   // toggle doesn't bubble
  host.addEventListener('click', (e) => {
    if (e.target.closest('[data-retry]')) load();
    else if (e.target.closest('[data-again]')) openRow(e.target.closest('.cu-row'));
  });
  more.addEventListener('click', () => load(true));
  $('#cu-refresh').addEventListener('click', () => load());
  $('#cu-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b || b.dataset.filter === filter) return;
    filter = b.dataset.filter; paintFilters();
    $(`[data-filter=${filter}]`, $('#cu-filters')).focus();
    load();
  });
  const search = () => { const v = input.value.trim(); if (v !== q) { q = v; load(); } };
  $('#cu-search').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); search(); });
  input.addEventListener('input', () => { if (!input.value.trim()) search(); });   // cleared: show everyone again
  paintFilters();

  return {
    open() { if (Date.now() - loadedAt > FRESH_MS) load(); },
    stale() { loadedAt = 0; },
    clear() {
      run++; q = ''; filter = 'ALL'; next = ''; shown = 0; counts = null; loadedAt = 0; byCode.clear();
      host.innerHTML = ''; note.textContent = ''; input.value = ''; more.hidden = true; more.disabled = false; more.textContent = 'Show more';
      paintFilters();
    }
  };
}
