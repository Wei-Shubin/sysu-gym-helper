const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'sysu-gym-helper.user.js'), 'utf8');
const definitions = source.slice(source.indexOf('(() => {') + 8, source.indexOf('  const host'));
const functions = source.slice(source.indexOf('  function read('), source.indexOf('  function save('));
const reservationCode = source.slice(source.indexOf('  function storeJob('), source.indexOf('  form.addEventListener('));

const release = Date.parse('2026-12-06T14:00:00Z');
const venue = '珠海校区网球场';
const venueRoute = '#/booking/test-fixture';
const node = (text = '', extra = {}) => ({
  innerText: text,
  isConnected: true,
  getClientRects: () => [1],
  closest: () => null,
  getAttribute: () => null,
  matches: () => false,
  querySelector: () => null,
  querySelectorAll: () => [],
  colSpan: 1,
  rowSpan: 1,
  ...extra,
});

function fixture({
  activeDay = '12-08',
  quote = '¥30.00 运动时 / ¥20.00 现金',
  noAlternate = false,
  allBooked = false,
  emptyRows = false,
  emptyVenueTicks = 0,
  staleTableTicks = 0,
  humanCheckText = '',
  courts = ['场地1', '场地2'],
} = {}) {
  const control = {
    activeDay,
    quote,
    footerVenueText: null,
    selected: new Set(),
    submits: 0,
    reloads: 0,
    dateClicks: 0,
    now: release,
    venueTicks: emptyVenueTicks,
    staleTicks: staleTableTicks,
    dialog: null,
    toast: null,
    confirmed: [],
    allBooked,
    emptyRows,
    bodyText: '',
  };

  const makeDay = day => node('', {
    querySelector: () => node(day),
    classList: { contains: cls => cls === 'selected' && control.activeDay === day },
    click: () => { control.activeDay = day; control.dateClicks += 1; },
  });
  const days = ['12-06', '12-07', '12-08', '12-09'].map(makeDay);

  const slots = new Map();
  const makeSlot = (id, available, dayOverride) => {
    const isAvail = () => !control.allBooked && (typeof available === 'function' ? available() : available);
    const btn = node('', {
      classList: {
        get length() { return 1; },
        contains: cls => cls === (control.selected.has(id) ? 'selected' : isAvail() ? 'available' : 'booked'),
      },
      get className() { return control.selected.has(id) ? 'slot-btn selected' : isAvail() ? 'slot-btn available' : 'slot-btn booked'; },
      get disabled() { return !isAvail() && !control.selected.has(id); },
      click: () => {
        if (control.selected.has(id)) control.selected.delete(id);
        else control.selected.add(id);
      },
    });
    Object.defineProperty(btn, 'innerText', {
      get: () => control.selected.has(id) ? '已选择' : isAvail() ? '可预约' : '已约',
    });
    slots.set(id, btn);
    return node('', { querySelector: () => btn });
  };

  let cachedStaleRows = null;
  const buildRows = () => {
    const onTargetDay = control.activeDay === '12-08' && control.staleTicks === 0;
    if (!onTargetDay && cachedStaleRows) {
      if (control.staleTicks > 0 && control.activeDay === '12-08') control.staleTicks -= 1;
      return cachedStaleRows;
    }
    if (control.staleTicks > 0 && control.activeDay === '12-08') control.staleTicks -= 1;
    const rows = [
      node('', { cells: [node('18:00-19:00'), makeSlot('18-1', onTargetDay), makeSlot('18-2', onTargetDay)] }),
      node('', { cells: [node('19:00-20:00'), makeSlot('19-1', onTargetDay), makeSlot('19-2', false)] }),
      node('', { cells: [node('20:00-21:00'), makeSlot('20-1', onTargetDay), makeSlot('20-2', onTargetDay && !noAlternate)] }),
    ];
    if (!onTargetDay) cachedStaleRows = rows;
    else cachedStaleRows = null;
    return rows;
  };

  const table = {
    tBodies: [{ get rows() { return control.emptyRows ? [] : buildRows(); } }],
    tHead: { rows: [{ cells: ['场次/场地', ...courts].map(value => node(value)) }] },
  };

  const submitBtn = node('预约', { click: () => { control.submits += 1; } });
  const footer = node('', {
    querySelector: selector => {
      if (selector === '.selected-slot') return node(`已选择: ${control.selected.size} 个时段`);
      const firstId = [...control.selected][0] ?? '';
      const courtLabel = firstId.endsWith('-1') ? courts[0] : courts[1];
      return node(control.footerVenueText ?? `${venue}-${courtLabel}。 预估费用: ${control.quote}`);
    },
    querySelectorAll: () => [submitBtn],
  });

  const main = {
    get innerText() { return control.bodyText || ''; },
    querySelector: selector => {
      if (selector === '.venue-name') {
        if (control.venueTicks > 0) {
          control.venueTicks -= 1;
          return node('');
        }
        return node(venue);
      }
      if (selector === '.time-slot-table table') return table;
      return null;
    },
    querySelectorAll: selector => {
      if (selector === '.date-selector .date-item') return days;
      if (selector === 'button.slot-btn.selected') {
        return [...control.selected].map(id => slots.get(id)).filter(Boolean);
      }
      if (selector.startsWith('.my-bookings')) {
        return control.confirmed.map(item => typeof item === 'string' ? node(item) : item);
      }
      return [];
    },
  };

  const storage = new Map();

  function load({ subpageHeader = false, loginBtn = false, emptyHeader = false, extraSandbox = {} } = {}) {
    const sandbox = {
      getComputedStyle: () => ({ visibility: 'visible' }),
      document: {
        title: '',
        body: humanCheckText ? node(humanCheckText) : main,
        querySelector: selector => {
          if (humanCheckText) return null;
          if (selector === 'main') return main;
          if (selector === '.booking-footer' && control.selected.size) return footer;
          if (selector === '.venue-name') return emptyHeader ? null : node(venue);
          if (selector === '.time-slot-table') {
            return (!emptyHeader && (sandbox.location.hash === venueRoute || control.keepTableMounted)) ? node(venue) : null;
          }
          return null;
        },
        querySelectorAll: selector => {
          if (humanCheckText) return [];
          if (selector === 'h1' || selector === 'h1, h2') return emptyHeader ? [] : [node(subpageHeader ? '场地选择' : '体育场馆管理与预约系统')];
          if (selector === 'header button' || selector === 'button') return emptyHeader ? [] : [node(subpageHeader ? '返回' : '登出')];
          if (selector === 'button, a') return loginBtn ? [node('统一身份认证登录')] : [];
          if (selector.includes('[role="dialog"]')) return [].concat(control.dialog).filter(Boolean);
          if (selector.includes('.v-snack__wrapper')) return [].concat(control.toast).filter(Boolean);
          return [];
        },
      },
      location: { hash: venueRoute, reload: () => { control.reloads += 1; } },
      sessionStorage: {
        getItem: key => storage.get(key),
        setItem: (key, value) => {
          if (control.storageWritesFail) throw new Error('Storage unavailable');
          storage.set(key, value);
        },
        removeItem: key => storage.delete(key),
      },
      Date: class extends Date { static now() { return control.now; } },
      setTimeout: (_, delay) => delay,
      clearTimeout: () => {},
      ...extraSandbox,
    };
    vm.runInNewContext(`${definitions}
      let preferences = {};
      let job;
      let timeout;
      let lastNavigation;
      let reloading = false;
      const clock = {}, summary = {}, armButton = {}, cancelButton = {};
      ${functions}
      ${reservationCode}
      job = readJob();
      this.helpers = {
        candidateRanges, candidateCourts, parseReleaseTime, timeRange, dateKey, courtKey,
        nextRelease, checkReservation, locateSlots, classifyNotice, dismissDialog,
        isBookButton, loggedIn, hasHumanCheck, readJob, parseBookingRecord,
        beijingDateString, releaseTargetDate, clockNow, formatCountdown,
        venueNormalize, venueMatches, venueExactMatch, bookingVenueName, textHasCourt,
        locationHash: () => location.hash,
        setLocationHash: v => { location.hash = v; },
        setStorage: (k, v) => sessionStorage.setItem(k, v),
        idleNote: () => idleNote,
        clock, storeJob, pickAvailable, slotRows, bookingDates, timerKey, comboId,
        preferences: value => { preferences = value; },
        job: () => job,
        delay: () => timeout,
      };
    `, sandbox);
    return sandbox.helpers;
  }
  return { load, main, control };
}

