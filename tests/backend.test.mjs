// Runs the real backend/Code.gs inside the Apps Script emulator and checks every business rule.
import { readFileSync } from 'node:fs';
import { createGasRuntime } from '../src/gas-shim.js';

const src = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
let passed = 0, failed = 0;
const ok = (cond, msg) => { if (cond) { passed++; } else { failed++; console.error('  ✗ ' + msg); } };
const section = (t) => console.log('\n■ ' + t);

const rt = createGasRuntime(src);
rt.setup();
const call = (a, p) => rt.handleRequest_(a, p);
const sheet = (n) => rt.state.sheets[n];
const staffPin = sheet('Staff')[1][2];

section('Discount table — all 36 combinations');
const expected = { 2: 20, 3: 21, 4: 23, 5: 24, 6: 25, 7: 27, 8: 29, 9: 31, 10: 33, 11: 37, 12: 40 };
let top = 0;
for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
  const o = rt.offerFor_(a, b);
  ok(o === expected[a + b], `${a}+${b} → ${o}`);
  ok(o >= 20 && o <= 40, `range ${a}+${b}`);
  if (o === 40) { top++; ok(a === 6 && b === 6, '40% only on double six'); }
}
ok(top === 1, 'exactly one combination gives 40%');
console.log('  36/36 combinations map correctly; 40% only for 6+6');

section('Secure dice are fair (60,000 rolls)');
const freq = [0, 0, 0, 0, 0, 0, 0];
for (let i = 0; i < 60000; i++) freq[rt.secureDie_()]++;
for (let f = 1; f <= 6; f++) ok(Math.abs(freq[f] - 10000) < 450, `face ${f} frequency ${freq[f]}`);
console.log('  frequencies', freq.slice(1).join(' / '));

section('Registration validation');
const base = { name: '  Priya   Shah ', cc: '91', phone: '98765 43210', city: 'mumbai', pincode: '400050' };
const bad = [
  [{ phone: '12345' }, 'PHONE'], [{ phone: '5876543210' }, 'PHONE'], [{ phone: '9999999999' }, 'PHONE'],
  [{ name: '12345' }, 'NAME'], [{ name: '' }, 'NAME'], [{ pincode: '04005' }, 'PIN'], [{ pincode: '40005A' }, 'PIN'],
  [{ city: '' }, 'CITY'], [{ birthday: '2099-01-01' }, 'DOB'], [{ birthday: '2025-02-30' }, 'DATE'],
  [{ anniversary: '2999-01-01' }, 'ANNIV']
];
bad.forEach(([patch, code]) => { const r = call('register', { ...base, ...patch }); ok(!r.ok && r.code === code, `rejects ${JSON.stringify(patch)} (${r.code})`); });
const reg = call('register', { ...base, birthday: '1992-04-18' });
ok(reg.ok && reg.firstName === 'Priya' && !reg.returning && reg.result === null, 'valid registration accepted');
const p1 = sheet('Participants')[1];
const H = sheet('Participants')[0];
const col = (row, name) => row[H.indexOf(name)];
ok(col(p1, 'Customer_ID') === 'MKC-100001', 'Customer_ID MKC-100001');
ok(col(p1, 'Normalized_Mobile') === '919876543210', 'mobile normalized');
ok(col(p1, 'Full_Name') === 'Priya Shah' && col(p1, 'City') === 'Mumbai', 'name/city cleaned');
ok(col(p1, 'Birthday') === '1992-04-18' && col(p1, 'Anniversary') === '', 'dates stored, blank anniversary');
ok(col(p1, 'Marketing_Consent') === 'NO', 'marketing not pre-selected');
ok(col(p1, 'Terms_Accepted_At') === '', 'no terms checkbox → no acceptance timestamp recorded');

section('Duplicate prevention');
const reg2 = call('register', { ...base, phone: '+91 98765-43210'.replace('+91', ''), name: 'Priya S Shah' });
ok(reg2.ok && reg2.returning, 'same mobile recognised as returning');
ok(sheet('Participants').length === 2, 'no duplicate customer row');
ok(call('roll', { session: 'MKC-100001.forged' }).code === 'NO_SESSION', 'forged session rejected');
const roll1 = call('roll', { session: reg.session });
ok(roll1.ok && !roll1.existing, 'first roll succeeds');
const R = roll1.result;
ok(R.offer === expected[R.dice[0] + R.dice[1]] && R.total === R.dice[0] + R.dice[1], 'stored offer matches dice');
ok(/^MKLD-\d{4}-000001$/.test(R.couponCode), 'coupon code format ' + R.couponCode);
ok(R.onlineToken !== R.storeToken && R.onlineToken.length === 32, 'two distinct QR tokens');
const roll2 = call('roll', { session: reg.session });
ok(roll2.existing && roll2.result.couponCode === R.couponCode && roll2.result.dice.join() === R.dice.join(), 'second roll returns SAME result');
const reg3 = call('register', base);
ok(!reg3.ok && reg3.code === 'ALREADY_PLAYED', 'a mobile that already played cannot register again (' + reg3.code + ')');
ok(!JSON.stringify(reg3).includes(R.couponCode), 're-registering never reveals the existing coupon');
ok(call('restore', { session: reg.session }).result.onlineToken === R.onlineToken, 'refresh restores identical QR tokens');
const rawRow = sheet('Participants')[1].join('|');
ok(!rawRow.includes(R.onlineToken) && !rawRow.includes(R.storeToken), 'raw tokens are never stored (hash only)');

section('Referrals');
ok(/^[A-Z0-9]{8}$/.test(R.referralCode), 'every result carries a referral code ' + R.referralCode);
ok(call('referrer', { code: R.referralCode }).firstName === 'Priya', 'invite code resolves to the referrer first name');
ok(call('referrer', { code: 'NOPE1234' }).code === 'BAD_REF' && call('referrer', { code: '<x>' }).code === 'BAD_REF', 'unknown or malformed invite codes rejected');
const friend = call('register', { ...base, name: 'Anil Mehta', phone: '91234 56780', ref: R.referralCode.toLowerCase() });
ok(friend.ok, 'invited friend registers');
const PH = sheet('Participants')[0], prow = (name) => sheet('Participants').find((r) => r[PH.indexOf('Full_Name')] === name);
const fr = prow('Anil Mehta');
ok(fr[PH.indexOf('Referred_By_Customer_ID')] === 'MKC-100001' && fr[PH.indexOf('Referred_By_Name')].startsWith('Priya') && fr[PH.indexOf('Referred_By_Code')] === R.referralCode, 'friend is linked to the referrer');
ok(/^[A-Z0-9]{8}$/.test(fr[PH.indexOf('Referral_Code')]) && fr[PH.indexOf('Referral_Code')] !== R.referralCode, 'friend gets an own referral code');
call('register', { ...base, name: 'Ravi Self', phone: '90000 11122', ref: 'ZZZZ9999' });
ok(prow('Ravi Self')[PH.indexOf('Referred_By_Customer_ID')] === '', 'unknown invite code is ignored at registration');

section('QR tokens');
ok(call('resolve', { token: 'x'.repeat(32) }).code === 'BAD_TOKEN', 'invalid token rejected');
ok(call('resolve', { token: '../../etc' }).code === 'BAD_TOKEN', 'malformed token rejected');
const ro = call('resolve', { token: R.onlineToken }); const rs = call('resolve', { token: R.storeToken });
ok(ro.kind === 'ONLINE' && rs.kind === 'STORE', 'tokens resolve to their own workflow');
ok(ro.reward.couponCode === rs.reward.couponCode && !JSON.stringify(ro).includes('98765'), 'same coupon; no phone exposed');
ok(call('submitOnline', { token: R.storeToken, interests: ['Rings'], method: 'WhatsApp', date: ro.config.today, time: '10:00 – 12:00' }).code === 'WRONG_QR', 'store QR cannot submit online claim');

section('Online claim');
const today = ro.config.today;
ok(call('submitOnline', { token: R.onlineToken, interests: [], method: 'WhatsApp', date: today, time: '10:00 – 12:00' }).code === 'LIST', 'needs an interest');
ok(call('submitOnline', { token: R.onlineToken, interests: ['Rings'], method: 'Pigeon', date: today, time: '10:00 – 12:00' }).code === 'CHOICE', 'rejects unknown method');
ok(call('submitOnline', { token: R.onlineToken, interests: ['Rings'], method: 'WhatsApp', date: '2020-01-01', time: '10:00 – 12:00' }).code === 'DATE', 'rejects past date');
const oc = call('submitOnline', { token: R.onlineToken, interests: ['Rings', 'Hacked'], method: 'WhatsApp', date: today, time: '16:00 – 20:00', notes: '=HYPERLINK("x") <b>hi</b>' });
ok(oc.ok && oc.onlineClaim.id === 'OC-000001', 'online claim saved');
const ocRow = sheet('Online_Claims')[1]; const OH = sheet('Online_Claims')[0];
ok(ocRow[OH.indexOf('Product_Interest')] === 'Rings', 'unknown interests stripped');
ok(!ocRow[OH.indexOf('Notes')].startsWith('=') && !ocRow[OH.indexOf('Notes')].includes('<'), 'formula / HTML injection neutralised');
ok(ocRow[OH.indexOf('Lead_Status')] === 'NEW_CAMPAIGN_LEAD' && ocRow[OH.indexOf('Claim_Status')] === 'ONLINE_CLAIMED', 'claim + lead status set');
call('submitOnline', { token: R.onlineToken, interests: ['Necklace'], method: 'Phone call', date: today, time: '10:00 – 12:00' });
ok(sheet('Online_Claims').length === 2, 'resubmission updates, no duplicate lead');
ok(col(sheet('Participants')[1], 'Store_Visit_Status') !== 'VISITED', 'online claim does not mark visited');

section('Store booking');
const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const av = call('availability', { token: R.storeToken, branchId: 'BANDRA', date: tomorrow });
ok(av.ok && av.slots.length === 9 && av.slots.every(s => s.available), 'all slots open tomorrow');
ok(call('availability', { token: R.storeToken, branchId: 'BANDRA', date: '2020-01-01' }).slots.every(s => !s.available), 'past dates closed');
ok(call('bookStore', { token: R.storeToken, branchId: 'NOWHERE', date: tomorrow, time: '11:00' }).code === 'BRANCH', 'unknown branch rejected');
const bk = call('bookStore', { token: R.storeToken, branchId: 'BANDRA', date: tomorrow, time: '11:00', interests: ['Bridal Jewellery'] });
ok(bk.ok && bk.appointment.status === 'CONFIRMED' && bk.appointment.id === 'APT-000001', 'appointment confirmed');
const bk2 = call('bookStore', { token: R.storeToken, branchId: 'CGROAD', date: tomorrow, time: '15:00' });
ok(bk2.appointment.id === 'APT-000001' && bk2.appointment.reschedules === 1 && bk2.appointment.branch === 'C.G. Road', 'reschedule keeps same appointment ID');
ok(sheet('Store_Visits').length === 2, 'reschedule does not duplicate');
ok(call('resolve', { token: R.storeToken }).appointment.time === '15:00', 'same Store QR resolves to latest appointment');
// capacity: fill CGROAD 12:00 with 4 other customers
const others = [];
for (let i = 0; i < 5; i++) {
  const r = call('register', { ...base, phone: '91234567' + (10 + i), name: 'Guest ' + 'ABCDE'[i] });
  others.push(call('roll', { session: r.session }).result);
}
for (let i = 0; i < 4; i++) ok(call('bookStore', { token: others[i].storeToken, branchId: 'CGROAD', date: tomorrow, time: '12:00' }).ok, 'capacity booking ' + (i + 1));
ok(call('bookStore', { token: others[4].storeToken, branchId: 'CGROAD', date: tomorrow, time: '12:00' }).code === 'SLOT_FULL', 'overbooking prevented');
ok(call('availability', { token: others[4].storeToken, branchId: 'CGROAD', date: tomorrow }).slots.find(s => s.time === '12:00').available === false, 'full slot shown unavailable');
const cn = call('cancelStore', { token: others[0].storeToken });
ok(cn.appointment.status === 'CANCELLED', 'cancellation works');
ok(call('bookStore', { token: others[4].storeToken, branchId: 'CGROAD', date: tomorrow, time: '12:00' }).ok, 'cancelled slot frees capacity');

section('Staff portal');
ok(call('staffLookup', { staffToken: 'nope', query: R.couponCode }).code === 'STAFF_AUTH', 'unauthenticated staff blocked');
ok(call('staffLogin', { staffId: 'ADMIN01', pin: '000000' }).code === 'AUTH', 'wrong PIN rejected');
const lg = call('staffLogin', { staffId: 'admin01', pin: staffPin });
ok(lg.ok && lg.token, 'staff login');
let sharedOk = true;
for (let i = 0; i < 20; i++) sharedOk = sharedOk && call('staffLogin', { staffId: 'ADMIN01', pin: staffPin }).ok;
ok(sharedOk, 'shared login: 20 successful sign-ins in a row are not rate-limited');
const tampered = lg.token.replace(/^./, c => (c === 'a' ? 'b' : 'a'));
ok(call('staffLookup', { staffToken: tampered, query: R.couponCode }).code === 'STAFF_AUTH', 'tampered staff token rejected');
const scanUrl = `https://example.com/?c=store&t=${R.storeToken}`;
const lk = call('staffLookup', { staffToken: lg.token, query: scanUrl });
ok(lk.ok && lk.via === 'Store Visit QR' && lk.record.mobile === '+919876543210', 'staff scan of Store QR shows customer');
ok(lk.record.visitStatus !== 'VISITED' && lk.record.appointments[0].status === 'CONFIRMED', 'scanning alone does NOT mark visited');
ok(call('staffLookup', { staffToken: lg.token, query: '9876543210' }).record.couponCode === R.couponCode, 'mobile search');
ok(call('staffLookup', { staffToken: lg.token, query: 'APT-000001' }).ok, 'appointment ID search');
ok(call('staffLookup', { staffToken: lg.token, query: 'mkc-100001' }).ok, 'customer ID search');
const vs = call('staffVisit', { staffToken: lg.token, couponCode: R.couponCode, branchId: 'CGROAD' });
ok(vs.ok && vs.record.visitStatus === 'VISITED' && vs.record.appointments[0].status === 'VISITED', 'staff check-in marks VISITED');
ok(call('staffVisit', { staffToken: lg.token, couponCode: R.couponCode, branchId: 'CGROAD' }).code === 'VISITED', 'double check-in blocked');
const walk = call('staffVisit', { staffToken: lg.token, couponCode: others[1].couponCode.replace('', ''), branchId: 'ANDHERI' });
ok(walk.ok, 'check-in with appointment elsewhere works');
const w2 = call('staffVisit', { staffToken: lg.token, couponCode: others[3].couponCode, branchId: 'ZAVERI' });
ok(w2.ok, 'visit ok');
// walk-in without any appointment
const walkReg = call('register', { ...base, phone: '9000000001', name: 'Walk In' });
const walkRoll = call('roll', { session: walkReg.session }).result;
const wi = call('staffVisit', { staffToken: lg.token, couponCode: walkRoll.couponCode, branchId: 'ANDHERI' });
ok(wi.ok && wi.record.appointments[0].status === 'WALK_IN', 'walk-in registration');