const plain = value => JSON.parse(JSON.stringify(value));

// 1. Pure helpers
const { load, main, control } = fixture({ activeDay: '12-07' });
let h = load();

assert.deepEqual(plain(h.timeRange('１９：００～２１：００')), [1140, 1260]);
assert.deepEqual(plain(h.timeRange('23:00 至 24:00')), [1380, 1440]);
assert.deepEqual(plain(h.candidateRanges('20:00-21:00\n19:00-20:00，20:00-21:00')), [[1200, 1260], [1140, 1200]]);
for (const invalid of ['24:00-24:30', '19:60-20:00', '19:00-18:00', '019:00-21:00', '大概19:00-20:00']) {
  assert.equal(h.candidateRanges(invalid), null);
}
assert.deepEqual(plain(h.candidateCourts('')), { courts: [], allowAny: true });
assert.deepEqual(plain(h.candidateCourts('场地2, 03号场, 任意')), { courts: ['2', '3'], allowAny: true });
assert.deepEqual(plain(h.candidateCourts('场地2;场地3')), { courts: ['2', '3'], allowAny: false });
assert.deepEqual(plain(h.parseReleaseTime('22:00:00')), [22, 0, 0]);
assert.deepEqual(plain(h.parseReleaseTime('08:30')), [8, 30, 0]);
assert.equal(h.parseReleaseTime('25:00'), null);
assert.equal(h.dateKey('周三 12月9日', '2026-12-09'), '2026-12-09');
assert.equal(h.dateKey('2026/12/9', '2025-12-09'), '2026-12-09');
assert.equal(h.dateKey('19:00-20:00', '2026-12-09'), '');
assert.equal(h.courtKey('０２号场'), h.courtKey('场地2'));
assert.equal(h.courtKey('场地12'), '12');
assert.equal(h.nextRelease(release - 10, '22:00:00'), release);
assert.equal(h.nextRelease(Date.parse('2026-12-31T14:00:00Z'), '22:00:00'), Date.parse('2027-01-01T14:00:00Z'));
assert.equal(h.classifyNotice('预约成功，请按时入场'), 'success');
assert.equal(h.classifyNotice('预约失败：该时段已被他人预约'), 'retryable');
assert.equal(h.classifyNotice('运动时余额不足'), 'fatal');
assert.equal(h.classifyNotice('请输入图形验证码'), 'manual');

// 2. SPA hydration race & date switching + normal booking
const plan = {
  venue, date: '2026-12-08',
  courts: ['2'], allowAny: false, slotCount: 1, refreshMode: 'full',
  candidates: [[1140, 1200], [1200, 1260]],
};
h.storeJob({ phase: 'preparing', at: release, plan, attempts: 0, failedSlots: [] });
control.now = release - 1000;
h.checkReservation();
assert.equal(h.job().phase, 'ready');
assert.equal(h.delay(), 15);
control.now = release;
h.checkReservation();
assert.equal(control.reloads, 1);

// Simulate reload with empty .venue-name for 2 ticks (hydration race fix!)
const hydrated = fixture({ activeDay: '12-07', emptyVenueTicks: 2, staleTableTicks: 1 });
hydrated.control.now = release;
let h2 = hydrated.load();
h2.storeJob({ phase: 'choosing', at: release, reloadCount: 1, lastReloadAt: release, venueRoute, plan, attempts: 0, failedSlots: [] });
h2.checkReservation();
assert.equal(h2.job().phase, 'choosing');
assert.match(h2.clock.value, /等待目标场馆页面加载完成/);
h2.checkReservation();
assert.equal(h2.job().phase, 'choosing');
h2.checkReservation(); // Now venue-name is loaded -> clicks date 12-08
assert.equal(hydrated.control.dateClicks, 1);
assert.equal(hydrated.control.selected.size, 0);

// Stale table guard: first check after 50ms sees stale table, waits; second sees fresh table immediately (0ms artificial wait!) and picks 20-2
hydrated.control.now += 50;
h2.checkReservation();
assert.equal(hydrated.control.selected.size, 0);
h2.checkReservation();
assert.ok(hydrated.control.selected.has('20-2'));
h2.checkReservation();
assert.equal(hydrated.control.submits, 1);
assert.equal(h2.job().phase, 'submitted');
hydrated.control.confirmed.push(`${venue}-场地2\n2026年12月8日 20:00 - 21:00`);
h2.checkReservation();
assert.match(h2.job().note, /预约成功：已在「我的预约」中看到/);

// 3. Multi-court fallback (court 2 full at 19:00 -> falls back to court 1 at 19:00, or court 2 at 20:00)
const anyCourt = fixture();
const hAny = anyCourt.load();
hAny.storeJob({
  phase: 'choosing', at: release, reloadCount: 1, lastReloadAt: release, venueRoute, attempts: 0, failedSlots: [],
  plan: { ...plan, courts: [], allowAny: true, maxFee: null },
});
hAny.checkReservation();
assert.ok(anyCourt.control.selected.has('19-1'));
hAny.checkReservation();
assert.equal(anyCourt.control.submits, 1);

// 4. Multi-slot booking (slotCount: 2 with 19:00-21:00) -> picks 19-1 and 20-1 on same court
const multi = fixture();
const hMulti = multi.load();
hMulti.storeJob({
  phase: 'choosing', at: release, reloadCount: 1, lastReloadAt: release, venueRoute, attempts: 0, failedSlots: [],
  plan: { ...plan, courts: ['2', '1'], allowAny: true, slotCount: 2, candidates: [[1140, 1260]], maxFee: null },
});
hMulti.checkReservation();
assert.deepEqual([...multi.control.selected], ['19-1', '20-1']);
hMulti.checkReservation();
assert.equal(multi.control.submits, 1);