section('Redemption');
ok(call('staffRedeem', { staffToken: lg.token, couponCode: R.couponCode, makingCharges: '-5' }).code === 'AMOUNT', 'negative amount rejected');
const rd = call('staffRedeem', { staffToken: lg.token, couponCode: R.couponCode, makingCharges: 20000, invoiceValue: 185000, invoiceNo: 'INV-77', channel: 'STORE', branchId: 'CGROAD' });
ok(rd.ok && rd.redemption.Discount_Amount === Math.round(20000 * R.offer) / 100 && rd.redemption.Final_Making_Charges === 20000 - Math.round(20000 * R.offer) / 100, 'discount maths on making charges only');
ok(rd.record.couponStatus === 'REDEEMED', 'coupon marked REDEEMED');
const again = call('staffRedeem', { staffToken: lg.token, couponCode: R.couponCode, channel: 'ONLINE' });
ok(!again.ok && again.code === 'REDEEMED', 'second redemption blocked (any channel)');
ok(call('submitOnline', { token: R.onlineToken, interests: ['Rings'], method: 'WhatsApp', date: today, time: '10:00 – 12:00' }).code === 'REDEEMED', 'redeemed coupon cannot be claimed again');
ok(call('bookStore', { token: R.storeToken, branchId: 'BANDRA', date: tomorrow, time: '11:00' }).code === 'REDEEMED', 'redeemed coupon cannot book again');
ok(sheet('Redemptions').length === 2, 'single redemption row');

section('Enquiry and booking lookups are skipped only when there is nothing to find');
const lkS = call('register', { ...base, phone: '9000000077', name: 'Lookup Guest' }).session, lkR = call('roll', { session: lkS }).result;
const lkRow = () => sheet('Participants').find((r) => r[H.indexOf('Coupon_Code')] === lkR.couponCode);
ok(lkR.onlineClaim === null && lkR.appointment === null, 'new coupon: no enquiry or booking');
call('submitOnline', { token: lkR.onlineToken, interests: ['Rings'], method: 'WhatsApp', date: today, time: '10:00 – 12:00' });
call('bookStore', { token: lkR.storeToken, branchId: 'ZAVERI', date: tomorrow, time: '11:00' });
const lk1 = call('restore', { session: lkS }).result;
ok(lk1.onlineClaim.method === 'WhatsApp' && lk1.appointment.branchId === 'ZAVERI', 'after an enquiry and a booking, both show');
ok(call('resolve', { token: lkR.onlineToken }).onlineClaim.method === 'WhatsApp' && call('resolve', { token: lkR.storeToken }).appointment.branchId === 'ZAVERI', 'both QR links show them too');
call('cancelStore', { token: lkR.storeToken });
ok(call('restore', { session: lkS }).result.appointment.status === 'CANCELLED', 'a cancelled booking still shows as cancelled');
lkRow()[H.indexOf('Online_Claim_Status')] = ''; lkRow()[H.indexOf('Store_Visit_Status')] = '';
ok(call('restore', { session: lkS }).result.onlineClaim && call('restore', { session: lkS }).result.appointment, 'a blank status is looked up');
lkRow()[H.indexOf('Online_Claim_Status')] = 'NOT_CLAIMED';   // the first attempt saved the enquiry but not the status
call('submitOnline', { token: lkR.onlineToken, interests: ['Rings'], method: 'Phone call', date: today, time: '10:00 – 12:00' });
ok(lkRow()[H.indexOf('Online_Claim_Status')] === 'ONLINE_CLAIMED' && call('restore', { session: lkS }).result.onlineClaim.method === 'Phone call', 'sending it again repairs a half-saved enquiry');

section('Staff scan redeems at once');
const sc = others[3], sid = (c) => 's' + c.repeat(31);
const pRow = (code) => sheet('Participants').find((r) => r[H.indexOf('Coupon_Code')] === code);
const qr = 'https://example.com/?c=store&t=' + sc.storeToken;
ok(call('staffScan', { qr, scanId: sid('a') }).code === 'STAFF_AUTH' && call('staffScan', { staffToken: tampered, qr, scanId: sid('a') }).code === 'STAFF_AUTH', 'nobody can redeem by scan without a staff sign-in');
call('resolve', { token: sc.storeToken });
ok(col(pRow(sc.couponCode), 'Coupon_Status') === 'ACTIVE', 'a customer opening the QR link never redeems it');
for (const q of [sc.couponCode, '9123456713', '', 'https://google.com', 'https://example.com/?t=' + 'x'.repeat(32)]) ok(call('staffScan', { staffToken: lg.token, qr: q, scanId: sid('a') }).code === 'BAD_TOKEN', 'scan accepts only a real QR token: ' + q);
const redRows = sheet('Redemptions').length;
const visitsBefore = JSON.stringify(sheet('Store_Visits'));
const s1 = call('staffScan', { staffToken: lg.token, qr, scanId: sid('a') });
ok(s1.ok && s1.redeemed.couponCode === sc.couponCode && s1.redeemed.offer === sc.offer, 'one scan redeems: no branch, no form');
ok(Object.keys(s1.redeemed).sort().join() === 'at,couponCode,mobileEnd,name,offer' && s1.redeemed.mobileEnd.length === 4, 'scan returns only the confirmation details');
ok(col(pRow(sc.couponCode), 'Coupon_Status') === 'REDEEMED' && col(pRow(sc.couponCode), 'Redeemed_At') && /^ADMIN01/.test(col(pRow(sc.couponCode), 'Redeemed_By')), 'sheet shows REDEEMED, when and by whom');
const RH = sheet('Redemptions')[0], rr = sheet('Redemptions')[redRows];
ok(sheet('Redemptions').length === redRows + 1 && rr[RH.indexOf('Channel')] === 'STORE' && rr[RH.indexOf('Branch')] === '' && rr[RH.indexOf('Scan_ID')] === sid('a'), 'one Redemptions row, branch left blank');
ok(JSON.stringify(sheet('Store_Visits')) === visitsBefore, 'scan does not touch Store_Visits');
const s2 = call('staffScan', { staffToken: lg.token, qr, scanId: sid('a') });
ok(s2.ok && s2.redeemed.at === s1.redeemed.at && sheet('Redemptions').length === redRows + 1, 'retry of the same scan returns the same success, with no second row');
ok(call('staffScan', { staffToken: lg.token, qr, scanId: sid('b') }).code === 'REDEEMED', 'a new scan of a used coupon is refused');
ok(call('staffScan', { staffToken: lg.token, qr: sc.onlineToken, scanId: sid('c') }).code === 'REDEEMED', 'its other QR is refused too');
ok(call('staffScan', { staffToken: lg.token, qr }).code === 'REDEEMED', 'no scan ID never matches an earlier redemption');
ok(call('staffScan', { staffToken: lg.token, qr: scanUrl, scanId: sid('a') }).code === 'REDEEMED', 'a scan ID only works for its own coupon');
pRow(sc.couponCode)[H.indexOf('Coupon_Status')] = 'ACTIVE';   // first attempt stopped between the two writes
ok(call('staffScan', { staffToken: lg.token, qr, scanId: sid('a') }).ok && col(pRow(sc.couponCode), 'Coupon_Status') === 'REDEEMED' && sheet('Redemptions').length === redRows + 1, 'retry finishes a half-saved redemption without a duplicate');
const on = call('staffScan', { staffToken: lg.token, qr: others[4].onlineToken, scanId: sid('d') });
ok(on.ok && sheet('Redemptions')[redRows + 1][RH.indexOf('Channel')] === 'ONLINE', 'Online Claim QR is recorded as ONLINE');