// 5. Conflict dialog after submit -> dismisses dialog, blacklists failed slot, retries next candidate & succeeds!
const conflict = fixture();
const hConf = conflict.load();
let dismissed = false;
const closeBtn = node('确定', { click: () => { dismissed = true; conflict.control.dialog = null; } });
conflict.control.dialog = node('预约失败：该时段已被预约', { querySelectorAll: () => [closeBtn] });
hConf.storeJob({
  phase: 'submitted', at: release, submittedAt: release, reloadCount: 1, lastReloadAt: release, venueRoute,
  attempts: 1, failedSlots: [],
  selection: [{ hours: [1140, 1200], court: '场地1' }],
  plan: { ...plan, courts: ['1', '2'], allowAny: true, maxFee: null },
});
hConf.checkReservation();
assert.equal(dismissed, true);
assert.equal(hConf.job().phase, 'retrying');
assert.deepEqual(plain(hConf.job().failedSlots), ['1140-1200|1']);
hConf.checkReservation(); // retrying -> deselects if any, moves to choosing & picks 20-1!
assert.equal(hConf.job().phase, 'selected');
assert.ok(conflict.control.selected.has('20-1'));
hConf.checkReservation(); // submits 20-1
assert.equal(conflict.control.submits, 1);
conflict.control.dialog = node('预约成功！');
hConf.checkReservation();
assert.match(hConf.job().note, /预约成功/);

// 6. Fatal & manual dialogs stop without retrying
for (const [msg, expected] of [
  ['运动时余额不足', /无法自动重试/],
  ['请扫码去支付场地费', /手动完成验证或支付/],
  ['请先完成滑块验证码', /人机访问验证/],
]) {
  const f = fixture();
  f.control.dialog = node(msg);
  const hf = f.load();
  hf.storeJob({
    phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1, failedSlots: [],
    selection: [{ hours: [1200, 1260], court: '场地2' }], plan,
  });
  hf.checkReservation();
  assert.match(hf.job().note, expected);
}

// 7. No available slots, single-reload guarantee, and entry human-verification stop
for (const [options, expected] of [
  [{ noAlternate: true }, /未找到可预约的候选时段/],
  [{ allBooked: true }, /未找到可预约的候选时段/],
]) {
  const test = fixture(options);
  const app = test.load();
  app.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0, failedSlots: [] });
  app.checkReservation();
  if (options.allBooked) test.control.now += 3100;
  app.checkReservation();
  assert.match(app.job().note, expected);
  assert.equal(test.control.reloads, 0);
  assert.equal(test.control.submits, 0);
}

const waf = fixture({ humanCheckText: '当前正在对访问请求进行人机识别检测，请稍等片刻，即将为您加载访问页面' });
const hWaf = waf.load();
assert.equal(hWaf.hasHumanCheck(), true);
hWaf.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0, failedSlots: [] });
hWaf.checkReservation();
assert.match(hWaf.job().note, /人机访问验证/);
assert.equal(waf.control.reloads, 0);
assert.equal(waf.control.submits, 0);

// 8. locateSlots consistency with containment matching (19:00-21:00 highlights 19:00-20:00 and 20:00-21:00)
const marks = new Map();
control.activeDay = '12-08';
h.preferences({ ...plan, court: '场地2', hours: '19:00-21:00' });
assert.match(h.locateSlots(main, (element, className) => marks.set(element, className)), /已标出 2 个匹配项/);
assert.equal(marks.size, 3);

// 9. Real-UI screenshot compatibility: icon-prefixed submit button & subpage header without 登出
assert.equal(h.isBookButton(node('预约')), true);
assert.equal(h.isBookButton(node('event 预约')), true);
assert.equal(h.isBookButton(node('取消预约')), false);
assert.equal(h.isBookButton(node('我的预约')), false);

const subpage = fixture();
const hSub = subpage.load({ subpageHeader: true });
assert.equal(hSub.loggedIn(), true);

// 10. v3.1.0 enhancements: +3d release date, unreleased date preview, serverOffsetMs
assert.equal(h.releaseTargetDate(Date.parse('2026-12-06T13:50:00Z'), '22:00:00'), '2026-12-09');
assert.equal(h.releaseTargetDate(Date.parse('2026-12-06T14:05:00Z'), '22:00:00'), '2026-12-10');
assert.equal(h.formatCountdown(65_000), '01:05');

const previewMarks = new Map();
h.preferences({ ...plan, date: '2026-12-10', court: '场地2', hours: '19:00-21:00' });
assert.match(h.locateSlots(main, (el, cls) => previewMarks.set(el, cls)), /尚未放场/);
assert.equal(previewMarks.size, 2);

const synced = fixture();
synced.control.now = release - 1500;
const hSync = synced.load();
hSync.storeJob({ phase: 'ready', at: release, serverOffsetMs: 2000, venueRoute, plan, attempts: 0, failedSlots: [] });
hSync.checkReservation();
assert.equal(synced.control.reloads, 1);

// 11. Fuzzy keyword & Chinese/Arabic numeral venue matching
assert.equal(h.venueMatches('广寒宫网球场', '广寒宫'), true);
assert.equal(h.venueMatches('南校园一号网球场', '1'), true);
assert.equal(h.venueMatches('南校园一号网球场', '1号网球'), true);
assert.equal(h.venueMatches('珠海校区网球场', '珠海 网球'), true);
assert.equal(h.venueMatches('南校园新体育馆羽毛球场（学生）', '羽毛球 学生'), true);
assert.equal(h.venueMatches('南校园二号网球场', '1'), false);

const fuzzy = fixture();
fuzzy.control.now = release - 1000;
const hFuzzy = fuzzy.load();
hFuzzy.storeJob({ phase: 'preparing', at: release, plan: { ...plan, venue: '网球' }, attempts: 0, failedSlots: [] });
hFuzzy.checkReservation();
assert.equal(hFuzzy.job().phase, 'ready');
assert.equal(hFuzzy.job().plan.resolvedVenue, venue);

// 12. Partial 2-slot booking: 19:00-20:00 场地1 succeeded, 20:00-21:00 场地1 conflicted -> retries only 20:00-21:00 on 场地2!
const partial = fixture();
const hPart = partial.load();
partial.control.confirmed.push(`${venue}-场地1\n2026年12月8日 19:00 - 20:00`);
const partClose = node('确定', { click: () => { partial.control.dialog = null; } });
partial.control.dialog = node('预约失败：20:00-21:00 场地1 已被预约', { querySelectorAll: () => [partClose] });
hPart.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1, failedSlots: [],
  selection: [{ hours: [1140, 1200], court: '场地1' }, { hours: [1200, 1260], court: '场地1' }],
  plan: { ...plan, courts: ['1', '2'], allowAny: true, slotCount: 2, candidates: [[1140, 1260]], maxFee: null },
});
hPart.checkReservation();
assert.equal(hPart.job().phase, 'retrying');
assert.deepEqual(plain(hPart.job().failedSlots), ['1200-1260|1']);
hPart.checkReservation();
assert.equal(hPart.job().phase, 'selected');
assert.deepEqual([...partial.control.selected], ['20-2']);
hPart.checkReservation();
assert.equal(partial.control.submits, 1);
partial.control.dialog = node('预约成功！');
hPart.checkReservation();
assert.match(hPart.job().note, /预约成功/);