section('Scan_ID column on a live sheet');
const oldRt = createGasRuntime(src); oldRt.setup();
const oldCall = (a, p) => oldRt.handleRequest_(a, p);
const oR = oldCall('roll', { session: oldCall('register', base).session }).result;
const oT = oldCall('staffLogin', { staffId: 'ADMIN01', pin: oldRt.state.sheets.Staff[1][2] }).token;
oldRt.state.sheets.Redemptions = [oldRt.state.sheets.Redemptions[0].filter((h) => h !== 'Scan_ID')];
// New runtime on the same data = a fresh Apps Script execution
const liveRt = createGasRuntime(src, { load: () => JSON.parse(JSON.stringify(oldRt.state)), save: () => {} });
ok(liveRt.handleRequest_('staffScan', { staffToken: oT, qr: oR.storeToken, scanId: sid('e') }).ok && liveRt.state.sheets.Redemptions[0].at(-1) === 'Scan_ID' && liveRt.state.sheets.Redemptions[1].at(-1) === sid('e'), 'the column is added at the end automatically');

section('Expiry');
const ex = others[2];
const rowIdx = sheet('Participants').findIndex(r => r[H.indexOf('Coupon_Code')] === ex.couponCode);
sheet('Participants')[rowIdx][H.indexOf('Coupon_Expiry_Date')] = '2020-01-01';
ok(call('staffRedeem', { staffToken: lg.token, couponCode: ex.couponCode }).code === 'EXPIRED', 'expired coupon cannot be redeemed');
ok(call('staffScan', { staffToken: lg.token, qr: ex.storeToken, scanId: sid('f') }).code === 'EXPIRED', 'expired coupon cannot be redeemed by scan');
ok(call('resolve', { token: ex.onlineToken }).reward.status === 'EXPIRED', 'expired status shown');

section('Play first, form later');
const key = (c) => c.repeat(40);
const GR = () => sheet('Guest_Rolls'), PP = () => sheet('Participants');
const gcol = (row, name) => row[GR()[0].indexOf(name)];
const form = { name: 'Meera Jain', cc: '91', phone: '9811100001', city: 'Mumbai', pincode: '400050' };
ok(call('config', {}).config.playFirst === true, 'config tells the site that play-first is available');
ok(call('guestRoll', {}).code === 'BAD_PLAYER' && call('guestRoll', { player: 'short' }).code === 'BAD_PLAYER', 'a missing or weak device key is rejected');
ok(call('claimReward', { ...form, player: key('z') }).code === 'NO_ROLL', 'no claim without a roll');
const rowsBefore = PP().length, seqBefore = rt.state.props.SEQ_COUPON;
const g1 = call('guestRoll', { player: key('a'), dice: [6, 6], offer: 50 });
ok(g1.ok && !g1.existing && g1.roll.offer === expected[g1.roll.dice[0] + g1.roll.dice[1]], 'guest can roll without any details');
ok(Object.keys(g1).sort().join() === 'existing,ok,roll,rolls' && [g1.roll, ...g1.rolls].every((x) => Object.keys(x).sort().join() === 'dice,jackpot,offer,total'), 'guest rolls return ONLY dice, total, offer and jackpot');
ok(PP().length === rowsBefore && rt.state.props.SEQ_COUPON === seqBefore, 'no customer row and no coupon exist before the form');
const g2 = call('guestRoll', { player: key('a') });
ok(g2.existing && JSON.stringify([g2.roll, g2.rolls]) === JSON.stringify([g1.roll, g1.rolls]) && GR().length === 2, 'rolling again on the same device returns the same roll');
ok(!JSON.stringify(GR()).includes(key('a')), 'the device key itself is never stored');
['name', 'phone', 'city', 'pincode'].forEach((f) => {
  const r = call('claimReward', { ...form, [f]: '', player: key('a') });
  ok(!r.ok && !r.result && !r.session, 'no coupon without ' + f + ' (' + r.code + ')');
});
ok(PP().length === rowsBefore && rt.state.props.SEQ_COUPON === seqBefore, 'failed forms create nothing');
ok(call('roll', { session: 'GR-000001' }).code === 'NO_SESSION' && call('restore', { session: key('a') }).code === 'NO_SESSION', 'a device key or roll ID is not a session');
ok(call('claimReward', { ...base, player: key('a') }).code === 'ALREADY_PLAYED', 'a number that already has a coupon cannot claim another');
ok(gcol(GR()[1], 'Status') === 'UNCLAIMED', 'the roll stays available after that refusal');
const c1 = call('claimReward', { ...form, player: key('a'), dice: [6, 6], offer: 50, ref: R.referralCode });
ok(c1.ok && c1.result.dice.join() === g1.roll.dice.join() && c1.result.offer === g1.roll.offer, 'the claim uses the saved roll; dice or offer sent by the browser are ignored');
ok(/^MKLD-/.test(c1.result.couponCode) && c1.result.storeToken.length === 32, 'coupon and QR tokens are issued only now');
ok(call('resolve', { token: c1.result.storeToken }).reward.couponCode === c1.result.couponCode, 'the new QR works');
const cRow = PP()[PP().length - 1];
ok(col(cRow, 'Full_Name') === 'Meera Jain' && col(cRow, 'Game_ID') === 'GR-000001' && col(cRow, 'Referred_By_Customer_ID') === 'MKC-100001', 'details, roll ID and referral saved');
ok(gcol(GR()[1], 'Status') === 'CLAIMED' && gcol(GR()[1], 'Coupon_Code') === c1.result.couponCode, 'roll marked CLAIMED with its coupon');
ok(call('restore', { session: c1.session }).result.couponCode === c1.result.couponCode, 'the session restores the reward');
const rowsAfter = PP().length;
const c2 = call('claimReward', { ...form, player: key('a') });
ok(c2.ok && c2.existing && c2.result.couponCode === c1.result.couponCode && PP().length === rowsAfter, 'a retried claim returns the same coupon, not a second one');
const stolen = call('claimReward', { ...form, phone: '9811100002', player: key('a') });
ok(stolen.code === 'ROLL_USED' && !stolen.result && PP().length === rowsAfter, 'a claimed roll cannot be used for another number');
ok(call('guestRoll', { player: key('a') }).code === 'ROLL_USED', 'a claimed device key cannot be rolled again');
GR()[1][GR()[0].indexOf('Status')] = 'UNCLAIMED';
ok(call('claimReward', { ...form, player: key('a') }).result.couponCode === c1.result.couponCode && PP().length === rowsAfter, 'half-finished claim: a retry with the same number returns the same coupon');
GR()[1][GR()[0].indexOf('Status')] = 'CLAIMED';
GR()[1][GR()[0].indexOf('Status')] = 'UNCLAIMED';   // simulate a crash after the customer row was written
ok(call('claimReward', { ...form, phone: '9811100003', player: key('a') }).code === 'ROLL_USED' && PP().length === rowsAfter, 'half-finished claim: still only one coupon per roll');
call('guestRoll', { player: key('b') });
const again1 = call('claimReward', { ...form, player: key('b') });
ok(again1.code === 'ALREADY_PLAYED' && !JSON.stringify(again1).includes(c1.result.couponCode), 'a new roll on another device cannot give the same number a second coupon, or reveal the first');
const legacy = call('register', { ...form, phone: '9811100004', name: 'Legacy Guest' });
const c3 = call('claimReward', { ...form, phone: '9811100004', player: key('b') });
ok(legacy.ok && c3.ok && c3.session === legacy.session && PP().length === rowsAfter + 1, 'a number registered before this change (not rolled) can claim, without a duplicate row');
rt.CONFIG.CAMPAIGN_ACTIVE = false;
ok(call('guestRoll', { player: key('c') }).code === 'CLOSED' && call('claimReward', { ...form, player: key('b') }).code === 'CLOSED', 'no rolls or claims when the campaign is off');
rt.CONFIG.CAMPAIGN_ACTIVE = true;