// 13. Boundary-safe court matching & partial success/failure notice precedence
assert.equal(h.textHasCourt('珠海校区网球场-场地2\n2026年12月8日 10:00 - 11:00', '场地1'), false);
assert.equal(h.textHasCourt('珠海校区网球场-场地12\n2026年12月8日 10:00 - 11:00', '场地1'), false);
assert.equal(h.textHasCourt('珠海校区网球场-场地2。 预估费用: ¥30.00', '场地3'), false);
assert.equal(h.textHasCourt('珠海校区网球场-场地03。 预估费用: ¥20.00', '场地3'), true);
assert.equal(h.classifyNotice('部分预约成功，20:00-21:00 预约失败（已被预约）'), 'retryable');

// 14. Web应用防火墙 detection & non-hourly swimming/gym slots with capacity-suffixed buttons
const wafBanner = fixture({ humanCheckText: 'Web应用防火墙：当前访问正在安全检测中' });
const hWafBanner = wafBanner.load();
assert.equal(hWafBanner.hasHumanCheck(), true);
hWafBanner.storeJob({ phase: 'ready', at: release, venueRoute, plan, attempts: 0, failedSlots: [] });
hWafBanner.checkReservation();
assert.match(hWafBanner.job().note, /人机访问验证/);

const swimBtn = node('可预约(35)', {
  classList: { contains: cls => cls === 'available' },
  disabled: false,
});
const swimRows = [
  {
    hours: [420, 510], // 07:00-08:30
    timeCell: node('07:00-08:30'),
    options: [{ cell: node(), court: '泳池1道', button: swimBtn }],
  },
];
const swimPicks = h.pickAvailable(swimRows, {
  candidates: [[420, 510]],
  courts: [h.courtKey('泳池1道')],
  allowAny: false,
  slotCount: 1,
});
assert.equal(swimPicks.length, 1);
assert.equal(swimPicks[0].court, '泳池1道');

// 16. 10s deadline & bounce-back to home page during active grab
const deadline = fixture();
deadline.control.now = release + 10_000;
const hDead = deadline.load();
hDead.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0, failedSlots: [] });
hDead.checkReservation();
assert.match(hDead.job().note, /未提交预约/);

const bounced = fixture();
bounced.control.now = release + 500;
const hBounce = bounced.load();
hBounce.storeJob({ phase: 'choosing', at: release, venueRoute, fullHash: venueRoute, plan, attempts: 0, failedSlots: [] });
hBounce.setLocationHash('#/');
hBounce.checkReservation();
assert.equal(hBounce.job().phase, 'choosing');
assert.equal(hBounce.job().bounceRetries, 1);
assert.equal(hBounce.locationHash(), venueRoute);

hBounce.storeJob({ phase: 'choosing', at: release, venueRoute, fullHash: venueRoute, bounceRetries: 2, plan, attempts: 0, failedSlots: [] });
hBounce.setLocationHash('#/');
hBounce.checkReservation();
assert.match(hBounce.job().note, /退回/);
assert.equal(bounced.control.submits, 0);

// 17. Codex review fixes regression tests (v4.3.0)
// 17a. P1 #1: Never submit stale table after 1500ms if date switch never updated table
const stuckDate = fixture({ activeDay: '12-07', staleTableTicks: 99 });
stuckDate.control.now = release;
const hStuck = stuckDate.load();
hStuck.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0, failedSlots: [] });
hStuck.checkReservation(); // clicks date 12-08
assert.equal(stuckDate.control.dateClicks, 1);
stuckDate.control.now += 8100;
hStuck.checkReservation();
assert.match(hStuck.job().note, /未能核实更新/);
assert.equal(stuckDate.control.submits, 0);

// 17b. P1 #2: Pre-submit stale notice ignored; generic '预约失败' returns 'uncertain' without retrying
assert.equal(h.classifyNotice('预约失败'), 'uncertain');
const staleNotice = fixture();
const staleToast = node('已被预约');
staleNotice.control.toast = staleToast;
const hStaleN = staleNotice.load();
hStaleN.storeJob({
  phase: 'selected', at: release, venueRoute, attempts: 0, failedSlots: [],
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan: { ...plan, maxFee: null },
});
staleNotice.control.selected.add('20-2');
hStaleN.checkReservation(); // snapshots staleToast before submit
assert.equal(hStaleN.job().phase, 'submitted');
assert.equal(staleNotice.control.submits, 1);
hStaleN.checkReservation(); // staleToast still ignored!
assert.equal(hStaleN.job().phase, 'submitted');
staleNotice.control.toast = node('预约失败');
hStaleN.checkReservation(); // generic failure -> stops as 'uncertain', no retry!
assert.match(hStaleN.job().note, /结果待核实/);
assert.equal(staleNotice.control.submits, 1);

// 17c. P1 #3: Separate .booking-venue and .booking-date avoids '场地22026年' merge bug
const rec = h.parseBookingRecord(node('', {
  querySelector: sel => sel === '.booking-venue' ? node(`${venue}-场地2`) :
    sel === '.booking-date' ? node('2026年12月8日 20:00 - 21:00') : null,
}));
assert.equal(rec.venueText, `${venue}-场地2`);
assert.equal(h.textHasCourt(rec.venueText, '场地2'), true);

// 17e. P2 #1: allowPartialSlots: false refuses 1-slot partial; unrelated court booking doesn't satisfy target
const noPartial = fixture({ noAlternate: true });
const hNoPart = noPartial.load();
const partialPicks = hNoPart.pickAvailable(hNoPart.slotRows(noPartial.main), {
  candidates: [[1140, 1260]], courts: ['2'], allowAny: false, slotCount: 2, allowPartialSlots: false,
});
assert.equal(partialPicks.length, 0);

const otherCourt = fixture();
otherCourt.control.confirmed.push(`${venue}-场地1\n2026年12月8日 19:00 - 20:00`);
const hOther = otherCourt.load();
hOther.storeJob({
  phase: 'choosing', at: release, venueRoute, attempts: 0, failedSlots: [],
  plan: { ...plan, courts: ['2'], allowAny: false, slotCount: 1, candidates: [[1140, 1260]], maxFee: null },
});
hOther.checkReservation();
assert.ok(otherCourt.control.selected.has('20-2'));

// 17f. P2 #2: Legacy sessionStorage job without version is safely discarded
const legacy = fixture();
const hLeg = legacy.load();
hLeg.setStorage(hLeg.timerKey, JSON.stringify({ phase: 'submitted', selection: { hours: [1140, 1200], court: '场地2' } }));
assert.equal(hLeg.readJob(), null);
assert.match(hLeg.idleNote(), /旧版/);

// 18. v4.5.0 black-box run log & abort-prevention fixes
// 18a. Background-tab late wake-up in 'ready' phase reports explicit delay message
const lateWake = fixture();
lateWake.control.now = release + 12_000;
const hLate = lateWake.load();
hLate.storeJob({ phase: 'ready', at: release, venueRoute, fullHash: venueRoute, plan, attempts: 0, failedSlots: [] });
hLate.checkReservation();
assert.match(hLate.job().note, /标签页延迟唤醒/);
assert.equal(lateWake.control.submits, 0);

// 18c. .booking-footer temporary mismatch waits within 1500ms instead of instant-aborting
const footerWait = fixture();
footerWait.control.footerVenueText = '加载中...';
footerWait.control.now = release + 100;
footerWait.control.selected.add('20-2');
const hFooterWait = footerWait.load();
hFooterWait.storeJob({
  phase: 'selected', at: release, selectedAt: release, venueRoute, attempts: 0, failedSlots: [],
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan: { ...plan, maxFee: null },
});
hFooterWait.checkReservation();
assert.equal(hFooterWait.job().phase, 'selected');
assert.equal(footerWait.control.submits, 0);
footerWait.control.footerVenueText = null;
footerWait.control.now = release + 300;
hFooterWait.checkReservation();
assert.equal(footerWait.control.submits, 1);

// 19. v4.7.0 Codex review fixes
// 19a. Retrying does NOT click '确定' on unrelated payment/confirmation dialog; stops with warn
const payGate = fixture();
let payConfirmed = false;
const okBtn = node('确定', { click: () => { payConfirmed = true; } });
payGate.control.dialog = node('请确认支付场地费', { querySelectorAll: () => [okBtn] });
const hPayGate = payGate.load();
hPayGate.storeJob({ phase: 'retrying', at: release, retryAt: release, venueRoute, plan, attempts: 0, failedSlots: [] });
hPayGate.checkReservation();
assert.equal(payConfirmed, false);
assert.equal(hPayGate.job().kind, 'warn');
assert.match(hPayGate.job().note, /遇到官网弹窗/);

// 19b. An open dialog blocks submitting, even if a stale conflict toast is also visible.
const multiNotice = fixture();
const staleDlg = node('操作提示');
const staleRetryToast = node('该场次已被预约');
multiNotice.control.dialog = staleDlg;
multiNotice.control.toast = staleRetryToast;
multiNotice.control.selected.add('20-2');
const hMultiN = multiNotice.load();
hMultiN.storeJob({
  phase: 'selected', at: release, venueRoute, attempts: 0, failedSlots: [],
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan: { ...plan, maxFee: null },
});
hMultiN.checkReservation();
assert.equal(hMultiN.job().phase, 'finished');
assert.equal(hMultiN.job().kind, 'warn');
assert.equal(multiNotice.control.submits, 0);

// 19c. Negated & ambiguous success notices do NOT report success; finish stores structured kind
assert.equal(h.classifyNotice('尚未预约成功，请稍后确认'), 'uncertain');
assert.equal(h.classifyNotice('提交成功'), 'unknown');
assert.equal(h.classifyNotice('预约成功'), 'success');

// 19d. Similar venue names do NOT match each other
assert.equal(h.venueExactMatch('珠海校区网球场二期', '珠海校区网球场'), false);
assert.equal(h.bookingVenueName('珠海校区网球场二期-场地2。 预估费用: ¥30.00', '场地2'), '珠海校区网球场二期');
const simVenue = fixture();
simVenue.control.confirmed.push('珠海校区网球场二期-场地2\n2026年12月8日 20:00 - 21:00');
const hSim = simVenue.load();
hSim.storeJob({
  phase: 'choosing', at: release, venueRoute, attempts: 0, failedSlots: [],
  plan: { ...plan, courts: ['2'], allowAny: false, slotCount: 1, candidates: [[1200, 1260]] },
});
hSim.checkReservation();
assert.ok(simVenue.control.selected.has('20-2')); // ignores booking on 二期 and still picks 20-2 on 目标场馆

// 20. v4.8.0 Codex review fixes
// 20a. Preserve date/time boundary for '2026-12-11 19:00-20:00' and newline format
assert.equal(h.dateKey('2026-12-11 19:00-20:00', '2026-12-11'), '2026-12-11');
assert.deepEqual(plain(h.timeRange('2026-12-11 19:00-20:00')), [1140, 1200]);
assert.equal(h.dateKey('2026-12-11\n19:00 - 20:00', '2026-12-11'), '2026-12-11');
assert.deepEqual(plain(h.timeRange('2026-12-11\n19:00 - 20:00')), [1140, 1200]);

// 20b. 2-slot whole-order conflict records failedCombos, allowing A+C on next retry
const comboFix = fixture();
comboFix.control.dialog = node('预约失败：该场次已被预约');
const hCombo = comboFix.load();
hCombo.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  failedSlots: [], failedCombos: [],
  selection: [{ hours: [1140, 1200], court: '场地1' }, { hours: [1200, 1260], court: '场地1' }],
  plan: { ...plan, candidates: [[1140, 1200], [1200, 1260]], courts: ['1', '2'], allowAny: true, slotCount: 2, maxFee: null },
});
hCombo.checkReservation();
assert.equal(hCombo.job().phase, 'retrying');
assert.equal(hCombo.job().failedSlots.length, 0);
assert.equal(hCombo.job().failedCombos.length, 1);

// 20c. 2-slot selection strictly respects clicked hour priority (09-10@Court2 + 10-11@Court1 over 10-11@Court1 + 11-12@Court1)
const mkAvailBtn = () => node('可预约', { classList: { contains: cls => cls === 'available' }, disabled: false });
const orderRows = [
  { hours: [540, 600], timeCell: node('09:00-10:00'), options: [{ cell: node(), court: '场地2', button: mkAvailBtn() }] },
  { hours: [600, 660], timeCell: node('10:00-11:00'), options: [{ cell: node(), court: '场地1', button: mkAvailBtn() }] },
  { hours: [660, 720], timeCell: node('11:00-12:00'), options: [{ cell: node(), court: '场地1', button: mkAvailBtn() }] },
];
const orderPicks = h.pickAvailable(orderRows, { candidates: [[540, 600], [600, 660], [660, 720]], courts: [], allowAny: true, slotCount: 2 });
assert.deepEqual(plain(orderPicks.map(p => p.hours[0])), [540, 600]);

// 20d. lastDismissed resets once dialog closes so a reused button DOM works on a second conflict
let closeClicks = 0;
const reusedClose = node('关闭', { click: () => { closeClicks += 1; } });
const reuseDlg = fixture();
reuseDlg.control.dialog = node('已被预约', { querySelectorAll: () => [reusedClose] });
const hReuse = reuseDlg.load();
hReuse.storeJob({ phase: 'retrying', at: release, retryAt: release, venueRoute, plan, attempts: 1, failedSlots: [] });
hReuse.dismissDialog(reuseDlg.control.dialog);
assert.equal(closeClicks, 1);
reuseDlg.control.dialog = null;
hReuse.checkReservation(); // resets lastDismissed when no dialog is visible
reuseDlg.control.dialog = node('已被预约', { querySelectorAll: () => [reusedClose] });
hReuse.dismissDialog(reuseDlg.control.dialog);
assert.equal(closeClicks, 2);