section('Changing the discount table keeps discounts already won');
call('guestRoll', { player: key('p') });
const oldRoll = GR()[GR().length - 1];
Object.entries({ Dice_1: '5', Dice_2: '6', Dice_Total: '11', Offer_Percent: '45', Is_Jackpot: 'NO', All_Rolls: '' }).forEach(([k, v]) => { oldRoll[GR()[0].indexOf(k)] = v; });   // rolled under the old table
ok(rt.offerFor_(5, 6) === 37 && call('guestRoll', { player: key('p') }).roll.offer === 45, 'an unclaimed roll still shows its 45%, although 11 now gives 37%');
const kept = call('claimReward', { ...form, phone: '9811100008', player: key('p'), offer: 50, rolls: 3 });
ok(kept.ok && kept.result.offer === 45 && col(PP()[PP().length - 1], 'Offer_Percent') === '45', 'claiming it gives a 45% coupon, not 37% (and not 50% sent by the browser)');
ok(call('restore', { session: kept.session }).result.offer === 45 && call('resolve', { token: kept.result.storeToken }).reward.offer === 45, 'a coupon already issued keeps its discount');
const dash = sheet('Dashboard').map((r) => String(r[0])).filter((v) => /% OFF$/.test(v)).map((v) => parseInt(v, 10));
ok(dash.join() === '20,21,22,23,24,25,26,27,28,29,30,31,33,36,37,40,45,50', 'Dashboard counts new and earlier discounts, each once');

section('Three rolls, best one wins');
const gset = (row, o) => Object.entries(o).forEach(([k, v]) => { row[GR()[0].indexOf(k)] = v; });
const lastGame = () => GR()[GR().length - 1];
ok(call('config', {}).config.rollsPerGame === 3, 'config tells the site there are 3 rolls');
const t1 = call('guestRoll', { player: key('q') }), gamesNow = GR().length;
ok(t1.rolls.length === 3 && JSON.stringify(t1.rolls[0]) === JSON.stringify(t1.roll), '3 rolls, and `roll` is the first one (for older pages)');
ok(t1.rolls.every((x) => x.offer === expected[x.dice[0] + x.dice[1]] && x.total === x.dice[0] + x.dice[1] && x.jackpot === (x.total === 12)), 'every roll has the right total, discount and jackpot');
for (let i = 0; i < 5; i++) call('guestRoll', { player: key('q') });
ok(JSON.stringify(call('guestRoll', { player: key('q') }).rolls) === JSON.stringify(t1.rolls) && GR().length === gamesNow, 'asking again never gives more or different rolls');
ok(gcol(lastGame(), 'Offer_Percent') === String(t1.rolls[0].offer) || Number(gcol(lastGame(), 'Offer_Percent')) === t1.rolls[0].offer, 'until the claim, the dice columns show the first roll');

let nextPhone = 9822200001, nextKey = 0;
/** A new game with these saved rolls, claimed after throwing `rolls` of them. */
const play = (text, extra) => {
  const player = 'game' + String(++nextKey).padStart(40, '0'), phone = String(nextPhone++);
  call('guestRoll', { player });
  gset(lastGame(), { All_Rolls: text });
  const claim = (more) => call('claimReward', { ...form, phone, player, ...extra, ...more });
  return { player, phone, claim, res: claim(), row: GR().length - 1 };
};
const won = (x) => x.res.ok && x.res.result.dice.join('+') + '=' + x.res.result.offer;
const A = '1+1=20%, 6+5=37%, 3+4=27%';
ok(won(play(A, { rolls: 3 })) === '6+5=37', 'after 3 rolls, the best (2nd) wins');
ok(won(play('6+5=37%, 1+1=20%, 3+4=27%', { rolls: 3 })) === '6+5=37', 'the best can be the 1st');
const third = play('1+1=20%, 3+4=27%, 6+6=40%', { rolls: 3 });
ok(won(third) === '6+6=40' && third.res.result.jackpot === true, 'the best can be the 3rd, and a double six is the jackpot');
ok(won(play('2+6=29%, 6+2=29%, 4+4=29%', { rolls: 3 })) === '2+6=29', 'equal discounts: the earlier roll counts');
ok(won(play(A, { rolls: 1 })) === '1+1=20' && won(play(A, {})) === '1+1=20', 'claiming after 1 roll (or from an older page) uses only that roll');
ok(won(play('1+1=20%, 3+4=27%, 6+6=40%', { rolls: 2 })) === '3+4=27', 'claiming after 2 rolls uses the better of those two');
['9', 99, 1e9].forEach((n) => ok(won(play(A, { rolls: n })) === '6+5=37', `rolls: ${n} counts as 3`));
[0, -5, 'x', null, {}, 0.5].forEach((n) => ok(won(play(A, { rolls: n })) === '1+1=20', `rolls: ${JSON.stringify(n)} counts as 1`));
ok(won(play(A, { rolls: [6, 6], dice: [6, 6], offer: 40, All_Rolls: '6+6=40%' })) === '1+1=20', 'rolls or discounts made up by the browser are ignored');
ok(won(play('5+6=45%, 6+6=40%, 1+1=20%', { rolls: 3 })) === '5+6=45', 'each roll keeps its saved discount, even if a later table gives less');