// 20e. Retry deadline (60s) with attempts > 0 warns user to check '我的预约' instead of claiming '本次未提交预约'
const postSubDead = fixture();
postSubDead.control.now = release + 60_000;
const hPostDead = postSubDead.load();
hPostDead.storeJob({ phase: 'retrying', at: release, venueRoute, plan, attempts: 2, failedSlots: [], failedCombos: [] });
hPostDead.checkReservation();
assert.equal(hPostDead.job().kind, 'warn');
assert.match(hPostDead.job().note, /我的预约/);

// 20f. Slow reload without login button stays in 'choosing' past +4s instead of falsely claiming session expired
const slowLoad = fixture();
slowLoad.control.now = release + 5000;
const hSlow = slowLoad.load({ emptyHeader: true, loginBtn: false });
hSlow.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0, failedSlots: [], failedCombos: [] });
hSlow.checkReservation();
assert.equal(hSlow.job().phase, 'choosing');
assert.match(hSlow.clock.value, /等待官网页面加载完成/);

// 21. v4.8.1 edge-case fixes
// 21a. Same-court 2-slot conflict naming '20:00-21:00 场地1' blacklists ONLY 1200-1260|1 in failedSlots
const sameCourtNamed = fixture();
sameCourtNamed.control.dialog = node('预约失败：20:00-21:00 场地1 已被预约');
const hNamed = sameCourtNamed.load();
hNamed.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  failedSlots: [], failedCombos: [],
  selection: [{ hours: [1140, 1200], court: '场地1' }, { hours: [1200, 1260], court: '场地1' }],
  plan: { ...plan, candidates: [[1140, 1200], [1200, 1260]], courts: ['1', '2'], allowAny: true, slotCount: 2 },
});
hNamed.checkReservation();
assert.deepEqual(plain(hNamed.job().failedSlots), ['1200-1260|1']);
assert.equal(hNamed.job().failedCombos.length, 0);

// 21b. hasHumanCheck inspects all dialogs/toasts; retrying stops when retryable + payment dialog coexist
const multiGate = fixture();
multiGate.control.dialog = [node('已被预约'), node('请确认支付场地费')];
multiGate.control.toast = node('Web应用防火墙：访问安全验证');
const hMultiGate = multiGate.load();
assert.equal(hMultiGate.hasHumanCheck(), true);
multiGate.control.toast = null;
hMultiGate.storeJob({ phase: 'retrying', at: release, retryAt: release, venueRoute, plan, attempts: 1, failedSlots: [] });
hMultiGate.checkReservation();
assert.equal(hMultiGate.job().kind, 'warn');
assert.match(hMultiGate.job().note, /遇到官网弹窗/);

// 22. v4.12.0 2-shot missing-date full reload retry & Vue default all-booked template wait
// 22a. MAX_FULL_RETRIES=2 allows two standard retry reloads then stops
const fullLate = fixture();
fullLate.control.now = release + 800;
let hFullLate = fullLate.load();
hFullLate.storeJob({
  phase: 'choosing', at: release, fullReloadAt: release, fullRetries: 0, venueRoute, attempts: 0, failedSlots: [], failedCombos: [],
  plan: { ...plan, date: '2026-12-10' },
});
hFullLate.checkReservation();
assert.equal(fullLate.control.reloads, 1);
assert.equal(hFullLate.job().fullRetries, 1);
hFullLate = fullLate.load();
fullLate.control.now += 800;
hFullLate.checkReservation();
assert.equal(fullLate.control.reloads, 2);
assert.equal(hFullLate.job().fullRetries, 2);
hFullLate = fullLate.load();
fullLate.control.now += 2000;
hFullLate.checkReservation();
assert.equal(fullLate.control.reloads, 2);

// 22b. Vue brief all-booked template after date switch waits up to 3s and submits once slots populate
const briefEmpty = fixture({ allBooked: true });
briefEmpty.control.now = release + 40;
const hBrief = briefEmpty.load();
hBrief.storeJob({
  phase: 'choosing', at: release, venueRoute, attempts: 0, failedSlots: [], failedCombos: [],
  plan: { ...plan, maxFee: null },
});
hBrief.checkReservation();
assert.equal(hBrief.job().phase, 'choosing');
assert.match(hBrief.clock.value, /等待官网加载可预约场次状态/);
briefEmpty.control.allBooked = false;
briefEmpty.control.now = release + 140;
hBrief.checkReservation();
assert.equal(hBrief.job().phase, 'selected');
assert.ok(briefEmpty.control.selected.has('20-2'));
hBrief.checkReservation();
assert.equal(briefEmpty.control.submits, 1);

// 23. v4.13.0 priorityMode, pre-reload, & custom success modal detection
// 23a. priorityMode: 'court' prefers wanted court across time slots; 'time' prefers earliest slot
const prio = fixture();
const hPrio = prio.load();
const prioRows = hPrio.slotRows(prio.main);
const timePick1 = hPrio.pickAvailable(prioRows, { ...plan, priorityMode: 'time', candidates: [[1140, 1200], [1200, 1260]], courts: ['2'], allowAny: true, slotCount: 1 });
assert.deepEqual(plain(timePick1.map(s => [s.hours, s.court])), [[[1140, 1200], '场地1']]);
const courtPick1 = hPrio.pickAvailable(prioRows, { ...plan, priorityMode: 'court', candidates: [[1140, 1200], [1200, 1260]], courts: ['2'], allowAny: true, slotCount: 1 });
assert.deepEqual(plain(courtPick1.map(s => [s.hours, s.court])), [[[1200, 1260], '场地2']]);
const timePick2 = hPrio.pickAvailable(prioRows, { ...plan, priorityMode: 'time', candidates: [[1080, 1140], [1140, 1200], [1200, 1260]], courts: ['2'], allowAny: true, slotCount: 2 });
assert.deepEqual(plain(timePick2.map(s => [s.hours, s.court])), [[[1080, 1140], '场地1'], [[1140, 1200], '场地1']]);
const courtPick2 = hPrio.pickAvailable(prioRows, { ...plan, priorityMode: 'court', candidates: [[1080, 1140], [1140, 1200], [1200, 1260]], courts: ['2'], allowAny: true, slotCount: 2 });
assert.deepEqual(plain(courtPick2.map(s => [s.hours, s.court])), [[[1080, 1140], '场地2'], [[1200, 1260], '场地2']]);

// 23b. Explicit preReloadMs=150 triggers reload 150ms before release time
const preReload = fixture();
preReload.control.now = release - 150;
const hPre = preReload.load();
hPre.storeJob({ phase: 'ready', at: release, venueRoute, plan: { ...plan, preReloadMs: 150 }, attempts: 0, failedSlots: [], failedCombos: [] });
hPre.checkReservation();
assert.equal(preReload.control.reloads, 1);
assert.equal(hPre.job().phase, 'choosing');

// 23c. Custom centered modal text '您已经预约成功。' immediately finishes submitted job as success
const customOk = fixture();
const hCustomOk = customOk.load();
hCustomOk.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  preSubmitHasSuccess: false,
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan,
});
customOk.control.bodyText = '您已经预约成功。\n关闭';
hCustomOk.checkReservation();
assert.equal(hCustomOk.job().phase, 'finished');
assert.equal(hCustomOk.job().kind, 'success');