const sv = play(A, { rolls: 2 }), svRow = GR()[sv.row], custRow = PP()[PP().length - 1];
ok(gcol(svRow, 'All_Rolls') === A && Number(gcol(svRow, 'Rolls_Used')) === 2 && Number(gcol(svRow, 'Dice_Total')) === 11 && Number(gcol(svRow, 'Offer_Percent')) === 37, 'Guest_Rolls records every roll, how many were used, and the winning dice');
ok(Number(col(custRow, 'Dice_Total')) === 11 && Number(col(custRow, 'Offer_Percent')) === 37 && col(custRow, 'Game_ID') === gcol(svRow, 'Roll_ID'), 'the customer row has the winning dice and the same game ID');
const gamesRows = PP().length, re = sv.claim({ rolls: 3 });
ok(re.ok && re.existing && re.result.couponCode === sv.res.result.couponCode && re.result.offer === 37 && PP().length === gamesRows, 'a retry returns the same coupon, whatever number of rolls it sends');
const up = play('1+1=20%, 3+4=27%, 6+6=40%', { rolls: 1 });
ok(up.res.result.offer === 20 && up.claim({ rolls: 3 }).result.offer === 20, 'a coupon already issued cannot be improved with more rolls');
gset(GR()[up.row], { Status: 'UNCLAIMED' });   // stopped after the customer row was written
ok(up.claim({ rolls: 3 }).result.offer === 20 && call('claimReward', { ...form, phone: '9822299999', player: up.player, rolls: 3 }).code === 'ROLL_USED', 'nor after a half-finished claim, and no other number can use the game');
ok(call('guestRoll', { player: sv.player }).code === 'ROLL_USED', 'no more rolls after the claim');
ok(sheet('Audit_Log').some((x) => x[2] === 'REWARD_CLAIMED' && /37% \| rolls: 1\+1=20%, 6\+5=37%$/.test(x[4])), 'the audit log lists the rolls used');

section('A single roll from before this change');
const single = (k, o) => { call('guestRoll', { player: key(k) }); gset(lastGame(), { Dice_1: '3', Dice_2: '4', Dice_Total: '7', Offer_Percent: '30', Is_Jackpot: 'NO', All_Rolls: '', ...o }); return lastGame(); };
const sg = single('r'), sgGames = GR().length;
const topped = call('guestRoll', { player: key('r') });
ok(topped.existing && topped.roll.offer === 30 && topped.rolls.length === 3 && topped.rolls[0].offer === 30 && GR().length === sgGames, 'it keeps its discount and gets 2 more rolls, in the same row');
ok(JSON.stringify(call('guestRoll', { player: key('r') }).rolls) === JSON.stringify(topped.rolls) && /^3\+4=30%, /.test(gcol(sg, 'All_Rolls')), 'only once');
single('s');
const direct = call('claimReward', { ...form, phone: '9822300001', player: key('s'), rolls: 3 });
ok(direct.ok && direct.result.offer === 30 && direct.result.dice.join() === '3,4', 'it can be claimed without more rolls');
single('t', { Status: 'CLAIMED' });
ok(call('guestRoll', { player: key('t') }).code === 'ROLL_USED' && gcol(lastGame(), 'All_Rolls') === '', 'a claimed one gets no more rolls');
const oldSheet = createGasRuntime(src); oldSheet.setup();
oldSheet.handleRequest_('guestRoll', { player: key('u') });
oldSheet.state.sheets.Guest_Rolls = oldSheet.state.sheets.Guest_Rolls.map((x) => x.slice(0, 14));   // the sheet as it is live today
const newExec = createGasRuntime(src, { load: () => JSON.parse(JSON.stringify(oldSheet.state)), save: () => {} });
const onOld = newExec.handleRequest_('guestRoll', { player: key('u') }), liveGR = newExec.state.sheets.Guest_Rolls;
ok(onOld.ok && onOld.rolls.length === 3 && liveGR[0].slice(-2).join() === 'All_Rolls,Rolls_Used' && liveGR.length === 2, 'the new columns are added to the end of the live sheet automatically');
const oldClaim = newExec.handleRequest_('claimReward', { ...form, player: key('u'), rolls: 3 });
ok(oldClaim.ok && oldClaim.result.offer === Math.max(...onOld.rolls.map((x) => x.offer)), 'and the best roll can be claimed there');

section('Form-first switch (Script Property FORM_FIRST = YES)');
const health = () => JSON.parse(rt.doGet().getContent());
ok(health().mode === 'play-first', 'default mode is play-first');
const before1 = call('guestRoll', { player: key('d') });
rt.state.props.FORM_FIRST = ' yes ';
ok(call('config', {}).config.playFirst === false && health().mode === 'form-first', 'YES (any case, spaces ignored) turns on form-first at once');
const rollsNow = GR().length;
const refused1 = call('guestRoll', { player: key('e') });
ok(refused1.code === 'FORM_FIRST' && !refused1.roll && GR().length === rollsNow, 'the server refuses new rolls without the form, even if the site is bypassed');
ok(call('claimReward', { ...form, phone: '9811100005', player: key('e') }).code === 'NO_ROLL', 'nothing to claim after a refused roll');
ok(call('guestRoll', { player: key('d') }).roll.offer === before1.roll.offer, 'an earlier unclaimed roll is still there');
const late = call('claimReward', { ...form, phone: '9811100006', player: key('d') });
ok(late.ok && late.result.offer === before1.roll.offer, 'and can still be claimed at the discount shown');
const ffReg = call('register', { ...form, phone: '9811100007' });
const ffRoll = call('roll', { session: ffReg.session });
ok(ffReg.ok && ffRoll.ok && /^MKLD-/.test(ffRoll.result.couponCode), 'form, then roll works');
ok(ffRoll.rolls.length === 3 && ffRoll.result.offer === Math.max(...ffRoll.rolls.map((x) => x.offer)), 'it also gives 3 rolls, with the coupon for the best one');
const ffAgain = call('roll', { session: ffReg.session });
ok(ffAgain.existing && !ffAgain.rolls && ffAgain.result.couponCode === ffRoll.result.couponCode && ffAgain.result.offer === ffRoll.result.offer, 'rolling again returns the same coupon, with no new rolls');
delete rt.state.props.FORM_FIRST;
ok(call('config', {}).config.playFirst === true && call('guestRoll', { player: key('e') }).ok, 'removing the property turns play-first back on');

section('Staff customer list');
const cr = createGasRuntime(src); cr.setup();
const cc = (a, p) => cr.handleRequest_(a, p), cs = (n) => cr.state.sheets[n];
const cTok = cc('staffLogin', { staffId: 'ADMIN01', pin: cs('Staff')[1][2] }).token;
const list = (p) => cc('staffCustomers', { staffToken: cTok, ...p }), one = (couponCode) => cc('staffCustomer', { staffToken: cTok, couponCode });
const listed = (p) => list(p).customers.map((x) => x.name).join();
ok(cc('staffCustomers', {}).code === 'STAFF_AUTH' && cc('staffCustomer', { couponCode: 'MKLD-2026-000001' }).code === 'STAFF_AUTH', 'nobody can see customer data without a staff sign-in');
ok(cc('staffCustomers', { staffToken: cTok.replace(/^./, (x) => (x === 'a' ? 'b' : 'a')) }).code === 'STAFF_AUTH', 'a changed staff token is refused');
const none = list();
ok(none.ok && none.customers.length === 0 && none.total === 0 && none.counts.ALL === 0 && none.next === '', 'an empty list works');
const cKey = (i) => 'cust' + String(i).padStart(40, '0');
const cust = (i, o, rolls) => {
  cc('guestRoll', { player: cKey(i) });
  cs('Guest_Rolls').at(-1)[cs('Guest_Rolls')[0].indexOf('All_Rolls')] = '3+4=27%, 6+5=37%, 6+6=40%';
  return cc('claimReward', { name: 'Guest', cc: '91', phone: String(9833300000 + i), city: 'Pune', pincode: '411001', player: cKey(i), rolls, ...o });
};
const asha = cust(1, { name: 'Asha Rao', city: 'Mumbai', pincode: '400050', birthday: '1990-05-01', source: 'whatsapp' }, 2);
const bina = cust(2, { name: 'Bina Shah', city: 'Ahmedabad', pincode: '380009', ref: asha.result.referralCode }, 3);
const chloe = cust(3, { name: 'Chloe Rao', cc: '44', phone: '7700900123', city: 'London', pincode: 'W1A 1AA' }, 1);
cc('guestRoll', { player: cKey(4) });
cc('register', { name: 'Never Rolled', cc: '91', phone: '9833300009', city: 'Pune', pincode: '411001' });
const all = list();
ok(all.customers.map((x) => x.name).join() === 'Chloe Rao,Bina Shah,Asha Rao' && all.total === 3, 'lists everyone who played, newest first, but not a game without the form or a customer who never rolled');
const a1 = all.customers[2];
ok(a1.mobile === '+91 9833300001' && a1.city === 'Mumbai' && a1.pincode === '400050' && a1.birthday === '1990-05-01' && a1.source === 'whatsapp', 'shows the mobile, city, PIN code and other details');
ok(a1.dice.join('+') === '6+5' && a1.total === 11 && a1.offer === 37 && a1.couponCode === asha.result.couponCode && a1.status === 'ACTIVE' && !a1.enquired, 'shows the winning dice, discount, coupon and status');
ok(all.customers[1].jackpot && all.customers[1].invitedBy === 'Asha Rao' && all.customers[1].source === '', 'shows the jackpot and who invited them');
const p0 = cs('Participants')[0];
const secrets = cs('Participants').slice(1).flatMap((x) => ['Online_Token_Hash', 'Store_Token_Hash', 'Referral_Code'].map((h) => x[p0.indexOf(h)]))
  .concat(asha.result.storeToken, asha.result.onlineToken, asha.session).filter(Boolean);
ok(secrets.length >= 12 && !secrets.some((x) => JSON.stringify([all, one(asha.result.couponCode)]).includes(x)), 'never includes QR tokens, their hashes, referral codes or sessions');
[['rao', 'Chloe Rao,Asha Rao'], ['RAO mumbai', 'Asha Rao'], ['ahmedabad', 'Bina Shah'], ['98333 00001', 'Asha Rao'], ['+91 98333-00002', 'Bina Shah'], ['09833300002', 'Bina Shah'],
  ['380009', 'Bina Shah'], ['w1a', 'Chloe Rao'], ['+44 7700', 'Chloe Rao'], [bina.result.couponCode.toLowerCase(), 'Bina Shah'], ['000003', 'Chloe Rao'],
  ['mkc-100001', 'Asha Rao'], ['nobody', ''], ['.*', ''], ['   ', 'Chloe Rao,Bina Shah,Asha Rao']
].forEach(([q, want]) => ok(listed({ q }) === want, `search "${q}" → ${listed({ q })}`));
ok(list({ q: 'rao' }).total === 2 && list({ q: 'rao' }).counts.ALL === 3, 'a search changes the total, not the overall counts');
const cDay = cc('config', {}).config.today, cNext = new Date(Date.parse(cDay) + 86400000).toISOString().slice(0, 10);
cc('submitOnline', { token: asha.result.onlineToken, interests: ['Rings'], method: 'WhatsApp', date: cDay, time: '10:00 – 12:00', notes: 'Call after 5' });
cc('bookStore', { token: bina.result.storeToken, branchId: 'BANDRA', date: cNext, time: '11:00' });
cc('staffScan', { staffToken: cTok, qr: bina.result.storeToken, scanId: 'customer-list-scan-1' });
cs('Participants').find((x) => x[p0.indexOf('Full_Name')] === 'Chloe Rao')[p0.indexOf('Coupon_Expiry_Date')] = '2020-01-01';
ok(JSON.stringify(list().counts) === JSON.stringify({ ALL: 3, ACTIVE: 1, REDEEMED: 1, EXPIRED: 1, ENQUIRY: 1, VISIT: 1 }), 'counts each group');
ok([['ACTIVE', 'Asha Rao'], ['REDEEMED', 'Bina Shah'], ['EXPIRED', 'Chloe Rao'], ['ENQUIRY', 'Asha Rao'], ['VISIT', 'Bina Shah']].every(([f, want]) => listed({ filter: f }) === want), 'each filter shows its group');
ok(['constructor', '__proto__', 'nope', null].every((f) => list({ filter: f }).total === 3) && listed({ filter: 'ACTIVE', q: 'bina' }) === '', 'unknown filters show everyone, and a search works with a filter');
cc('cancelStore', { token: bina.result.storeToken });
ok(list().counts.VISIT === 0, 'a cancelled visit is not counted');
const dataNow = () => JSON.stringify(['Participants', 'Guest_Rolls', 'Online_Claims', 'Store_Visits', 'Redemptions'].map(cs)), snap = dataNow();
const dA = one(asha.result.couponCode.toLowerCase()), dB = one(bina.result.couponCode), dC = one(chloe.result.couponCode);
ok(dA.rolls.map((x) => x.dice.join('+') + '=' + x.offer).join() === '3+4=27,6+5=37' && dB.rolls.length === 3 && dC.rolls.length === 1, 'details show every roll thrown, and never the unused ones');
ok(dA.enquiry.method === 'WhatsApp' && dA.enquiry.notes === 'Call after 5' && dA.visits.length === 0 && dA.redemption === null, 'details show the enquiry');
ok(dB.visits[0].branch === 'Bandra' && dB.visits[0].status === 'CANCELLED' && dB.redemption.channel === 'STORE' && dB.customer.redeemedBy.startsWith('ADMIN01') && dB.enquiry === null, 'and store visits and the redemption');
ok(one('MKLD-2020-999999').code === 'NOT_FOUND' && one('').code === 'NOT_FOUND', 'unknown coupon → NOT_FOUND');
ok(dataNow() === snap, 'looking at customers changes nothing');
ok(cs('Audit_Log').some((x) => x[2] === 'STAFF_CUSTOMERS_VIEWED' && x[1] === 'ADMIN01') && cs('Audit_Log').some((x) => x[2] === 'STAFF_CUSTOMER_VIEWED' && x[3] === asha.result.couponCode), 'but every view is in the audit log');
ok(!cs('Audit_Log').some((x) => /nobody|rao mumbai/i.test(x.join())), 'without what was searched for');
const ff = cc('roll', { session: cc('register', { name: 'Form First', cc: '91', phone: '9833300010', city: 'Pune', pincode: '411001' }).session });
ok(one(ff.result.couponCode).ok && one(ff.result.couponCode).rolls.length === 0 && list().customers[0].name === 'Form First', 'form-first customers are listed too');
for (let i = 20; i < 85; i++) cust(i, {}, 1);
const pg1 = list(), seen = pg1.customers.map((x) => x.couponCode);
ok(pg1.customers.length === 30 && pg1.total === 69 && pg1.next === seen[29], 'the list comes in pages of 30');
cust(90, { name: 'Just Joined' }, 1);
cs('Participants').splice(1, 40, ...cs('Participants').slice(1, 41).reverse());   // someone sorts the Sheet
let nextPage = pg1.next, pages = 1;
while (nextPage && pages < 9) { const g = list({ before: nextPage }); seen.push(...g.customers.map((x) => x.couponCode)); nextPage = g.next; pages++; }
ok(pages === 3 && seen.length === 69 && new Set(seen).size === 69 && seen.join() === [...seen].sort().reverse().join(), 'a new customer or a sorted Sheet never repeats, skips or reorders anyone');
cs('Participants').find((x) => x[p0.indexOf('Coupon_Code')] === asha.result.couponCode)[p0.indexOf('Campaign_ID')] = 'OLD-2025';
ok(list().total === 69 && listed({ q: 'asha' }) === '', 'customers from an older campaign are left out');