// 24. v4.14.0 30s post-submit timeout & split booking card parsing
// 24a. submitted phase waits past 10s (12s live status -> 15s confirmed), times out at 30s
const slowConfirm = fixture();
const hSlowConfirm = slowConfirm.load();
hSlowConfirm.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan,
});
slowConfirm.control.now = release + 12_000;
hSlowConfirm.checkReservation();
assert.equal(hSlowConfirm.job().phase, 'submitted');
assert.match(hSlowConfirm.clock.value, /已等 12s/);
slowConfirm.control.confirmed = [`${venue}-场地2\n2026年12月08日 20:00-21:00`];
slowConfirm.control.now = release + 15_000;
hSlowConfirm.checkReservation();
assert.equal(hSlowConfirm.job().phase, 'finished');
assert.equal(hSlowConfirm.job().kind, 'success');

const slowTimeout = fixture();
const hSlowTimeout = slowTimeout.load();
hSlowTimeout.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan,
});
slowTimeout.control.now = release + 30_000;
hSlowTimeout.checkReservation();
assert.equal(hSlowTimeout.job().phase, 'finished');
assert.equal(hSlowTimeout.job().kind, 'warn');

// 24b. isSlotBooked handles separate .booking-venue, .booking-date, and .booking-time elements
const splitCard = fixture();
const cardVenue = node(`${venue}-场地2`);
const cardDate = node('2026年12月08日');
const cardTime = node('20:00 - 21:00');
splitCard.control.confirmed = [node(`${venue}-场地2\n2026年12月08日`, {
  querySelector: sel => sel === '.booking-venue' ? cardVenue : sel === '.booking-date' ? cardDate : sel === '.booking-time' ? cardTime : null,
})];
const hSplitCard = splitCard.load();
hSplitCard.storeJob({
  phase: 'submitted', at: release, submittedAt: release, venueRoute, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }],
  plan,
});
hSplitCard.checkReservation();
assert.equal(hSplitCard.job().phase, 'finished');
assert.equal(hSplitCard.job().kind, 'success');

// 25. v4.15.0 configurable preReloadMs, safe early-reload retry, & first-screen snapshot
// 25a. Custom preReloadMs=600 waits until release-600; default PRE_RELOAD_MS=450 triggers at release-450
const customPre = fixture();
customPre.control.now = release - 650;
const hCustomPre = customPre.load();
hCustomPre.storeJob({ phase: 'ready', at: release, venueRoute, plan: { ...plan, preReloadMs: 600 }, attempts: 0, failedSlots: [], failedCombos: [] });
hCustomPre.checkReservation();
assert.equal(customPre.control.reloads, 0);
customPre.control.now = release - 600;
hCustomPre.checkReservation();
assert.equal(customPre.control.reloads, 1);

const defaultPre = fixture();
defaultPre.control.now = release - 450;
const hDefaultPre = defaultPre.load();
hDefaultPre.storeJob({ phase: 'ready', at: release, venueRoute, plan, attempts: 0, failedSlots: [], failedCombos: [] });
hDefaultPre.checkReservation();
assert.equal(defaultPre.control.reloads, 1);

// 25b. Early pre-reload landing before release waits until release before retrying missing date
const earlyLand = fixture();
earlyLand.control.now = release - 50;
const hEarly = earlyLand.load();
hEarly.storeJob({
  phase: 'choosing', at: release, fullReloadAt: release - 450, fullRetries: 0, venueRoute, attempts: 0, failedSlots: [], failedCombos: [],
  plan: { ...plan, date: '2026-12-10', preReloadMs: 450 },
});
hEarly.checkReservation();
assert.equal(earlyLand.control.reloads, 0);
earlyLand.control.now = release;
hEarly.checkReservation();
assert.equal(earlyLand.control.reloads, 1);
assert.equal(hEarly.job().fullRetries, 1);

// 25c. First candidate pick records loggedFirstSnap=true
const snapTest = fixture();
snapTest.control.now = release + 20;
const hSnap = snapTest.load();
hSnap.storeJob({ phase: 'choosing', at: release, venueRoute, attempts: 0, failedSlots: [], failedCombos: [], plan });
hSnap.checkReservation();
assert.equal(hSnap.job().phase, 'selected');
assert.equal(hSnap.job().loggedFirstSnap, true);

// 26. v4.16.0 Web Worker anti-throttle timer & hidden preReloadMs UI option
// 26a. UI source hides explicit preReloadMs input and label while retaining PRE_RELOAD_MS = 450 internally
assert.equal(source.includes('name="preReloadMs"'), false);
assert.equal(source.includes('提前刷新'), false);
assert.match(source, /const PRE_RELOAD_MS = 450;/);

// 26b. ready phase schedules & cancels Web Worker timer with { ms, seq } and terminates it on finish()
const workerCalls = [];
let workerHandler = null;
let terminated = 0;
class MockWorker {
  set onmessage(fn) { workerHandler = fn; }
  postMessage(val) { workerCalls.push(val); }
  terminate() { terminated += 1; }
}
const workerTest = fixture();
workerTest.control.now = release - 2000;
const hWorker = workerTest.load({
  extraSandbox: {
    Worker: MockWorker,
    Blob: class MockBlob {},
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
  },
});
hWorker.storeJob({ phase: 'ready', at: release, venueRoute, plan, attempts: 0, failedSlots: [], failedCombos: [] });
hWorker.checkReservation();
const firstSchedule = workerCalls.find(v => v && v.ms > 0);
assert.ok(firstSchedule);
workerTest.control.now = release + 10_000;
hWorker.checkReservation();
assert.ok(workerCalls.some(v => v && v.ms === 0));
assert.equal(hWorker.job().phase, 'finished');
assert.ok(terminated >= 1);

// 27. v4.17.0 CS review bug fixes
// 27a. retrying with attempts > 0 survives past 10s JOB_DEADLINE_MS and stops at 60s RETRY_DEADLINE_MS
const retryAlive = fixture();
retryAlive.control.now = release + 15_000;
const hRetryAlive = retryAlive.load();
hRetryAlive.storeJob({ phase: 'retrying', at: release, retryAt: release + 14_900, venueRoute, plan: { ...plan, allowAny: true }, attempts: 1, failedSlots: ['1200-1260|2'], failedCombos: [] });
hRetryAlive.checkReservation();
assert.notEqual(hRetryAlive.job().phase, 'finished');
retryAlive.control.now = release + 60_000;
hRetryAlive.checkReservation();
assert.equal(hRetryAlive.job().phase, 'finished');
assert.equal(hRetryAlive.job().kind, 'warn');

// 27b. missing target date retries full reload when dates bar is rendered even if rows are empty
const emptyDateBar = fixture({ emptyRows: true });
emptyDateBar.control.now = release + 1000;
const hEmptyBar = emptyDateBar.load();
hEmptyBar.storeJob({
  phase: 'choosing', at: release, fullReloadAt: release, fullRetries: 0, venueRoute, attempts: 0, failedSlots: [], failedCombos: [],
  plan: { ...plan, date: '2026-12-10' },
});
hEmptyBar.checkReservation();
assert.equal(emptyDateBar.control.reloads, 1);
assert.equal(hEmptyBar.job().fullRetries, 1);

// 27c. courtFirst partial fallback still prefers the wanted court across remaining rows
const partialCourt = fixture();
const hPartialCourt = partialCourt.load();
const partialRows = hPartialCourt.slotRows(partialCourt.main);
const fallbackPick = hPartialCourt.pickAvailable(partialRows, {
  ...plan,
  priorityMode: 'court',
  candidates: [[1080, 1140], [1140, 1200], [1200, 1260]],
  courts: ['2'],
  allowAny: true,
  slotCount: 2,
  allowPartialSlots: true,
}, new Set(['1080-1140|2', '1140-1200|1', '1200-1260|1']), new Set(), new Set(['1080-1140|1+1200-1260|2']));
assert.deepEqual(plain(fallbackPick.map(s => [s.hours, s.court])), [[[1200, 1260], '场地2']]);

// 27d. stale Web Worker seq message is ignored after cancellation
if (workerHandler) {
  const before = hWorker.job();
  workerHandler({ data: firstSchedule.seq });
  assert.deepEqual(plain(hWorker.job()), plain(before));
}

// 27e. bookingVenueName strips non-numeric court suffixes such as -A场
assert.equal(h.bookingVenueName('东区体育馆-A场'), '东区体育馆');

// 27f. 2-slot footer venue check strips non-numeric court suffix (e.g. -南场)
const nonNumMulti = fixture({ courts: ['南场', '北场'] });
const hNonNum = nonNumMulti.load();
hNonNum.storeJob({
  phase: 'choosing', at: release, venueRoute, attempts: 0, failedSlots: [], failedCombos: [],
  plan: { ...plan, courts: ['南场'], allowAny: false, slotCount: 2, candidates: [[1140, 1260]] },
});
hNonNum.checkReservation();
assert.deepEqual([...nonNumMulti.control.selected], ['19-1', '20-1']);
hNonNum.checkReservation();
assert.equal(nonNumMulti.control.submits, 1);
assert.equal(hNonNum.job().phase, 'submitted');

// A failed state write must stop before reloading, selecting or submitting.
for (const phase of ['ready', 'choosing', 'selected']) {
  const failedWrite = fixture();
  const app = failedWrite.load();
  app.storeJob({ phase, at: release, venueRoute, plan, attempts: 0,
    selection: phase === 'selected' ? [{ hours: [1200, 1260], court: '场地2' }] : null });
  if (phase === 'selected') failedWrite.control.selected.add('20-2');
  failedWrite.control.storageWritesFail = true;
  app.checkReservation();
  assert.equal(app.job().phase, 'finished', phase);
  assert.match(app.job().note, /无法保存预约任务/);
  assert.equal(failedWrite.control.reloads, 0);
  assert.equal(failedWrite.control.submits, 0);
  assert.equal(failedWrite.control.selected.size, phase === 'selected' ? 1 : 0);
  assert.equal(failedWrite.load().job(), null);
}

// Incomplete or invalid persisted states must never be resumed.
for (const invalid of [
  { phase: 'unknown' },
  { phase: 'selected', selection: [] },
  { phase: 'submitted', selection: [{ hours: [1200, 1260], court: '场地2' }] },
  { plan: { ...plan, candidates: [[null, 1260]] } },
]) {
  const corrupt = fixture();
  const app = corrupt.load();
  app.storeJob({ phase: 'choosing', at: release, venueRoute, plan, ...invalid });
  assert.equal(corrupt.load().job(), null);
}

// Reloading before the release must not lead to an early selection or submission.
const earlyAvailable = fixture();
earlyAvailable.control.now = release - 50;
const hEarlyAvailable = earlyAvailable.load();
hEarlyAvailable.storeJob({ phase: 'choosing', at: release, venueRoute, plan, attempts: 0 });
hEarlyAvailable.checkReservation();
assert.equal(earlyAvailable.control.selected.size, 0);
assert.equal(earlyAvailable.control.submits, 0);
earlyAvailable.control.now = release;
hEarlyAvailable.checkReservation();
assert.equal(hEarlyAvailable.job().phase, 'selected');

// Payment or confirmation prompts take precedence over other post-submit notices.
const competingNotices = fixture();
const hCompeting = competingNotices.load();
let conflictDismissed = false;
competingNotices.control.dialog = node('该场次已被预约', { querySelectorAll: () => [node('确定', { click: () => { conflictDismissed = true; } })] });
competingNotices.control.toast = node('请确认支付场地费');
competingNotices.control.bodyText = '您已经预约成功。';
hCompeting.storeJob({ phase: 'submitted', at: release, submittedAt: release, venueRoute, plan, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }] });
hCompeting.checkReservation();
assert.equal(hCompeting.job().kind, 'warn');
assert.equal(conflictDismissed, false);
assert.equal(competingNotices.control.submits, 0);

// Contradictory success and conflict messages require checking the actual order.
const contradictory = fixture();
const hContradictory = contradictory.load();
contradictory.control.dialog = node('该场次已被预约', { querySelectorAll: () => [node('确定', { click: () => { conflictDismissed = true; } })] });
contradictory.control.toast = node('预约成功');
hContradictory.storeJob({ phase: 'submitted', at: release, submittedAt: release, venueRoute, plan, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }] });
hContradictory.checkReservation();
assert.equal(hContradictory.job().kind, 'warn');
assert.match(hContradictory.job().note, /同时提示/);
assert.equal(conflictDismissed, false);

// Text containing a success phrase is not sufficient to confirm the booking.
const ambiguousSuccess = fixture();
const hAmbiguous = ambiguousSuccess.load();
ambiguousSuccess.control.bodyText = '无法确认您已经预约成功，请查看我的预约。';
hAmbiguous.storeJob({ phase: 'submitted', at: release, submittedAt: release, venueRoute, plan, attempts: 1,
  selection: [{ hours: [1200, 1260], court: '场地2' }] });
hAmbiguous.checkReservation();
assert.equal(hAmbiguous.job().phase, 'submitted');
assert.equal(hAmbiguous.classifyNotice(ambiguousSuccess.control.bodyText), 'uncertain');

// Existing bookings on named courts count even when the preference is any court.
const namedCourtBooking = fixture({ courts: ['南场', '北场'] });
namedCourtBooking.control.confirmed.push(`${venue}-南场\n2026年12月8日 20:00 - 21:00`);
const hNamedCourtBooking = namedCourtBooking.load();
hNamedCourtBooking.storeJob({ phase: 'choosing', at: release, venueRoute, attempts: 0,
  plan: { ...plan, courts: [], allowAny: true, candidates: [[1200, 1260]] } });
hNamedCourtBooking.checkReservation();
assert.equal(hNamedCourtBooking.job().kind, 'success');
assert.equal(namedCourtBooking.control.selected.size, 0);

console.log('All regression tests passed.');