section('Staff sign-in limit');
Object.keys(rt.state.cache).filter(k => k.startsWith('login:')).forEach(k => delete rt.state.cache[k]);
const tries = [];
for (let i = 0; i < 7; i++) {
  tries.push(call('staffLogin', { staffId: 'ADMIN01', pin: '000000' }).code);
  if (i === 2) ok(call('staffLogin', { staffId: 'ADMIN01', pin: staffPin }).ok, 'correct PIN works after 3 wrong ones');
}
ok(tries.slice(0, 6).every(c => c === 'AUTH') && tries[6] === 'RATE_LIMIT', 'a success does not clear failures: the 7th wrong PIN is blocked');
ok(call('staffLogin', { staffId: 'ADMIN01', pin: staffPin }).code === 'RATE_LIMIT', 'correct PIN is also blocked while locked out');
Object.keys(rt.state.cache).filter(k => k.startsWith('login:')).forEach(k => delete rt.state.cache[k]);

section('Rate limiting & staff revocation');
let limited = false;
for (let i = 0; i < 10; i++) { const r = call('staffLogin', { staffId: 'GHOST', pin: '1' }); if (r.code === 'RATE_LIMIT') limited = true; }
ok(limited, 'login brute force rate-limited');
sheet('Staff')[1][5] = 'NO';
ok(call('staffLookup', { staffToken: lg.token, query: R.couponCode }).code === 'STAFF_AUTH', 'deactivated staff token stops working');

section('Audit');
const actions = sheet('Audit_Log').slice(1).map(r => r[2]);
['REGISTER', 'GAME_COMPLETED', 'ONLINE_ENQUIRY_SUBMITTED', 'APPOINTMENT_BOOKED', 'APPOINTMENT_RESCHEDULED', 'APPOINTMENT_CANCELLED', 'STAFF_LOOKUP', 'CUSTOMER_VISITED', 'COUPON_REDEEMED', 'STAFF_LOGIN_FAILED']
  .forEach(a => ok(actions.includes(a), 'audit has ' + a));

section('Health check');
const hc = JSON.parse(rt.doGet().getContent());
ok(hc.ok === true && hc.service === rt.CONFIG.CAMPAIGN_NAME && typeof hc.campaignActive === 'boolean' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(hc.time), 'doGet returns ok/service/campaignActive/time');
ok(hc.version === rt.VERSION && /^\d{4}\.\d{2}\.\d{2}-\d+$/.test(hc.version), 'doGet reports VERSION ' + hc.version);

section('Client error reporting');
const auditLen = () => sheet('Audit_Log').length;
const before = auditLen();
const longMsg = 'TypeError: x is undefined <script>' + 'y'.repeat(600);
ok(call('logClientError', { sid: 'pageAAAA1111', message: longMsg, page: 'customer', source: 'https://x/assets/main.js', line: 12 }).ok, 'client error accepted');
const last = sheet('Audit_Log')[auditLen() - 1];
ok(last[2] === 'CLIENT_ERROR' && last[1] === 'CLIENT' && last[3] === 'sid:pageAAAA1111', 'written to Audit_Log as CLIENT_ERROR');
const msgPart = last[4].split(' || ')[0];
ok(msgPart.length === 300 && !last[4].includes('<'), 'message trimmed to 300 characters and HTML stripped');
ok(call('logClientError', { session: reg.session, message: 'boom' }).ok && sheet('Audit_Log')[auditLen() - 1][3] === 'MKC-100001', 'valid customer session is used as the reference');
let errLimited = false;
for (let i = 0; i < 8; i++) if (call('logClientError', { sid: 'pageBBBB2222', message: 'loop ' + i }).code === 'RATE_LIMIT') errLimited = true;
ok(errLimited && auditLen() - before === 2 + 5, 'rate-limited per session (5 per 10 minutes)');
ok(call('logClientError', { session: 'MKC-1.forged', sid: '<bad>', message: 'x' }).ok, 'forged session / bad sid still logs as anonymous');

section('resetForLaunch');
const secretBefore = rt.state.props.SECRET;
const staffBefore = JSON.stringify(sheet('Staff'));
let refused = '';
try { rt.resetForLaunch(); } catch (e) { refused = e.message; }
ok(/CONFIRM_RESET/.test(refused) && sheet('Participants').length > 2, 'refuses without CONFIRM_RESET = YES (data untouched)');
rt.state.props.CONFIRM_RESET = 'no';
try { rt.resetForLaunch(); refused = ''; } catch (e) { refused = e.message; }
ok(refused && sheet('Participants').length > 2, 'refuses unless the value is exactly YES');
rt.state.props.CONFIRM_RESET = 'YES';
const msg = rt.resetForLaunch();
ok(/Reset complete/.test(msg), 'reset runs with CONFIRM_RESET = YES');
const dataRows = (n) => sheet(n).slice(1).filter((r) => r.some((v) => v !== '' && v != null)).length;
['Participants', 'Guest_Rolls', 'Online_Claims', 'Store_Visits', 'Redemptions'].forEach((n) => ok(dataRows(n) === 0 && sheet(n)[0][0], n + ' emptied, headers kept'));
ok(dataRows('Audit_Log') === 1 && sheet('Audit_Log')[1][2] === 'RESET_FOR_LAUNCH', 'Audit_Log emptied except the reset record');
ok(rt.state.props.SECRET === secretBefore, 'SECRET untouched');
ok(JSON.stringify(sheet('Staff')) === staffBefore, 'Staff tab untouched');
ok(!('CONFIRM_RESET' in rt.state.props), 'CONFIRM_RESET deleted after running');
ok(!Object.keys(rt.state.props).some((k) => k.startsWith('SEQ_')), 'ID counters reset');
let again2 = '';
try { rt.resetForLaunch(); } catch (e) { again2 = e.message; }
ok(/CONFIRM_RESET/.test(again2), 'cannot run twice without setting CONFIRM_RESET again');
const fresh = call('register', { ...base, phone: '98111 22233', name: 'First Launch' });
ok(fresh.ok && sheet('Participants')[1][0] === 'MKC-100001', 'first player after reset gets MKC-100001 in row 2');
const fr1 = call('roll', { session: fresh.session });
ok(/-000001$/.test(fr1.result.couponCode), 'coupon counter restarts at 000001');
ok(call('register', base).ok, 'a number that played before the reset can play again');

console.log(`\n${failed ? '✗' : '✓'} ${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
