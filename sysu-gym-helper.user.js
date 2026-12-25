// ==UserScript==
// @name         中大体育场馆预约助手
// @namespace    https://github.com/Wei-Shubin/sysu-gym-helper
// @version      4.17.1
// @description  在中大体育场馆预约页面设置日期、时段和场号，定时刷新并尝试预约。
// @author       Wei-Shubin
// @license      MIT
// @homepageURL  https://github.com/Wei-Shubin/sysu-gym-helper
// @supportURL   https://github.com/Wei-Shubin/sysu-gym-helper/issues
// @updateURL    https://raw.githubusercontent.com/Wei-Shubin/sysu-gym-helper/main/sysu-gym-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/Wei-Shubin/sysu-gym-helper/main/sysu-gym-helper.user.js
// @match        https://gym.sysu.edu.cn/*
// @run-at       document-end
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const savedKey = 'sysu-gym-helper:preferences';
  const timerKey = 'sysu-gym-helper:reservation';
  const posKey = 'sysu-gym-helper:position';
  const logKey = 'sysu-gym-helper:last-run';
  const highlightClass = 'sysu-gym-helper-match';
  const dateClass = 'sysu-gym-helper-date';
  const chinaOffset = 8 * 60 * 60 * 1000;
  const MAX_SUBMIT_ATTEMPTS = 5;
  const JOB_DEADLINE_MS = 10_000;
  const RETRY_DEADLINE_MS = 60_000;
  const SUBMIT_WAIT_TIMEOUT_MS = 30_000;
  const PRE_RELOAD_MS = 450;
  const DATE_SWITCH_TIMEOUT_MS = 8000;
  const MAX_FULL_RETRIES = 2;
  const FULL_RETRY_GAP_MS = 800;
  const NO_AVAIL_WAIT_MS = 3000;
  const MAX_LOG_HISTORY = 5;
  const MAX_BOUNCE_RETRIES = 2;
  const JOB_SCHEMA_VERSION = 4;
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  let dateSwitch = { clickedAt: 0, hadPrevTable: false, prevSig: '', prevFirstBtn: null, sawLoading: false };
  let emptyTableSince = 0;
  let noAvailSince = 0;
  let lastDismissed = null;
  let preSubmitNotice = { dialogs: [], toasts: [] };
  let submitNet = { since: 0, seen: new Set() };
  let timerWorker = null;
  let timerWorkerFailed = false;
  let timerSeq = 0;
  let deselectedButtons = new WeakSet();
  let serverOffsetMs = 0;
  let baseTitle = '';
  let titleOwned = false;
  let audioCtx = null;
  let lastChipKey = '';
  let idleNote = '';
  let runLog = null;

  const host = document.createElement('aside');
  const panel = host.attachShadow({ mode: 'open' });
  panel.innerHTML = `
    <style>
      :host { all:initial; position:fixed; right:16px; bottom:84px; z-index:2000;
        color:#183024; font:13px/1.42 system-ui,-apple-system,"Segoe UI",sans-serif; }
      details.shell { box-sizing:border-box; width:min(348px,calc(100vw - 24px));
        border-radius:14px; background:#fff; border:1px solid #cde0d5;
        box-shadow:0 10px 30px rgba(10,45,25,.16); overflow:hidden; }
      summary.hd { list-style:none; cursor:grab; touch-action:none; display:flex; align-items:center; justify-content:space-between;
        padding:10px 13px; color:#fff; background:linear-gradient(135deg,#0d6e3b,#09522c); user-select:none; }
      summary.hd.dragging { cursor:grabbing; }
      summary.hd::-webkit-details-marker { display:none; }
      .hd-title { display:flex; align-items:center; gap:7px; font-weight:700; font-size:14px; }
      .hd-right { display:flex; align-items:center; gap:7px; }
      .badge { padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600;
        background:rgba(255,255,255,.2); color:#fff; }
      .chev { font-size:11px; opacity:.85; transition:transform .15s; }
      details.shell[open] .chev { transform:rotate(180deg); }
      form.body { display:grid; gap:8px; padding:10px 11px 12px; max-height:calc(100vh - 150px);
        overflow-y:auto; background:#f6faf7; }
      .step { background:#fff; border:1px solid #dce9e1; border-radius:10px; padding:8px 10px; display:grid; gap:6px; }
      .step.cta { border-color:#b8d7c5; background:#fbfefd; }
      .step-hd { display:flex; align-items:center; justify-content:space-between; gap:6px; }
      .step-title { display:flex; align-items:center; gap:6px; font-weight:700; font-size:13px; color:#113d27; }
      .num { width:18px; height:18px; border-radius:50%; display:inline-grid; place-items:center;
        font-size:11px; font-weight:700; background:#e5efe9; color:#2b5d44; flex:none; }
      .num.done { background:#0d6e3b; color:#fff; }
      .hint { font-size:11px; color:#647a6e; font-weight:400; }
      .date-hd { display:flex; align-items:center; justify-content:space-between; gap:6px; }
      .date-warn { font-size:10.5px; font-weight:600; color:#9a5b00; background:#fff4df; border:1px solid #f0d49c; border-radius:999px; padding:0 6px; }
      .date-week { font-size:11px; font-weight:600; color:#0d6e3b; background:#e9f5ee; border-radius:999px; padding:0 6px; margin-left:4px; }
      .date-week:empty { display:none; }
      label { display:block; font-size:12px; color:#385245; font-weight:500; }
      input, select { box-sizing:border-box; width:100%; margin-top:3px;
        padding:5px 7px; border:1px solid #c5d6cc; border-radius:7px; font:inherit; font-size:12.5px; line-height:1.35;
        color:#15281e; background:#fff; outline:none; transition:border-color .15s, box-shadow .15s; }
      input:focus, select:focus { border-color:#0d6e3b; box-shadow:0 0 0 2px rgba(13,110,59,.14); }
      fieldset { border:none; margin:0; padding:0; display:grid; gap:8px; min-width:0; }
      fieldset:disabled { opacity:.68; }
      .row { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
      button { box-sizing:border-box; padding:5px 9px; border-radius:7px; border:1px solid #bfd3c7;
        cursor:pointer; font:inherit; font-size:12px; line-height:1.3; font-weight:600; color:#15472d; background:#edf6f0;
        transition:background .15s, border-color .15s, opacity .15s; }
      button:hover:not(:disabled) { background:#dfeee5; border-color:#97baa6; }
      button.mini { padding:3px 8px; font-size:11.5px; border-radius:999px; }
      button.primary { flex:1; padding:8px 12px; border:none; border-radius:8px; font-size:13px;
        color:#fff; background:linear-gradient(135deg,#0d6e3b,#0a572f); }
      button.primary:hover:not(:disabled) { filter:brightness(1.06); }
      button.danger { padding:8px 11px; border-radius:8px; border:1px solid #e4b4b4; color:#9e2a2a; background:#fdf3f3; }
      button:disabled { opacity:.45; cursor:default; }
      details.adv { background:#fff; border:1px dashed #c8dbd0; border-radius:10px; padding:6px 10px; }
      details.adv summary { list-style:none; cursor:pointer; display:flex; align-items:center; justify-content:space-between;
        font-size:12px; font-weight:600; color:#3b5848; user-select:none; }
      details.adv summary::-webkit-details-marker { display:none; }
      .adv-tag { font-size:11px; font-weight:500; color:#5e7568; background:#eff5f1; padding:1px 7px; border-radius:999px; }
      .adv-body { display:grid; gap:6px; margin-top:7px; padding-top:7px; border-top:1px solid #eef4f0; }
      .check { display:flex; align-items:center; gap:6px; font-size:12px; color:#2b4738; cursor:pointer; font-weight:400; }
      .check input { width:auto; margin:0; accent-color:#0d6e3b; }
      .chip-hd { display:flex; align-items:center; justify-content:space-between; gap:6px; font-size:12px; color:#385245; font-weight:500; }
      .link-btn { border:none; background:none; padding:0 2px; font-size:11.5px; color:#0d6e3b; font-weight:600; cursor:pointer; }
      .link-btn:hover { text-decoration:underline; background:none; }
      .slot-inline { display:inline-flex; align-items:center; gap:4px; font-size:11.5px; color:#385245; font-weight:500; }
      .slot-inline input { width:44px; margin:0; padding:2px 4px; text-align:center; }
      .chips { display:grid; grid-template-columns:repeat(3,1fr); gap:4px; }
      .chips.courts { grid-template-columns:repeat(4,1fr); }
      .chip { padding:4px 3px; font-size:11px; font-weight:500; border-radius:7px; border:1px solid #d0dfd6;
        background:#fff; color:#2b4738; display:flex; align-items:center; justify-content:center; gap:3px; line-height:1.25; }
      .chip:hover:not(:disabled) { border-color:#88b89d; background:#f2f9f5; }
      .chip.on { background:#0d6e3b; border-color:#0d6e3b; color:#fff; font-weight:600; }
      .chip.on:hover:not(:disabled) { background:#0a5a30; border-color:#0a5a30; }
      .chip .ord { width:14px; height:14px; border-radius:50%; background:rgba(255,255,255,.26);
        font-size:10px; display:inline-grid; place-items:center; flex:none; }
      .chip-empty { grid-column:1/-1; font-size:11.5px; color:#647a6e; background:#f5faf7;
        border:1px dashed #cde0d5; border-radius:7px; padding:6px 8px; text-align:center; }
      .venue-box { font-size:12px; color:#5a7064; background:#f5faf7; border:1px dashed #cde0d5;
        border-radius:7px; padding:6px 8px; line-height:1.35; }
      .venue-box.locked { color:#0d5931; background:#ebf6ef; border-style:solid; border-color:#98cbb0; font-weight:600; }
      [hidden] { display:none !important; }
      output { display:block; font-size:12px; line-height:1.4; color:#2f5542;
        background:#f1f7f3; border-radius:6px; padding:5px 8px; }
      output:empty { display:none; }
      .runlog { border-top:1px dashed #d7e5dc; padding-top:5px; margin-top:2px; }
      .runlog summary { list-style:none; cursor:pointer; display:flex; align-items:center; justify-content:space-between;
        font-size:11.5px; font-weight:600; color:#456353; user-select:none; }
      .runlog summary::-webkit-details-marker { display:none; }
      .log-pre { margin:5px 0 0; padding:6px 7px; max-height:140px; overflow:auto;
        font:11px/1.38 ui-monospace,SFMono-Regular,Consolas,monospace; color:#233d2f;
        background:#f5f9f6; border:1px solid #d7e5dc; border-radius:6px;
        white-space:pre-wrap; word-break:break-all; }
      .log-sel { width:100%; margin:5px 0 0; padding:3px 6px; font-size:11px; border-radius:6px; }
    </style>
    <details class="shell">
      <summary class="hd" title="点击展开/收起，按住拖动位置">
        <span class="hd-title">中大约场助手</span>
        <span class="hd-right"><span class="badge" id="badge">待命</span><span class="chev">▼</span></span>
      </summary>
      <form class="body">
        <fieldset id="configLock">
          <section class="step" data-step="1">
            <div class="step-hd">
              <span class="step-title"><span class="num">1</span>锁定当前场馆</span>
              <button type="button" class="mini" id="fillCurrent">读取当前页</button>
            </div>
            <input type="hidden" name="venue">
            <input type="hidden" name="venueRoute">
            <div class="venue-box" id="venueDisplay">请先在官网打开目标场馆预约页，再点右上「读取当前页」</div>
          </section>
          <section class="step" data-step="2">
            <div class="step-hd">
              <span class="step-title"><span class="num">2</span>点选日期与时段</span>
              <button type="button" class="mini" id="fillReleaseDate">填+3天抢场日</button>
            </div>
            <label><span class="date-hd"><span>目标日期<span class="date-week" id="dateWeek"></span></span><span class="date-warn" id="dateWarn" hidden>非+3天抢场日</span></span><input type="date" name="date"></label>
            <input type="hidden" name="hours">
            <div class="chip-hd">
              <span>点选时间段 <span class="hint">（按点击顺序优先）</span></span>
              <button type="button" class="link-btn" id="clearHours" hidden>清空</button>
            </div>
            <div class="chips" id="hourChips"></div>
            <input type="hidden" name="court">
            <div class="chip-hd">
              <span>点选优先场号 <span class="hint">（默认任意空场）</span></span>
              <span class="slot-inline">时段数 <input type="number" name="slotCount" min="1" max="2" step="1" value="1"></span>
            </div>
            <div class="chips courts" id="courtChips"></div>
          </section>
          <details class="adv">
            <summary><span>⚙️ 更多设置</span><span class="adv-tag" id="advTag">22:00 · 兜底空场</span></summary>
            <div class="adv-body">
              <label>开抢时间 <input type="time" name="releaseTime" step="1" value="22:00:00"></label>
              <label>多偏好策略 <select name="priorityMode"><option value="time">时间段优先（先抢首选时段）</option><option value="court">场号优先（先保首选场号）</option></select></label>
              <label class="check"><input type="checkbox" name="fallbackAnyCourt"> 指定场号满时兜底任意空闲场号</label>
              <label class="check"><input type="checkbox" name="allowPartialSlots"> 选 2 个时段时，只剩 1 个空位也照常预约</label>
            </div>
          </details>
        </fieldset>
        <section class="step cta" data-step="3">
          <div class="step-hd">
            <span class="step-title"><span class="num">3</span>到点自动抢场</span>
            <span class="hint">保持标签页在前台</span>
          </div>
          <div class="row">
            <button type="button" class="primary" id="arm">启动 22:00 自动抢场</button>
            <button type="button" class="danger" id="cancel" hidden>取消</button>
          </div>
          <output id="clock" aria-live="polite"></output>
          <details class="runlog" id="runLogBox" hidden>
            <summary><span>📋 运行日志（保留近 5 次）</span><button type="button" class="link-btn" id="copyLog">复制日志</button></summary>
            <select id="runLogSelect" class="log-sel" hidden></select>
            <pre class="log-pre" id="runLogPre"></pre>
          </details>
        </section>
      </form>
    </details>`;

  const form = panel.querySelector('form');
  const fields = form.elements;
  const clock = panel.querySelector('#clock');
  const summary = panel.querySelector('#badge');
  const advTag = panel.querySelector('#advTag');
  const cancelButton = panel.querySelector('#cancel');
  const armButton = panel.querySelector('#arm');
  const fillCurrentButton = panel.querySelector('#fillCurrent');
  const fillReleaseDateButton = panel.querySelector('#fillReleaseDate');
  const hourChips = panel.querySelector('#hourChips');
  const courtChips = panel.querySelector('#courtChips');
  const shell = panel.querySelector('details.shell');
  const header = panel.querySelector('summary.hd');
  const clearHoursButton = panel.querySelector('#clearHours');
  const venueDisplay = panel.querySelector('#venueDisplay');
  const configLock = panel.querySelector('#configLock');
  const runLogBox = panel.querySelector('#runLogBox');
  const runLogPre = panel.querySelector('#runLogPre');
  const runLogSelect = panel.querySelector('#runLogSelect');
  const copyLogButton = panel.querySelector('#copyLog');
  const dateWarn = panel.querySelector('#dateWarn');
  const dateWeek = panel.querySelector('#dateWeek');
  const fieldNames = ['venue', 'venueRoute', 'court', 'priorityMode', 'fallbackAnyCourt', 'allowPartialSlots', 'date', 'hours', 'slotCount', 'releaseTime'];
  const savedPreferences = read(() => localStorage, savedKey);
  let preferences = savedPreferences && typeof savedPreferences === 'object' && !Array.isArray(savedPreferences)
    ? savedPreferences : {};
  let job = readJob();
  preferences.releaseTime = (job && job.phase !== 'finished' && job.plan?.releaseTime) ? job.plan.releaseTime : '22:00:00';
  let timeout;
  let lastNavigation;
  let reloading = false;
  let highlighted = new Map();

  for (const key of fieldNames) {
    if (key === 'fallbackAnyCourt' || key === 'allowPartialSlots') fields[key].checked = preferences[key] ?? true;
    else if (key === 'priorityMode') fields[key].value = preferences[key] === 'court' ? 'court' : 'time';
    else if (key === 'slotCount') fields[key].value = String(Math.min(2, Math.max(1, Number(preferences[key]) || 1)));
    else if (key === 'releaseTime') fields[key].value = preferences.releaseTime;
    else if (key === 'date') {
      const savedDate = preferences[key] ?? '';
      const today = new Date(Date.now() + chinaOffset).toISOString().slice(0, 10);
      fields[key].value = savedDate && savedDate < today ? '' : savedDate;
    } else fields[key].value = preferences[key] ?? '';
  }

  const style = document.createElement('style');
  style.textContent = `
    .${highlightClass} { outline:3px solid #008377 !important; outline-offset:-3px !important; }
    .${dateClass} { outline:2px dashed #b06c00 !important; outline-offset:-2px !important; }`;
  document.head.append(style);
  document.body.append(host);

  function read(getStorage, key) {
    try { return JSON.parse(getStorage().getItem(key)); } catch { return null; }
  }

  function readJob() {
    const raw = read(() => sessionStorage, timerKey);
    if (!raw) return null;
    const validFinished = raw.phase === 'finished' && typeof raw.note === 'string';
    const validRange = range => Array.isArray(range) && range.length === 2 &&
      range.every(Number.isInteger) && range[0] >= 0 && range[0] < range[1] && range[1] <= 1440;
    const hasSelection = Array.isArray(raw.selection) && raw.selection.length > 0 && raw.selection.length <= 2 &&
      raw.selection.every(item => item && validRange(item.hours) && typeof item.court === 'string' && item.court.trim());
    const optionalStrings = value => value == null || (Array.isArray(value) && value.every(item => typeof item === 'string'));
    const validActive = ['preparing', 'ready', 'choosing', 'selected', 'submitted', 'retrying'].includes(raw.phase) &&
      Number.isFinite(raw.at) && typeof raw.plan?.venue === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw.plan.date) &&
      Array.isArray(raw.plan.candidates) && raw.plan.candidates.length > 0 && raw.plan.candidates.every(validRange) &&
      optionalStrings(raw.plan.courts) && optionalStrings(raw.failedSlots) && optionalStrings(raw.failedCombos) && optionalStrings(raw.preSubmitNotices) &&
      (raw.phase === 'preparing' || (typeof raw.venueRoute === 'string' && raw.venueRoute.startsWith('#/booking/'))) &&
      (raw.phase !== 'selected' && raw.phase !== 'submitted' || hasSelection) &&
      (raw.phase !== 'submitted' || Number.isFinite(raw.submittedAt));
    if (raw.version === JOB_SCHEMA_VERSION && (validFinished || validActive)) return raw;
    try { sessionStorage.removeItem(timerKey); } catch {}
    idleNote = '检测到旧版或无效的预约任务，已重置，请重新启动。';
    return null;
  }

  function compact(value) {
    return (value ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  }

  function venueNormalize(value) {
    const digits = { 零: '0', 〇: '0', 一: '1', 二: '2', 两: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' };
    return compact(value)
      .replace(/([一二两三四五六七八九])?十([一二三四五六七八九])?/g, (_, tens, ones) =>
        `${tens ? digits[tens] : '1'}${ones ? digits[ones] : '0'}`)
      .replace(/[零〇一二两三四五六七八九]/g, ch => digits[ch]);
  }

  function venueMatches(actualName, query) {
    const actual = venueNormalize(actualName);
    const tokens = (query ?? '').trim().split(/\s+/).map(venueNormalize).filter(Boolean);
    return Boolean(actual && tokens.length && tokens.every(token => actual.includes(token)));
  }

  function venueExactMatch(actualName, targetName) {
    const a = compact(actualName);
    const t = compact(targetName);
    return Boolean(a && t && a === t);
  }

  function bookingVenueName(text, court = '') {
    let base = (text ?? '').split(/[。；;\n]|预估费用|费用\s*[:：]/)[0].trim();
    if (court) {
      const escaped = court.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      base = base.replace(new RegExp(`[-－—\\s]+${escaped}$`), '').trim();
    }
    return base.split(/[-－—](?=\s*(?:场地|球场|泳池|球台|场)?(?:0*\d|[A-Za-z]\d*(?:号?场)?|VIP\d*))/i)[0].trim();
  }

  function label(element) {
    return element?.innerText?.trim() ?? '';
  }

  function onScreen(element) {
    return element?.isConnected && element.getClientRects().length > 0 &&
      !element.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(element).visibility === 'visible';
  }

  function timeRange(value) {
    const text = (value ?? '').normalize('NFKC');
    const pair = text.match(/(?:^|\D)(\d{1,2})\s*:\s*(\d{2})\s*(?:-|–|—|~|～|至)\s*(\d{1,2})\s*:\s*(\d{2})(?!\d)/);
    if (!pair) return null;
    const [, fromHour, fromMinute, toHour, toMinute] = pair.map(Number);
    if (fromHour > 23 || toHour > 24 || fromMinute > 59 || toMinute > 59 || (toHour === 24 && toMinute)) return null;
    const from = fromHour * 60 + fromMinute;
    const to = toHour * 60 + toMinute;
    return from < to ? [from, to] : null;
  }

  function formatRange(from, to) {
    const pad = n => String(n).padStart(2, '0');
    return `${pad(Math.floor(from / 60))}:${pad(from % 60)}-${pad(Math.floor(to / 60))}:${pad(to % 60)}`;
  }

  function candidateRanges(value) {
    const lines = (value ?? '').split(/[\n,，;；、]+/).map(line => line.trim()).filter(Boolean);
    const candidates = new Map();
    for (const line of lines) {
      if (!/^\d{1,2}:\d{2}(?:-|–|—|~|～|至)\d{1,2}:\d{2}$/.test(compact(line))) return null;
      const range = timeRange(line);
      if (!range) return null;
      const key = range.join('-');
      candidates.set(key, range);
    }
    return [...candidates.values()];
  }

  function dateKey(value, target) {
    const text = (value ?? '').normalize('NFKC');
    const full = text.match(/(?:^|\D)(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/);
    const partial = text.match(/(?:^|[^\d:/.-])(\d{1,2})(?:\s*[-/.]\s*(\d{1,2})(?![\d:])|\s*月\s*(\d{1,2})\s*日?)(?=$|[^\d:/.-])/);
    const pad = number => number.padStart(2, '0');
    if (full) return `${full[1]}-${pad(full[2])}-${pad(full[3])}`;
    if (partial) return `${target.slice(0, 4)}-${pad(partial[1])}-${pad(partial[2] ?? partial[3])}`;
    return '';
  }

  function courtKey(value) {
    const cleaned = compact(value);
    return cleaned.match(/^(?:场地|场|球场)?0*(\d+)(?:号场地|号场|号|场地|场)?$/)?.[1] ?? cleaned;
  }

  function textHasCourt(text, court) {
    const compactText = compact(text);
    const num = courtKey(court);
    if (/^\d+$/.test(num)) {
      return new RegExp(`(?:场地|球场|场|-|－|—)0*${num}(?!\\d)`).test(compactText);
    }
    const compactCourt = compact(court);
    return Boolean(compactCourt && compactText.includes(compactCourt));
  }

  function candidateCourts(value) {
    const items = (value ?? '').split(/[\n,，;；、]+/).map(item => item.trim()).filter(Boolean);
    if (!items.length) return { courts: [], allowAny: true };
    const courts = new Set();
    let allowAny = false;
    for (const item of items) {
      if (/^(?:任意|不限|随便|\*)$/.test(compact(item))) {
        allowAny = true;
        continue;
      }
      const key = courtKey(item);
      if (key) courts.add(key);
    }
    return { courts: [...courts], allowAny: allowAny || courts.size === 0 };
  }

  function parseReleaseTime(value) {
    const raw = (value ?? '').trim() || '22:00:00';
    const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3] ?? '0');
    if (hour > 23 || minute > 59 || second > 59) return null;
    return [hour, minute, second];
  }

  function clampPreReload(value) {
    if (value === '' || value == null) return PRE_RELOAD_MS;
    const num = Number(value);
    return Number.isFinite(num) ? Math.max(0, Math.min(1500, Math.round(num))) : PRE_RELOAD_MS;
  }

  function nextRelease(now = Date.now(), timeStr = '22:00:00') {
    const [hour, minute, second] = parseReleaseTime(timeStr) ?? [22, 0, 0];
    const local = new Date(now + chinaOffset);
    const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour - 8, minute, second);
    return today > now ? today : today + 24 * 60 * 60 * 1000;
  }

  function beijingDateString(timestamp, offsetDays = 0) {
    const d = new Date(timestamp + chinaOffset + offsetDays * 86_400_000);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  function weekdayLabel(dateStr) {
    const m = String(dateStr ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
    return `星期${'日一二三四五六'[day]}`;
  }

  function releaseTargetDate(now = Date.now(), timeStr = '22:00:00') {
    return beijingDateString(nextRelease(now, timeStr), 3);
  }

  function clockNow() {
    return Date.now() + (job?.serverOffsetMs ?? serverOffsetMs);
  }

  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const pad = n => String(n).padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  }

  function updateTabTitle(tag) {
    if (typeof document === 'undefined' || typeof document.title !== 'string') return;
    if (!tag) {
      if (titleOwned) {
        document.title = baseTitle;
        titleOwned = false;
      }
      return;
    }
    if (!titleOwned) {
      baseTitle = document.title;
      titleOwned = true;
    }
    document.title = baseTitle ? `${tag} ${baseTitle}` : tag;
  }

  function playAlert(kind) {
    try {
      const Ctx = typeof AudioContext !== 'undefined' ? AudioContext :
        typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const tones = kind === 'success' ? [880, 1175] : kind === 'warn' ? [660, 660] : [330];
      tones.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        const start = audioCtx.currentTime + idx * 0.14;
        osc.start(start);
        osc.stop(start + 0.11);
      });
    } catch {}
  }

  function slotId(hours, court) {
    return `${hours[0]}-${hours[1]}|${courtKey(court)}`;
  }

  function comboId(items) {
    return items.map(item => slotId(item.hours, item.court)).sort().join('+');
  }

  function resetDateSwitch() {
    dateSwitch = { clickedAt: 0, hadPrevTable: false, prevSig: '', prevFirstBtn: null, sawLoading: false };
    emptyTableSince = 0;
    noAvailSince = 0;
  }

  function isPageLoading() {
    if ([...document.querySelectorAll('[role="progressbar"], [aria-busy="true"], .loading, .el-loading-mask, .el-loading-spinner')].some(onScreen)) return true;
    return !visibleDialogs().length && [...document.querySelectorAll('.v-overlay--active')].some(onScreen);
  }

  function tableSignature(rows) {
    return rows.map(row => `${row.hours.join('-')}:${row.options.map(opt =>
      `${courtKey(opt.court)}=${opt.button?.className ?? ''}:${label(opt.button)}`).join(',')}`).join('|');
  }

  function bookingDates(main, now = Date.now()) {
    const currentYear = new Date(now + chinaOffset).getUTCFullYear();
    return [...main.querySelectorAll('.date-selector .date-item')].filter(onScreen).map(element => {
      const dateText = label(element.querySelector('.date-number'));
      const date = [currentYear, currentYear + 1, currentYear - 1]
        .map(year => dateKey(dateText, String(year))).filter(Boolean)
        .sort((a, b) => Math.abs(Date.parse(a) - now) - Math.abs(Date.parse(b) - now))[0];
      return { element, date, selected: element.classList.contains('selected') };
    }).filter(item => item.date);
  }

  function slotRows(main) {
    const table = main.querySelector('.time-slot-table table');
    const header = table?.tHead?.rows[0];
    const columns = header ? [...header.cells] : [];
    const layoutMatches = table?.tHead?.rows.length === 1 && columns.every(cell => cell.colSpan === 1);
    const rows = table ? [...table.tBodies].flatMap(body => [...body.rows]) : [];
    return rows.filter(onScreen).flatMap(row => {
      const [timeCell, ...cells] = [...row.cells];
      const hours = timeRange(label(timeCell));
      if (!hours) return [];
      const mapped = layoutMatches && columns.length === row.cells.length &&
        [...row.cells].every(cell => cell.colSpan === 1 && cell.rowSpan === 1);
      return [{ hours, timeCell, options: mapped ? cells.map((cell, index) => ({
        cell, court: label(columns[index + 1]), button: cell.querySelector('button.slot-btn'),
      })) : [] }];
    });
  }

  function enabledButton(element, text) {
    return onScreen(element) && !element.disabled && element.getAttribute('aria-disabled') !== 'true' &&
      label(element) === text;
  }

  function isBookButton(button) {
    if (!onScreen(button) || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    const text = compact(label(button));
    return text === '预约' || (text.endsWith('预约') && !/取消|我的|历史|查看/.test(text));
  }

  function isAvailableSlotButton(button) {
    return onScreen(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' &&
      /^可预约(?:\s*[(\（].*)?$/.test(label(button));
  }

  function getMain() {
    return document.querySelector('main') ?? document.body;
  }

  function hasAppShell() {
    return [...document.querySelectorAll('h1, h2')].some(heading =>
      ['体育场馆管理与预约系统', '场地选择'].includes(label(heading))) ||
      Boolean(document.querySelector('.venue-name') && document.querySelector('.time-slot-table'));
  }

  function pickAvailable(rows, plan, failedSet = new Set(), bookedHours = new Set(), failedCombos = new Set()) {
    const matchedRows = [];
    const seenRowKeys = new Set();
    for (const [from, to] of plan.candidates ?? []) {
      for (const row of rows) {
        const key = row.hours.join('-');
        if (!seenRowKeys.has(key) && !bookedHours.has(key) && row.hours[0] >= from && row.hours[1] <= to) {
          seenRowKeys.add(key);
          matchedRows.push(row);
        }
      }
    }
    if (!matchedRows.length) return [];

    const courts = plan.courts ?? [];
    const allowAny = plan.allowAny ?? (courts.length === 0 || Boolean(plan.fallbackAnyCourt));
    const target = Math.max(1, Math.min(2, Number(plan.slotCount) || 1));
    const courtFirst = plan.priorityMode === 'court' && courts.length > 0;

    const isAvail = (row, option) => Boolean(option.button?.classList.contains('available') &&
      isAvailableSlotButton(option.button) && !failedSet.has(slotId(row.hours, option.court)));

    const orderedOptions = row => {
      const ordered = [];
      const seen = new Set();
      for (const wanted of courts) {
        for (const option of row.options) {
          const key = courtKey(option.court);
          if (key === wanted && !seen.has(key) && isAvail(row, option)) {
            seen.add(key);
            ordered.push(option);
          }
        }
      }
      if (allowAny) {
        for (const option of row.options) {
          const key = courtKey(option.court);
          if (!seen.has(key) && isAvail(row, option)) {
            seen.add(key);
            ordered.push(option);
          }
        }
      }
      return ordered;
    };

    if (target === 1) {
      if (courtFirst) {
        for (const wanted of courts) {
          for (const row of matchedRows) {
            const opt = orderedOptions(row).find(item => courtKey(item.court) === wanted);
            if (opt) return [{ ...opt, hours: row.hours }];
          }
        }
      }
      for (const row of matchedRows) {
        const [first] = orderedOptions(row);
        if (first) return [{ ...first, hours: row.hours }];
      }
      return [];
    }

    const availRows = matchedRows
      .map(row => ({ row, options: orderedOptions(row) }))
      .filter(entry => entry.options.length > 0);
    if (!availRows.length) return [];

    const courtOrder = [...courts];
    if (allowAny) {
      for (const row of matchedRows) {
        for (const option of row.options) {
          const key = courtKey(option.court);
          if (!courtOrder.includes(key)) courtOrder.push(key);
        }
      }
    }

    if (courtFirst) {
      for (const wanted of courts) {
        for (let i = 0; i < availRows.length; i++) {
          for (let j = i + 1; j < availRows.length; j++) {
            const entryA = availRows[i];
            const entryB = availRows[j];
            const optA = entryA.options.find(item => courtKey(item.court) === wanted);
            const optB = entryB.options.find(item => courtKey(item.court) === wanted);
            if (optA && optB) {
              const pair = [{ ...optA, hours: entryA.row.hours }, { ...optB, hours: entryB.row.hours }];
              if (!failedCombos.has(comboId(pair))) return pair;
            }
          }
        }
      }
    }

    for (let i = 0; i < availRows.length; i++) {
      for (let j = i + 1; j < availRows.length; j++) {
        const entryA = availRows[i];
        const entryB = availRows[j];
        for (const wanted of courtOrder) {
          const optA = entryA.options.find(item => courtKey(item.court) === wanted);
          const optB = entryB.options.find(item => courtKey(item.court) === wanted);
          if (optA && optB) {
            const pair = [{ ...optA, hours: entryA.row.hours }, { ...optB, hours: entryB.row.hours }];
            if (!failedCombos.has(comboId(pair))) return pair;
          }
        }
        for (const optA of entryA.options) {
          for (const optB of entryB.options) {
            const pair = [{ ...optA, hours: entryA.row.hours }, { ...optB, hours: entryB.row.hours }];
            if (!failedCombos.has(comboId(pair))) return pair;
          }
        }
      }
    }

    if (plan.allowPartialSlots === false) return [];
    if (courtFirst) {
      for (const wanted of courts) {
        for (const entry of availRows) {
          const opt = entry.options.find(item => courtKey(item.court) === wanted);
          if (opt) return [{ ...opt, hours: entry.row.hours }];
        }
      }
    }
    return [{ ...availRows[0].options[0], hours: availRows[0].row.hours }];
  }

  function visibleDialogs() {
    const selectors = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], .v-dialog--active, .el-message-box__wrapper, .el-dialog__wrapper, .ant-modal-wrap, .modal.show, .popup-mask, .dialog-mask, .modal-mask, .custom-dialog, .success-modal';
    return [...document.querySelectorAll(selectors)].filter(el => onScreen(el) && label(el).length > 0);
  }

  function visibleToasts() {
    const selectors = '.v-snack__wrapper, .v-snackbar--active, .el-message, .ant-message-notice, [role="alert"]';
    return [...document.querySelectorAll(selectors)].filter(el => onScreen(el) && label(el).length > 0);
  }

  function findVisibleDialog() {
    return visibleDialogs()[0] ?? null;
  }

  function classifyNotice(text) {
    const clean = (text ?? '').trim();
    if (!clean) return null;
    if (/正在进行人机|人机识别|人机访问验证|web应用防火墙|应用防火墙|\bwaf\b|安全验证|访问验证|行为验证|请完成验证|验证码|滑块|人机|图形码|扫码|去支付|确认支付|支付确认|待支付|付款|微信支付|支付宝/i.test(clean)) return 'manual';
    if (/余额不足|运动时不足|超出.{0,6}上限|预约上限|每日上限|每周上限|黑名单|违约|未登录|登录已过期|登录超时|权限不足|非开放时间/.test(clean)) return 'fatal';
    if (/已被预约|已被预订|已被占用|手慢|已满|无余位|余位不足|不可预约|场次冲突|时段不可用|已被他人/.test(clean)) return 'retryable';
    if (/(?:尚未|还未|未能|没有|没能|未|不|无法|并非).{0,12}(?:预约(?:已)?成功|预订成功|下单成功)|(?:预约失败|预订失败|提交失败|系统繁忙|网络异常|请求失败|待确认|请稍后确认|处理中|排队中)/.test(clean)) return 'uncertain';
    if (/预约(?:已)?成功|预订成功|下单成功/.test(clean)) return 'success';
    return 'unknown';
  }

  function hasCustomSuccess() {
    return label(document.body).split(/\r?\n/).some(line =>
      /^(?:您已经预约成功|预约已成功)[。！!.]?$/.test(line.trim()));
  }

  function hasHumanCheck() {
    const gateSelectors = 'iframe[src*="captcha" i], iframe[src*="turnstile" i], iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="geetest" i], #cf-challenge-running, .cf-turnstile, .g-recaptcha, .h-captcha';
    if ([...document.querySelectorAll(gateSelectors)].some(onScreen)) return true;
    const antiBotPattern = /正在进行人机|人机识别|人机访问验证|人机验证|web应用防火墙|应用防火墙|\bwaf\b|安全验证|访问验证|行为验证|滑块验证|请完成验证|验证码|图形码|verify you are human|just a moment|checking your browser/i;
    if ([...visibleDialogs(), ...visibleToasts()].some(el => antiBotPattern.test(label(el)))) return true;
    if (!hasAppShell()) {
      const pageText = `${document.title ?? ''}\n${label(document.body)}`;
      if (antiBotPattern.test(pageText)) return true;
    }
    return false;
  }

  function dismissDialog(dialog) {
    if (!dialog) return false;
    const buttons = [...dialog.querySelectorAll('button, [role="button"], .close, [aria-label*="关闭"], [aria-label*="close" i]')];
    const validBtn = btn => onScreen(btn) && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
    const target = buttons.find(btn => validBtn(btn) && (
      btn.matches('.close, [aria-label*="关闭"], [aria-label*="close" i]') ||
      /^(关闭|知道了|我知道了|×|✕)$/i.test(label(btn))
    )) || buttons.find(btn => validBtn(btn) && /^(确定|好的|取消|OK|X)$/i.test(label(btn)));
    if (!target || target === lastDismissed) return false;
    lastDismissed = target;
    target.click();
    return true;
  }

  function locate() {
    const marks = new Map();
    const mark = (element, className = highlightClass) => marks.set(element, className);
    const main = getMain();
    const blocked = hasHumanCheck();
    const appReady = !blocked && hasAppShell();
    const currentRoute = location.hash.split('?')[0];

    if (appReady && main && currentRoute.startsWith('#/booking/')) {
      locateSlots(main, mark);
    }

    for (const [element, className] of highlighted) {
      if (marks.get(element) !== className) element.classList.remove(className);
    }
    for (const [element, className] of marks) {
      if (!element.classList.contains(className)) element.classList.add(className);
    }
    highlighted = marks;
    if (typeof renderChips === 'function') renderChips();
    if (typeof refreshGuide === 'function') refreshGuide();
  }

  function locateSlots(main, mark) {
    const venue = label(main.querySelector('.venue-name'));
    const venueMatched = preferences.venueRoute ? venueExactMatch(venue, preferences.venue) : venueMatches(venue, preferences.venue);
    if (preferences.venue && venue && !venueMatched) {
      return '当前场馆不符合已保存的场馆关键词。';
    }
    const wantedHours = candidateRanges(preferences.hours);
    if (!wantedHours?.length) return '填写并保存候选时间段，例如 19:00-20:00。';

    let dateHint = '';
    if (preferences.date) {
      const dates = bookingDates(main);
      dates.filter(day => day.date === preferences.date).forEach(day => mark(day.element, dateClass));
      const hasTargetDate = dates.some(day => day.date === preferences.date);
      const activeDate = dates.find(day => day.selected)?.date;
      if (dates.length && !hasTargetDate) {
        dateHint = `目标日期 ${preferences.date} 尚未放场，以下按当前日期预览匹配项。`;
      } else if (activeDate && activeDate !== preferences.date) {
        return `请先切到目标日期 ${preferences.date}。`;
      } else if (!activeDate) {
        dateHint = `请核对网页日期是否为 ${preferences.date}。`;
      }
    }

    const rows = slotRows(main);
    if (!rows.length) return `${dateHint}网页还没有显示可识别的场次表。`;
    const { courts } = candidateCourts(preferences.court);
    let count = 0;
    for (const { hours, timeCell, options } of rows) {
      if (!wantedHours.some(([from, to]) => hours[0] >= from && hours[1] <= to)) continue;
      if (!courts.length) {
        mark(timeCell);
        count += 1;
        continue;
      }
      for (const option of options.filter(item => courts.includes(courtKey(item.court)) && onScreen(item.cell))) {
        mark(option.cell);
        count += 1;
      }
    }

    if (count) return `${dateHint}已标出 ${count} 个匹配项。余位和费用以原网页为准。`;
    if (courts.length && !rows.some(row => row.options.some(item => courts.includes(courtKey(item.court))))) {
      return `${dateHint}未识别所填场号，请按表头填写或留空选任意场号。`;
    }
    return `${dateHint}当前表格中没有完整落在所选时间段内的匹配项。`;
  }

  function save() {
    fields.releaseTime.setCustomValidity('');
    if (fields.releaseTime.value.trim() && !parseReleaseTime(fields.releaseTime.value)) {
      fields.releaseTime.setCustomValidity('请填写有效的开抢时间，例如 22:00:00。');
      fields.releaseTime.reportValidity();
      return false;
    }
    preferences = Object.fromEntries(fieldNames.map(key => {
      if (key === 'fallbackAnyCourt' || key === 'allowPartialSlots') return [key, Boolean(fields[key].checked)];
      if (key === 'priorityMode') return [key, fields[key].value === 'court' ? 'court' : 'time'];
      if (key === 'slotCount') return [key, fields[key].value.trim() || '1'];
      if (key === 'releaseTime') return [key, fields[key].value.trim() || '22:00:00'];
      return [key, fields[key].value.trim()];
    }));
    const { releaseTime: _sessionOnlyReleaseTime, ...persisted } = preferences;
    try { localStorage.setItem(savedKey, JSON.stringify(persisted)); } catch {}
    locate();
    return true;
  }

  function storeJob(value) {
    const next = { ...value, version: JOB_SCHEMA_VERSION };
    try {
      sessionStorage.setItem(timerKey, JSON.stringify(next));
      job = next;
      return true;
    } catch {
      const note = '无法保存预约任务，已停止自动操作。请检查浏览器存储设置，并核实「我的预约」。';
      let cleared = false;
      try {
        sessionStorage.removeItem(timerKey);
        cleared = true;
      } catch {}
      job = {
        ...next,
        phase: 'finished',
        kind: 'warn',
        note: `${next.phase === 'finished' ? next.note + ' ' : ''}${note}${cleared ? '' : '请关闭本标签页，避免旧任务在刷新后恢复。'}`,
      };
      if (runLog && runLog.runId === job.runId) {
        runLog.result = job.note;
        runLog.kind = job.kind;
        recordLog(job.note, true);
      }
      return false;
    }
  }

  function loadLogHistory() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = read(() => localStorage, logKey);
      if (Array.isArray(raw)) return raw.filter(item => item && Array.isArray(item.events));
      if (raw && Array.isArray(raw.events)) return [raw];
    } catch {}
    return [];
  }

  function saveRunLog() {
    try {
      if (runLog && typeof localStorage !== 'undefined') {
        const history = loadLogHistory();
        const idx = runLog.runId ? history.findIndex(item => item.runId === runLog.runId) : -1;
        if (idx >= 0) history[idx] = runLog;
        else history.unshift(runLog);
        localStorage.setItem(logKey, JSON.stringify(history.slice(0, MAX_LOG_HISTORY)));
      }
    } catch {}
    if (typeof renderRunLog === 'function') renderRunLog();
  }

  function startRunLog(meta) {
    runLog = {
      runId: meta.runId || '',
      venue: meta.venue || '',
      date: meta.date || '',
      serverOffsetMs: meta.serverOffsetMs ?? 0,
      startedAt: meta.startedAt ?? Date.now(),
      armedAt: meta.armedAt ?? Date.now(),
      result: '',
      kind: '',
      events: [],
    };
    recordLog(`启动任务: 场馆="${runLog.venue}" 日期=${runLog.date} 时段=${meta.hours || '-'} 场号=${meta.courts || '任意'} 校时=${runLog.serverOffsetMs}ms`, true);
  }

  function recordLog(msg, force = false) {
    const rawMsg = String(msg ?? '').trim();
    if (!rawMsg) return;
    if (job?.runId && runLog?.runId && runLog.runId !== job.runId) {
      runLog = null;
    }
    if (!runLog) {
      runLog = {
        runId: job?.runId || '',
        venue: job?.plan?.resolvedVenue || job?.plan?.venue || '',
        date: job?.plan?.date || '',
        serverOffsetMs: job?.serverOffsetMs ?? serverOffsetMs ?? 0,
        startedAt: job?.at ?? clockNow(),
        armedAt: Date.now(),
        result: '',
        kind: '',
        events: [],
      };
    }
    if (!force && runLog.lastRaw === rawMsg) return;
    runLog.lastRaw = rawMsg;
    const now = clockNow();
    const d = new Date(now + chinaOffset);
    const pad2 = n => String(n).padStart(2, '0');
    const pad3 = n => String(n).padStart(3, '0');
    const ts = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}.${pad3(d.getUTCMilliseconds())}`;
    const baseAt = job?.at ?? runLog.startedAt ?? now;
    const diffSec = ((now - baseAt) / 1000).toFixed(2);
    const delta = `${now >= baseAt ? '+' : ''}${diffSec}s`;
    runLog.events.push(`[${ts} | ${delta}] ${rawMsg}`);
    if (runLog.events.length > 45) runLog.events = runLog.events.slice(-45);
    saveRunLog();
  }

  function finish(note, kind = 'fail') {
    if (runLog) {
      runLog.result = note;
      runLog.kind = kind;
    }
    recordLog(`结束(${kind}): ${note}`, true);
    playAlert(kind);
    storeJob({ runId: job?.runId, phase: 'finished', note, kind });
    checkReservation();
  }

  function route() {
    return location.hash.split('?')[0] || '#/';
  }

  function hasLoginPrompt() {
    return [...document.querySelectorAll('button, a')].some(el =>
      onScreen(el) && /^(?:登录|统一身份认证登录)$/.test(compact(label(el))));
  }

  function loggedIn() {
    if (hasLoginPrompt()) return false;
    const hasLogout = [...document.querySelectorAll('header button'), ...document.querySelectorAll('button')]
      .some(button => enabledButton(button, '登出'));
    if (hasLogout) return true;
    return Boolean(document.querySelector('.venue-name') && document.querySelector('.time-slot-table'));
  }

  function matchesVenue(main) {
    const actual = label(main?.querySelector('.venue-name'));
    if (job.plan.resolvedVenue) return compact(actual) === compact(job.plan.resolvedVenue);
    return venueMatches(actual, job.plan.venue);
  }

  function prepareVenue(main) {
    const current = route();
    if (current.startsWith('#/booking/') && matchesVenue(main)) {
      const resolvedVenue = label(main?.querySelector('.venue-name'));
      if (!storeJob({ ...job, phase: 'ready', venueRoute: current, fullHash: location.hash, plan: { ...job.plan, resolvedVenue } })) {
        return job.note;
      }
      return '';
    }
    return `请先在官网打开「${job.plan.venue}」预约界面。`;
  }

  function myBookingElements(main) {
    const selector = '.my-bookings li.booking-item, .my-bookings .booking-item, .my-bookings li, .my-bookings .booking-card';
    const items = [...new Set([
      ...(main?.querySelectorAll(selector) ?? []),
      ...document.querySelectorAll(selector),
    ])];
    return items.filter(el => !el.querySelector?.('li, .booking-item, .booking-card'));
  }

  function parseBookingRecord(element) {
    const venueEl = element.querySelector?.('.booking-venue');
    const dateEl = element.querySelector?.('.booking-date');
    const timeEl = element.querySelector?.('.booking-time');
    const fullText = label(element);
    const lines = fullText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const venueText = venueEl ? label(venueEl) : (lines[0] ?? '');
    const fallbackBody = lines.slice(1).join(' ') || fullText;
    const dateText = dateEl ? label(dateEl) : fallbackBody;
    const timeText = timeEl ? label(timeEl) : (timeRange(dateText) ? dateText : fallbackBody);
    return {
      venueText,
      dateText,
      time: timeRange(timeText),
      date: dateKey(dateText, job.plan.date) || dateKey(fullText, job.plan.date),
    };
  }

  function isSlotBooked(main, item) {
    const targetVenue = job.plan.resolvedVenue || job.plan.venue;
    return myBookingElements(main).some(element => {
      const rec = parseBookingRecord(element);
      return venueExactMatch(bookingVenueName(rec.venueText, item.court), targetVenue) &&
        textHasCourt(rec.venueText, item.court) &&
        rec.date === job.plan.date &&
        rec.time?.[0] === item.hours[0] && rec.time[1] === item.hours[1];
    });
  }

  function bookedSummaryOnTarget(main, plan, rows) {
    const targetVenue = plan.resolvedVenue || plan.venue;
    const allHours = new Set();
    const matchingHours = new Set();
    const courts = plan.courts ?? [];
    const knownCourts = [...new Set([...courts, ...rows.flatMap(row => row.options.map(option => option.court))])];
    const allowAny = plan.allowAny ?? (courts.length === 0 || Boolean(plan.fallbackAnyCourt));
    for (const element of myBookingElements(main)) {
      const rec = parseBookingRecord(element);
      const venueOk = venueExactMatch(bookingVenueName(rec.venueText), targetVenue) ||
        knownCourts.some(c => venueExactMatch(bookingVenueName(rec.venueText, c), targetVenue));
      if (rec.time && venueOk && rec.date === plan.date) {
        const key = rec.time.join('-');
        allHours.add(key);
        if (allowAny || courts.some(c => textHasCourt(rec.venueText, c))) {
          matchingHours.add(key);
        }
      }
    }
    return { allHours, matchingHours };
  }

  function logSubmitNetActivity() {
    if (!submitNet.since || typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return;
    const entries = performance.getEntriesByType('resource') ?? [];
    for (const entry of entries) {
      if ((entry.initiatorType === 'fetch' || entry.initiatorType === 'xmlhttprequest') && entry.responseEnd >= submitNet.since) {
        if (submitNet.seen.size >= 6) break;
        const key = `${entry.name}|${Math.round(entry.startTime)}|${Math.round(entry.responseEnd)}`;
        if (submitNet.seen.has(key)) continue;
        submitNet.seen.add(key);
        let path;
        try { path = new URL(entry.name, location.href).pathname; } catch { path = String(entry.name || ''); }
        const dur = Math.round(entry.duration || 0);
        const status = entry.responseStatus ? ` status=${entry.responseStatus}` : '';
        recordLog(`提交后接口完成: ${path} (${dur}ms${status})`, true);
      }
    }
  }

  function advanceReservation(main) {
    const { plan } = job;
    const now = clockNow();
    const dates = bookingDates(main, now);
    const date = dates.find(item => item.date === plan.date);
    const rows = slotRows(main);
    if (rows.length) emptyTableSince = 0;
    if (!date) {
      recordLog(`目标日期 ${plan.date} 未出现（当前: ${dates.map(d => d.date).join(',') || '无'}）`);
      const lastReload = job.fullReloadAt ?? job.at;
      const retryReady = now >= job.at && (lastReload < job.at || now - lastReload >= FULL_RETRY_GAP_MS);
      if ((dates.length > 0 || rows.length > 0) && (job.fullRetries ?? 0) < MAX_FULL_RETRIES && retryReady) {
        recordLog(`目标日期尚未放场，补做第 ${(job.fullRetries ?? 0) + 1} 次整页刷新`, true);
        if (!storeJob({ ...job, phase: 'choosing', fullReloadAt: now, fullRetries: (job.fullRetries ?? 0) + 1 })) return checkReservation();
        reloading = true;
        stopTimerWorker();
        location.reload();
        return '目标日期尚未放场，正在重新刷新页面。';
      }
      return '等待目标日期出现在场次表。';
    }
    if (!date.selected) {
      if (job.phase === 'choosing' && date.element !== lastNavigation) {
        if (!rows.length) {
          if (!emptyTableSince) emptyTableSince = now;
          if (now - emptyTableSince < 1000) return '等待初始场次表加载完成。';
        }
        const prevSig = tableSignature(rows);
        const prevFirstBtn = rows[0]?.options.find(o => o.button)?.button ?? null;
        lastNavigation = date.element;
        dateSwitch = { clickedAt: now, hadPrevTable: rows.length > 0, prevSig, prevFirstBtn, sawLoading: false };
        recordLog(`点击切换目标日期 ${plan.date}（当前列表: ${dates.map(d => d.date).join(',')}）`);
        date.element.click();
      }
      return '正在切换到目标日期。';
    }

    if (isPageLoading()) {
      if (dateSwitch.clickedAt > 0) dateSwitch.sawLoading = true;
      return '等待目标日期的场次表更新。';
    }
    if (dateSwitch.clickedAt > 0) {
      const curFirstBtn = rows[0]?.options.find(o => o.button)?.button ?? null;
      const sigChanged = Boolean(dateSwitch.prevSig && tableSignature(rows) !== dateSwitch.prevSig);
      const domReplaced = Boolean(dateSwitch.prevFirstBtn && curFirstBtn && curFirstBtn !== dateSwitch.prevFirstBtn);
      const firstMount = !dateSwitch.hadPrevTable && rows.length > 0 && (dateSwitch.sawLoading || now - dateSwitch.clickedAt >= 250);
      if (sigChanged || domReplaced || dateSwitch.sawLoading || firstMount) {
        recordLog(`新日期场次表已就绪 (${[sigChanged && 'sig', domReplaced && 'dom', dateSwitch.sawLoading && 'loading', firstMount && 'mount'].filter(Boolean).join('+')})`);
        resetDateSwitch();
      } else if (now - dateSwitch.clickedAt < DATE_SWITCH_TIMEOUT_MS) {
        return '等待新日期场次表刷新。';
      } else {
        recordLog(`切日期等待超时(${DATE_SWITCH_TIMEOUT_MS}ms): rows=${rows.length}, sigSame=true, domSame=${curFirstBtn === dateSwitch.prevFirstBtn}`);
        return finish('目标日期的场次表未能核实更新，为防误约旧日期已停止提交。', 'fail');
      }
    }
    if (!rows.length) return '等待可识别的场次表。';

    if (job.phase === 'choosing') {
      const lingered = [...main.querySelectorAll('button.slot-btn.selected')];
      if (lingered.length) {
        if ((job.attempts ?? 0) === 0) return finish('网页已有手动选择的场次，自动任务已停止。', 'warn');
        for (const btn of lingered) {
          if (!deselectedButtons.has(btn)) {
            deselectedButtons.add(btn);
            btn.click();
          }
        }
        return '正在清除上次选中状态。';
      }
      const failedSet = new Set(job.failedSlots ?? []);
      const failedCombos = new Set(job.failedCombos ?? []);
      const { allHours, matchingHours } = bookedSummaryOnTarget(main, plan, rows);
      const matchedBookedCount = rows.filter(row => matchingHours.has(row.hours.join('-')) &&
        (plan.candidates ?? []).some(([from, to]) => row.hours[0] >= from && row.hours[1] <= to)).length;
      const remainingTarget = Math.max(0, (Number(plan.slotCount) || 1) - matchedBookedCount);
      if (remainingTarget === 0) return finish('预约成功：目标时段数已全部约齐。', 'success');
      const choices = pickAvailable(rows, { ...plan, slotCount: remainingTarget }, failedSet, allHours, failedCombos)
        .filter(item => !isSlotBooked(main, item));
      if (!choices.length) {
        if (matchedBookedCount > 0) {
          return finish(`已成功约到 ${matchedBookedCount} 个时段，其余候选时段/场号已无空位。`, 'warn');
        }
        const anyAvailInTable = rows.some(r => r.options.some(o => o.button?.classList.contains('available') && isAvailableSlotButton(o.button)));
        if (anyAvailInTable) {
          noAvailSince = 0;
        } else if ((job.attempts ?? 0) === 0 && !(job.failedSlots?.length) && !(job.failedCombos?.length)) {
          if (!noAvailSince) noAvailSince = now;
          if (now - noAvailSince < NO_AVAIL_WAIT_MS) {
            recordLog('目标日期暂未刷出可预约格子（等待场次状态加载）');
            return '等待官网加载可预约场次状态。';
          }
        }
        const sampleStates = rows
          .filter(r => (plan.candidates ?? []).some(([from, to]) => r.hours[0] >= from && r.hours[1] <= to))
          .slice(0, 4)
          .map(r => `${formatRange(r.hours[0], r.hours[1])}[${r.options.slice(0, 8).map(o => `${o.court}:${label(o.button) || '无'}`).join(',')}]`)
          .join(' ');
        recordLog(`无可用候选: rows=${rows.length}, anyAvail=${anyAvailInTable}, sample=${sampleStates || '无匹配时段'}`);
        return finish((job.failedSlots?.length || job.failedCombos?.length)
          ? '所有候选时段/场号均已被抢完或预约失败。'
          : '此次放场未找到可预约的候选时段/场号。');
      }
      noAvailSince = 0;
      const firstSnap = ((job.attempts ?? 0) === 0 && !job.loggedFirstSnap)
        ? rows
          .filter(r => (plan.candidates ?? []).some(([from, to]) => r.hours[0] >= from && r.hours[1] <= to))
          .slice(0, 4)
          .map(r => `${formatRange(r.hours[0], r.hours[1])}[${r.options.slice(0, 8).map(o => `${o.court}:${/^可预约/.test(label(o.button)) ? '可约' : (label(o.button) || '无')}`).join(',')}]`)
          .join(' ')
        : '';
      const selection = choices.map(choice => ({ hours: choice.hours, court: choice.court }));
      if (!storeJob({ ...job, phase: 'selected', selectedAt: now, selection, loggedFirstSnap: true })) return checkReservation();
      for (const choice of choices) choice.button.click();
      if (firstSnap) recordLog(`首屏候选状态: ${firstSnap}`, true);
      recordLog(`已点选候选: ${selection.map(s => `${formatRange(s.hours[0], s.hours[1])}@${s.court}`).join(', ')}`);
      return '已选中候选场次，正在核对并提交。';
    }

    const selection = job.selection ?? [];
    const selected = rows.flatMap(row => row.options.filter(item =>
      item.button?.classList.contains('selected') && /^已选择/.test(label(item.button)))
      .map(item => ({ ...item, hours: row.hours })));
    const expectedIds = new Set(selection.map(item => slotId(item.hours, item.court)));
    const selectedIds = new Set(selected.map(item => slotId(item.hours, item.court)));
    const allMatched = selected.length === selection.length && [...expectedIds].every(id => selectedIds.has(id));

    if (!allMatched) {
      if (selected.length < selection.length && [...selectedIds].every(id => expectedIds.has(id))) {
        if (now - (job.selectedAt ?? 0) < 2500) return '等待官网确认选中场次。';
        const failedSlots = [...new Set([...(job.failedSlots ?? []),
          ...selection.filter(item => !selectedIds.has(slotId(item.hours, item.court))).map(item => slotId(item.hours, item.court))])];
        if ((job.attempts ?? 0) < MAX_SUBMIT_ATTEMPTS) {
          if (!storeJob({ ...job, phase: 'retrying', retryAt: now, failedSlots })) return checkReservation();
          return '部分场次未能选中，正在切换候补场次。';
        }
        recordLog(`选中核对失败: expect=[${[...expectedIds].join(',')}] actual=[${[...selectedIds].join(',')}]`, true);
        return finish('部分场次未能选中，自动任务已停止。');
      }
      recordLog(`选中核对失败: expect=[${[...expectedIds].join(',')}] actual=[${[...selectedIds].join(',')}]`, true);
      return finish('当前选中的场次与设置不一致，自动任务已停止。');
    }

    const footer = document.querySelector('.booking-footer');
    if (!onScreen(footer)) return '等待官网显示预约栏。';
    const count = compact(label(footer.querySelector('.selected-slot'))).replace(/：/g, ':');
    const quote = label(footer.querySelector('.selected-venue'));
    const targetVenue = plan.resolvedVenue || plan.venue;
    const countOk = count === `已选择:${selection.length}个时段`;
    const venueOk = venueExactMatch(bookingVenueName(quote), targetVenue) ||
      selection.some(item => venueExactMatch(bookingVenueName(quote, item.court), targetVenue));
    const courtOk = selection.length !== 1 || textHasCourt(quote, selection[0].court);
    if (!countOk || !venueOk || !courtOk) {
      if (now - (job.selectedAt ?? 0) < 1500) return '等待官网更新预约栏信息。';
      recordLog(`预约栏校验失败: count="${count}" quote="${quote}"`);
      if (!countOk || !venueOk) return finish('官网预约栏的场次与设置不一致，自动任务已停止。', 'fail');
      return finish('官网预约栏的场号与设置不一致，自动任务已停止。', 'fail');
    }
    const buttons = [...footer.querySelectorAll('button')].filter(isBookButton);
    if (buttons.length !== 1) return '等待官网启用「预约」按钮。';
    preSubmitNotice = {
      dialogs: visibleDialogs().map(el => ({ el, text: label(el) })),
      toasts: visibleToasts().map(el => ({ el, text: label(el) })),
    };
    const preSubmitNotices = [...new Set([...preSubmitNotice.dialogs, ...preSubmitNotice.toasts].map(item => item.text))];
    const preSubmitHasSuccess = hasCustomSuccess();
    const attemptNo = (job.attempts ?? 0) + 1;
    submitNet = { since: typeof performance !== 'undefined' ? performance.now() : 0, seen: new Set() };
    if (!storeJob({ ...job, phase: 'submitted', submittedAt: now, attempts: attemptNo, preSubmitNotices, preSubmitHasSuccess })) return checkReservation();
    buttons[0].click();
    recordLog(`点击官网「预约」(第 ${attemptNo} 次): ${selection.map(s => `${formatRange(s.hours[0], s.hours[1])}@${s.court}`).join(', ')} | ${quote}`, true);
    return '已点击官网「预约」，正在核对结果。';
  }

  function ensureTimerWorker() {
    if (timerWorker || timerWorkerFailed) return timerWorker;
    if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') {
      timerWorkerFailed = true;
      return null;
    }
    try {
      const code = 'let t; self.onmessage = e => { clearTimeout(t); if (e.data && e.data.ms > 0) t = setTimeout(() => self.postMessage(e.data.seq), e.data.ms); };';
      const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      const worker = new Worker(blobUrl);
      URL.revokeObjectURL(blobUrl);
      worker.onmessage = e => { if (e.data === timerSeq) checkReservation(); };
      worker.onerror = () => {
        timerWorkerFailed = true;
        try { worker.terminate(); } catch {}
        if (timerWorker === worker) timerWorker = null;
      };
      timerWorker = worker;
    } catch {
      timerWorkerFailed = true;
      timerWorker = null;
    }
    return timerWorker;
  }

  function stopTimerWorker() {
    if (!timerWorker) return;
    try { timerWorker.terminate(); } catch {}
    timerWorker = null;
  }

  function clearCheckTimer() {
    timerSeq += 1;
    clearTimeout(timeout);
    if (timerWorker) {
      try { timerWorker.postMessage({ ms: 0, seq: timerSeq }); } catch {}
    }
  }

  function scheduleCheckTimer(ms, useWorker = false) {
    const seq = ++timerSeq;
    const delay = Math.max(1, Math.round(ms));
    timeout = setTimeout(() => { if (seq === timerSeq) checkReservation(); }, delay);
    if (useWorker) {
      const worker = ensureTimerWorker();
      if (worker) {
        try { worker.postMessage({ ms: delay, seq }); } catch {}
      }
    }
  }

  function checkReservation() {
    clearCheckTimer();
    if (reloading) return;
    const active = Boolean(job && job.phase !== 'finished');
    cancelButton.hidden = !active || job.phase === 'submitted';
    armButton.disabled = active;
    if (typeof configLock !== 'undefined') configLock.disabled = active;
    if (!job) {
      stopTimerWorker();
      summary.textContent = '待命';
      updateTabTitle('');
      const [h, m, s] = parseReleaseTime(preferences.releaseTime) ?? [22, 0, 0];
      const pad = n => String(n).padStart(2, '0');
      clock.value = idleNote || `北京时间 ${pad(h)}:${pad(m)}:${pad(s)} 开始。支持多时段与多场号/任意空场候补。`;
      return;
    }
    if (job.phase === 'finished') {
      stopTimerWorker();
      summary.textContent = '已结束';
      clock.value = job.note;
      updateTabTitle(job.kind === 'success' ? '[成功]' : job.kind === 'warn' ? '[需处理]' : '[结束]');
      return;
    }
    if (hasHumanCheck()) {
      return finish('检测到官网人机访问验证，自动任务已停止。请先在页面上手动完成验证，确认正常后再重新操作。', 'warn');
    }

    if (job.phase !== 'submitted') {
      const blockingNotice = [...visibleDialogs(), ...visibleToasts()].find(el =>
        ['manual', 'fatal', 'uncertain'].includes(classifyNotice(label(el))));
      const dialog = job.phase !== 'retrying' && findVisibleDialog();
      if (blockingNotice || dialog) {
        return finish(`遇到官网弹窗或需人工处理的提示，自动任务已停止，请手动查看：${label(blockingNotice || dialog).slice(0, 80)}`, 'warn');
      }
    }

    const localNow = Date.now();
    const now = clockNow();
    const main = getMain();
    if (lastDismissed && !findVisibleDialog()) lastDismissed = null;
    if (job.phase === 'submitted') {
      logSubmitNetActivity();
      const hasMemSnap = preSubmitNotice.dialogs.length > 0 || preSubmitNotice.toasts.length > 0;
      const persistedStale = new Set(job.preSubmitNotices ?? []);
      const isStale = (el, bucket) => {
        const txt = label(el);
        if (preSubmitNotice[bucket].some(item => item.el === el && item.text === txt)) return true;
        return !hasMemSnap && persistedStale.has(txt);
      };
      const notices = [
        ...visibleDialogs().filter(el => !isStale(el, 'dialogs')).map(el => ({ el, isDialog: true })),
        ...visibleToasts().filter(el => !isStale(el, 'toasts')).map(el => ({ el, isDialog: false })),
      ].map(notice => {
        const text = label(notice.el);
        return { ...notice, text, kind: classifyNotice(text) };
      });
      const blockingNotice = notices.find(item => item.kind === 'manual') ??
        notices.find(item => ['fatal', 'uncertain'].includes(item.kind) || (item.isDialog && item.kind === 'unknown'));
      if (!blockingNotice && (job.selection ?? []).length && job.selection.every(item => isSlotBooked(main, item))) {
        return finish('预约成功：已在「我的预约」中看到目标场次。', 'success');
      }
      const customSuccess = !job.preSubmitHasSuccess && hasCustomSuccess();
      if (!blockingNotice && (customSuccess || notices.some(item => item.kind === 'success')) &&
          notices.some(item => item.kind === 'retryable')) {
        return finish('官网同时提示预约成功和场次冲突，请查看「我的预约」核实结果。', 'warn');
      }
      const notice = blockingNotice ?? notices.find(item => item.kind !== 'unknown');
      const dialog = notice?.isDialog ? notice.el : null;
      const noticeText = notice?.text;
      if (noticeText) {
        const kind = notice.kind;
        recordLog(`收到官网提示(${kind}): ${noticeText.slice(0, 80)}`);
        if (kind === 'success') return finish(`预约成功！官网提示：${noticeText.slice(0, 80)}`, 'success');
        if (kind === 'manual') return finish(`已点击「预约」，请手动完成验证或支付：${noticeText.slice(0, 80)}`, 'warn');
        if (kind === 'fatal') return finish(`预约失败（无法自动重试）：${noticeText.slice(0, 80)}`, 'fail');
        if (kind === 'uncertain') return finish(`官网提示异常（结果待核实），请查看「我的预约」：${noticeText.slice(0, 80)}`, 'warn');
        if (kind === 'retryable') {
          const selectionList = job.selection ?? [];
          const unbooked = selectionList.filter(item => !isSlotBooked(main, item));
          const targetList = unbooked.length ? unbooked : selectionList;
          const failedSlots = [...(job.failedSlots ?? [])];
          const failedCombos = [...(job.failedCombos ?? [])];
          if (targetList.length === 1) {
            failedSlots.push(slotId(targetList[0].hours, targetList[0].court));
          } else if (targetList.length > 1) {
            const noticeHour = timeRange(noticeText);
            const byHour = noticeHour ? targetList.filter(item => item.hours[0] === noticeHour[0] && item.hours[1] === noticeHour[1]) : [];
            const byCourt = targetList.filter(item => textHasCourt(noticeText, item.court));
            let specific = [];
            if (byHour.length && byCourt.length) {
              const both = byHour.filter(item => byCourt.includes(item));
              specific = both.length ? both : byHour;
            } else if (byHour.length) {
              specific = byHour;
            } else if (byCourt.length) {
              specific = byCourt;
            }
            if (specific.length > 0 && specific.length < targetList.length) {
              for (const item of specific) failedSlots.push(slotId(item.hours, item.court));
            } else {
              failedCombos.push(comboId(targetList));
            }
          }
          const uniqSlots = [...new Set(failedSlots)];
          const uniqCombos = [...new Set(failedCombos)];
          if ((job.attempts ?? 1) < MAX_SUBMIT_ATTEMPTS) {
            if (!storeJob({ ...job, phase: 'retrying', retryAt: now, failedSlots: uniqSlots, failedCombos: uniqCombos })) return checkReservation();
            if (dialog) dismissDialog(dialog);
            clock.value = unbooked.length < selectionList.length
              ? '部分时段已约到，正在为剩余时段自动换场候补。'
              : '该场次预约失败，正在自动切换下一个候选场号/时段。';
            scheduleCheckTimer(250);
            return;
          }
          return finish(`已连续尝试 ${job.attempts} 次均失败，最后提示：${noticeText.slice(0, 80)}`, 'fail');
        }
        if (dialog) return finish(`已点击「预约」，官网弹出窗口请手动查看：${noticeText.slice(0, 80)}`, 'warn');
      }
      if (customSuccess) {
        return finish('预约成功：官网已提示「您已经预约成功」。', 'success');
      }
      if (now - job.submittedAt >= SUBMIT_WAIT_TIMEOUT_MS) {
        const bookings = myBookingElements(main);
        const bookingSample = bookings.slice(0, 2).map(el => compact(label(el)).slice(0, 40)).join(' / ') || '无';
        const footerOn = onScreen(document.querySelector('.booking-footer'));
        recordLog(`提交核对超时(${SUBMIT_WAIT_TIMEOUT_MS / 1000}s): footer=${footerOn}, bookings=${bookings.length}[${bookingSample}]`, true);
        return finish('已点击官网「预约」，结果尚未核实。请查看「我的预约」或官网页面提示。', 'warn');
      }
      const waited = Math.max(0, Math.floor((now - job.submittedAt) / 1000));
      clock.value = waited >= 3
        ? `已点击官网「预约」，等待官网响应（已等 ${waited}s，高峰期较慢请勿重复点击）。`
        : '已点击官网「预约」，正在核对结果。';
      scheduleCheckTimer(150);
      return;
    }

    const deadlineWindow = (job.attempts ?? 0) > 0 ? RETRY_DEADLINE_MS : JOB_DEADLINE_MS;
    const deadlineClock = (job.serverOffsetMs ?? 0) > 0 ? Math.max(localNow, now - 15_000) : now;
    if (deadlineClock >= job.at + deadlineWindow) {
      if (job.phase === 'ready') {
        recordLog(`延迟唤醒超时: phase=ready, late=${now - job.at}ms, hidden=${typeof document !== 'undefined' ? document.hidden : false}`, true);
        return finish(`标签页延迟唤醒（已过开抢时间 ${((now - job.at) / 1000).toFixed(1)} 秒），请保持标签页在前台勿切走。本次未提交预约。`);
      }
      if ((job.attempts ?? 0) > 0) {
        recordLog(`超过 ${RETRY_DEADLINE_MS / 1000}s 重试窗口(已提交 ${job.attempts} 次): phase=${job.phase}, last="${clock.value}"`, true);
        return finish(`已超过 ${RETRY_DEADLINE_MS / 1000} 秒自动换场窗口（已提交过 ${job.attempts} 次预约），请查看「我的预约」核实结果，切勿盲目重复下单。`, 'warn');
      }
      recordLog(`超过 ${JOB_DEADLINE_MS / 1000}s 窗口: phase=${job.phase}, last="${clock.value}"`, true);
      return finish(`${clock.value || '网页未就绪。'}本次未提交预约。`);
    }

    const inSession = loggedIn();
    let prepareHint = '';
    if (job.phase === 'preparing' && inSession) {
      prepareHint = prepareVenue(main) || '';
      if (job.phase === 'finished') return checkReservation();
    }
    const preReload = clampPreReload(job.plan?.preReloadMs);
    if (job.phase === 'ready' && now >= job.at - preReload) {
      if (!inSession || route() !== job.venueRoute || !matchesVenue(main)) {
        recordLog(`到点前置检查失败: inSession=${inSession}, route=${route()}, expect=${job.venueRoute}, venue="${label(main?.querySelector('.venue-name'))}"`, true);
        return finish('到点时目标场馆页面或登录会话不可用，本次未提交预约。');
      }
      const ld = new Date(localNow + chinaOffset);
      const p2 = n => String(n).padStart(2, '0');
      const p3 = n => String(n).padStart(3, '0');
      const localTs = `${p2(ld.getUTCHours())}:${p2(ld.getUTCMinutes())}:${p2(ld.getUTCSeconds())}.${p3(ld.getUTCMilliseconds())}`;
      recordLog(`到点触发抢场: late=${now - job.at}ms, local=${localTs}, hidden=${typeof document !== 'undefined' ? document.hidden : false}, worker=${Boolean(timerWorker && !timerWorkerFailed)}`, true);
      if (!storeJob({ ...job, phase: 'choosing', fullReloadAt: now })) return checkReservation();
      clock.value = '开抢时间已到，正在刷新目标场馆。';
      reloading = true;
      stopTimerWorker();
      location.reload();
      return;
    }

    if (job.phase === 'choosing' && now < job.at) {
      clock.value = '已刷新目标场馆，等待开抢时间。';
      scheduleCheckTimer(Math.min(job.at - now, 100));
      return;
    }

    if (!inSession) {
      if (hasLoginPrompt()) {
        if (job.phase !== 'preparing' && job.phase !== 'ready') {
          return finish('登录会话已失效或被官网退回登录页，请重新登录后再操作。', 'warn');
        }
        summary.textContent = '待登录';
        updateTabTitle('[待登录]');
        clock.value = '等待官网登录会话。';
      } else {
        const waitingSession = job.phase === 'ready' || job.phase === 'preparing';
        summary.textContent = waitingSession ? '待登录' : '加载中';
        updateTabTitle(waitingSession ? '[待登录]' : '[加载中]');
        clock.value = waitingSession ? '等待官网登录会话。' : '等待官网页面加载完成。';
      }
    } else if (job.phase === 'preparing') {
      summary.textContent = '准备中';
      updateTabTitle('[准备中]');
      clock.value = prepareHint || `请打开「${job.plan.venue}」预约界面。`;
    } else if (job.phase === 'ready') {
      if (route() !== job.venueRoute || !matchesVenue(main)) {
        summary.textContent = '请切回';
        updateTabTitle('[请切回场馆]');
        clock.value = `注意：你已离开「${job.plan.resolvedVenue || job.plan.venue}」，请在 ${formatter.format(job.at)} 前切回该场馆页！`;
      } else {
        const remaining = Math.max(0, job.at - now);
        summary.textContent = '倒计时';
        updateTabTitle(`[${formatCountdown(remaining)}]`);
        const skewWarn = Math.abs(job.serverOffsetMs ?? 0) >= 3000 ? '（时差较大，建议校准电脑系统时间）' : '';
        const offsetTag = job.serverOffsetMs ? `（已校准时差 ${job.serverOffsetMs >= 0 ? '+' : ''}${(job.serverOffsetMs / 1000).toFixed(1)}s${skewWarn ? '·时差较大' : ''}）` : '';
        clock.value = `已打开目标场馆，将在 ${formatter.format(job.at)} 开始${offsetTag}。请保持此标签页在前台开启。`;
      }
    } else if (route() !== job.venueRoute) {
      if (route() === '#/' && (job.bounceRetries ?? 0) < MAX_BOUNCE_RETRIES) {
        lastNavigation = null;
        resetDateSwitch();
        deselectedButtons = new WeakSet();
        if (!storeJob({ ...job, phase: 'choosing', selection: null, bounceRetries: (job.bounceRetries ?? 0) + 1 })) return checkReservation();
        recordLog(`被弹回首页，第 ${job.bounceRetries} 次自动跳回`, true);
        location.hash = job.fullHash || job.venueRoute;
        summary.textContent = '重进中';
        updateTabTitle('[重进中]');
        clock.value = `被弹回场馆首页，正在自动跳回目标场馆（第 ${job.bounceRetries} 次）。`;
        scheduleCheckTimer(250);
        return;
      }
      return finish('官网已退回其他页面（可能负载过高），自动抢场已停止。', 'warn');
    } else {
      summary.textContent = '抢场中';
      updateTabTitle('[抢场中]');
      const venueName = label(main?.querySelector('.venue-name'));
      if (!venueName) {
        clock.value = '等待目标场馆页面加载完成。';
      } else if (!matchesVenue(main)) {
        return finish('已离开目标场馆，本次未提交预约。', 'fail');
      } else if (job.phase === 'retrying') {
        const dialogs = visibleDialogs();
        if (dialogs.length) {
          const nonRetryable = dialogs.find(d => classifyNotice(label(d)) !== 'retryable');
          if (nonRetryable) {
            const dialogText = label(nonRetryable);
            recordLog(`重试阶段遇到非冲突弹窗(${classifyNotice(dialogText)}): ${dialogText.slice(0, 80)}`, true);
            return finish(`遇到官网弹窗，为防误操作已停止自动重试，请手动查看：${dialogText.slice(0, 80)}`, 'warn');
          }
          dismissDialog(dialogs[0]);
          if (now - (job.retryAt ?? 0) >= 3000) {
            return finish('无法自动关闭失败弹窗，请手动关闭后重试。', 'warn');
          }
          clock.value = '正在关闭失败弹窗。';
        } else {
          const lingered = [...(main?.querySelectorAll('button.slot-btn.selected') ?? [])];
          if (lingered.length) {
            for (const btn of lingered) {
              if (!deselectedButtons.has(btn)) {
                deselectedButtons.add(btn);
                btn.click();
              }
            }
            if (now - (job.retryAt ?? 0) >= 2500) {
              return finish('无法取消上次选中场次，请手动刷新后重试。', 'warn');
            }
            clock.value = '正在取消上次选中状态。';
          } else {
            deselectedButtons = new WeakSet();
            if (!storeJob({ ...job, phase: 'choosing', selection: null })) return checkReservation();
            const status = advanceReservation(main);
            if (status) clock.value = status;
          }
        }
      } else {
        const status = advanceReservation(main);
        if (status) clock.value = status;
      }
    }

    if (job.phase === 'finished') return;
    let delay = 500;
    if (job.phase === 'ready') {
      const remaining = (job.at - clampPreReload(job.plan?.preReloadMs)) - now;
      delay = remaining > 5_000 ? 1_000 : remaining > 1_500 ? 100 : Math.max(10, Math.min(remaining, 15));
    } else if (job.phase === 'choosing' || job.phase === 'selected' || job.phase === 'retrying') {
      delay = 15;
    }
    scheduleCheckTimer(delay, job.phase === 'ready');
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    save();
  });
  fields.releaseTime.addEventListener('input', () => fields.releaseTime.setCustomValidity(''));
  fillCurrentButton.addEventListener('click', () => {
    const main = getMain();
    const venueName = label(main?.querySelector('.venue-name'));
    if (!route().startsWith('#/booking/') || !venueName) {
      idleNote = '请先在官网点进目标场馆的预约界面，再点「读取当前页」。';
      clock.value = idleNote;
      return;
    }
    const rows = slotRows(main);
    if (compact(fields.venue.value) !== compact(venueName) || (fields.venueRoute.value && fields.venueRoute.value !== route())) {
      fields.court.value = '';
      const validHours = new Set(rows.map(r => formatRange(r.hours[0], r.hours[1])));
      if (validHours.size) {
        const kept = (candidateRanges(fields.hours.value) ?? [])
          .map(([f, t]) => formatRange(f, t))
          .filter(hr => validHours.has(hr));
        fields.hours.value = kept.join('\n');
      }
    }
    fields.venue.value = venueName;
    fields.venueRoute.value = route();
    if (!fields.date.value || fields.date.value < beijingDateString(clockNow(), 0)) {
      fields.date.value = releaseTargetDate(clockNow(), fields.releaseTime.value);
    }
    idleNote = `已锁定：${venueName}。请继续点选时间段并启动抢场。`;
    save();
    clock.value = idleNote;
  });
  fillReleaseDateButton.addEventListener('click', () => {
    idleNote = '';
    fields.date.value = releaseTargetDate(clockNow(), fields.releaseTime.value);
    save();
  });
  armButton.addEventListener('click', () => {
    if (!form.reportValidity() || !save()) return;
    const currentVenue = label(getMain()?.querySelector('.venue-name'));
    if (!preferences.venue) {
      idleNote = '请先进入目标场馆预约页，点击第 ① 步「读取当前页」。';
      clock.value = idleNote;
      return;
    }
    if (!route().startsWith('#/booking/') || !venueExactMatch(currentVenue, preferences.venue) ||
        (preferences.venueRoute && route() !== preferences.venueRoute)) {
      idleNote = `当前不在「${preferences.venue}」预约界面，请先打开该场馆页再启动。`;
      clock.value = idleNote;
      return;
    }
    const candidates = candidateRanges(preferences.hours);
    const releaseParts = parseReleaseTime(preferences.releaseTime);
    const slotCount = Number(preferences.slotCount || 1);
    const missing = [];
    if (!preferences.date) missing.push('目标日期');
    if (!candidates?.length) missing.push('时间段');
    if (missing.length) {
      idleNote = `启动前请先点选 ${missing.join('、')}。`;
      clock.value = idleNote;
      return;
    }
    if (!releaseParts) {
      idleNote = '请填写有效的开抢时间，例如 22:00:00。';
      clock.value = idleNote;
      return;
    }
    if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 2) {
      idleNote = '目标预约时段数需为 1 或 2（官网单次最多选 2 个时段）。';
      clock.value = idleNote;
      return;
    }
    if (getMain()?.querySelector('button.slot-btn.selected')) {
      idleNote = '网页上已有手动选中的时段，请先取消选中。';
      clock.value = idleNote;
      return;
    }
    const armedAtMs = Date.now();
    const targetAt = nextRelease(armedAtMs, preferences.releaseTime);
    if (preferences.date < beijingDateString(targetAt)) {
      idleNote = '目标日期早于下次开抢日期，请重新选择。';
      clock.value = idleNote;
      return;
    }
    idleNote = '';
    try {
      const Ctx = typeof AudioContext !== 'undefined' ? AudioContext :
        typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      if (Ctx && !audioCtx) audioCtx = new Ctx();
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch {}
    const courtsInfo = candidateCourts(preferences.court);
    const allowAny = courtsInfo.allowAny || Boolean(preferences.fallbackAnyCourt);
    summary.textContent = '倒计时';
    lastNavigation = null;
    lastDismissed = null;
    preSubmitNotice = { dialogs: [], toasts: [] };
    deselectedButtons = new WeakSet();
    resetDateSwitch();
    const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    selectedLogRunId = runId;
    if (!storeJob({
      runId,
      phase: 'ready',
      venueRoute: route(),
      fullHash: location.hash,
      at: targetAt,
      serverOffsetMs: 0,
      attempts: 0,
      fullRetries: 0,
      failedSlots: [],
      failedCombos: [],
      plan: {
        ...preferences,
        preReloadMs: PRE_RELOAD_MS,
        priorityMode: preferences.priorityMode === 'court' ? 'court' : 'time',
        resolvedVenue: currentVenue,
        allowPartialSlots: Boolean(preferences.allowPartialSlots),
        candidates,
        courts: courtsInfo.courts,
        allowAny,
        slotCount,
      },
    })) return checkReservation();
    startRunLog({
      runId,
      startedAt: targetAt,
      armedAt: armedAtMs,
      venue: currentVenue,
      date: preferences.date,
      serverOffsetMs: 0,
      hours: candidates.map(([f, t]) => formatRange(f, t)).join(','),
      courts: courtsInfo.courts.join(',') || '任意',
    });
    checkReservation();
  });
  cancelButton.addEventListener('click', () => {
    idleNote = '';
    const note = (job?.attempts ?? 0) > 0 ? '已取消自动任务，请查看「我的预约」核实已提交的场次。' : '已取消自动任务。';
    finish(note, 'warn');
    refreshGuide();
  });

  function makeChip(text, idx, attr, value) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = idx >= 0 ? 'chip on' : 'chip';
    btn.setAttribute('aria-pressed', String(idx >= 0));
    btn.dataset[attr] = value;
    btn.textContent = text;
    if (idx >= 0) {
      const ord = document.createElement('span');
      ord.className = 'ord';
      ord.textContent = String(idx + 1);
      btn.prepend(ord);
    }
    return btn;
  }

  function renderChips() {
    const rows = slotRows(getMain());
    const tableHours = [...new Set(rows.map(r => formatRange(r.hours[0], r.hours[1])))];
    const selectedHours = (candidateRanges(fields.hours.value) ?? []).map(([f, t]) => formatRange(f, t));
    const hourOptions = [...new Set([...tableHours, ...selectedHours])];

    const tableCourts = [...new Set((rows[0]?.options ?? []).map(o => o.court).filter(Boolean))];
    const rawCourts = (fields.court.value ?? '').split(/[\n,，;；、]+/).map(s => s.trim()).filter(Boolean)
      .filter(s => !/^(?:任意|不限|随便|\*)$/.test(compact(s)));
    const selectedCourtKeys = candidateCourts(fields.court.value).courts;
    const courtOptions = [...tableCourts];
    for (const c of rawCourts) {
      if (!courtOptions.some(item => courtKey(item) === courtKey(c))) courtOptions.push(c);
    }

    const chipKey = JSON.stringify([hourOptions, selectedHours, courtOptions, selectedCourtKeys, tableHours.length > 0, tableCourts.length > 0]);
    if (chipKey === lastChipKey) return;
    lastChipKey = chipKey;

    clearHoursButton.hidden = selectedHours.length === 0;
    const hourButtons = hourOptions.map(hr => makeChip(hr, selectedHours.indexOf(hr), 'hour', hr));
    if (!tableHours.length) {
      const tip = document.createElement('div');
      tip.className = 'chip-empty';
      tip.textContent = '打开具体场馆页后自动读取该场馆的真实时间段';
      hourChips.replaceChildren(...hourButtons, tip);
    } else {
      hourChips.replaceChildren(...hourButtons);
    }

    const anyBtn = makeChip('任意空场', selectedCourtKeys.length === 0 ? -2 : -1, 'court', '');
    if (selectedCourtKeys.length === 0) {
      anyBtn.className = 'chip on';
      anyBtn.setAttribute('aria-pressed', 'true');
    }
    const courtButtons = courtOptions.map(c => makeChip(c, selectedCourtKeys.indexOf(courtKey(c)), 'court', c));
    if (!tableCourts.length) {
      const tip = document.createElement('div');
      tip.className = 'chip-empty';
      tip.textContent = '打开具体场馆页后自动读取真实场地名称';
      courtChips.replaceChildren(anyBtn, ...courtButtons, tip);
    } else {
      courtChips.replaceChildren(anyBtn, ...courtButtons);
    }
  }

  hourChips.addEventListener('click', event => {
    const btn = event.target.closest('button[data-hour]');
    if (!btn) return;
    idleNote = '';
    const hr = btn.dataset.hour;
    const current = (candidateRanges(fields.hours.value) ?? []).map(([f, t]) => formatRange(f, t));
    const next = current.includes(hr) ? current.filter(item => item !== hr) : [...current, hr];
    fields.hours.value = next.join('\n');
    save();
  });

  clearHoursButton.addEventListener('click', () => {
    idleNote = '';
    fields.hours.value = '';
    save();
  });

  courtChips.addEventListener('click', event => {
    const btn = event.target.closest('button[data-court]');
    if (!btn) return;
    idleNote = '';
    const val = btn.dataset.court;
    if (!val) {
      fields.court.value = '';
    } else {
      const key = courtKey(val);
      const current = (fields.court.value ?? '').split(/[\n,，;；、]+/).map(s => s.trim()).filter(Boolean)
        .filter(s => !/^(?:任意|不限|随便|\*)$/.test(compact(s)));
      const exists = current.some(item => courtKey(item) === key);
      const next = exists ? current.filter(item => courtKey(item) !== key) : [...current, val];
      fields.court.value = next.join(', ');
    }
    save();
  });

  function refreshGuide() {
    const currentVenue = label(getMain()?.querySelector('.venue-name'));
    const onBooking = route().startsWith('#/booking/') && Boolean(currentVenue);
    const lockedName = fields.venue.value.trim();
    const lockedRoute = fields.venueRoute.value.trim();
    const step1Done = Boolean(onBooking && lockedName && venueExactMatch(currentVenue, lockedName) && (!lockedRoute || route() === lockedRoute));
    venueDisplay.classList.toggle('locked', step1Done);
    if (step1Done) {
      venueDisplay.textContent = `已锁定：${currentVenue}`;
    } else if (onBooking) {
      venueDisplay.textContent = `当前页：${currentVenue}（点右上「读取当前页」锁定）`;
    } else {
      venueDisplay.textContent = '请先在官网点进目标场馆预约页，再点右上「读取当前页」';
    }
    const step2Done = Boolean(fields.date.value && candidateRanges(fields.hours.value)?.length);
    const targetReleaseDate = releaseTargetDate(clockNow(), fields.releaseTime.value);
    if (dateWeek) dateWeek.textContent = weekdayLabel(fields.date.value);
    if (dateWarn) dateWarn.hidden = !fields.date.value || fields.date.value === targetReleaseDate;
    const step3Done = Boolean(job && job.phase !== 'finished');
    const states = { 1: step1Done, 2: step2Done, 3: step3Done };
    for (const [step, done] of Object.entries(states)) {
      panel.querySelector(`.step[data-step="${step}"] .num`)?.classList.toggle('done', done);
    }
    const timeShort = (fields.releaseTime.value || '22:00:00').slice(0, 5);
    const parts = [timeShort, fields.priorityMode?.value === 'court' ? '场号优先' : '时段优先', fields.fallbackAnyCourt.checked || !fields.court.value.trim() ? '兜底空场' : '仅指定场号'];
    advTag.textContent = parts.join(' · ');
    armButton.textContent = `启动 ${timeShort} 自动抢场`;
  }

  for (const name of fieldNames) {
    if (fields[name].type === 'hidden') continue;
    const syncPrefs = () => {
      idleNote = '';
      let saved = false;
      if (!fields.hours.value.trim() || candidateRanges(fields.hours.value)?.length) {
        if (!fields.releaseTime.value.trim() || parseReleaseTime(fields.releaseTime.value)) saved = save();
      }
      if (!saved) refreshGuide();
    };
    fields[name].addEventListener('input', syncPrefs);
    fields[name].addEventListener('change', syncPrefs);
  }

  let selectedLogRunId = '';

  function formatLogEntry(entry) {
    if (!entry) return '';
    const headerLine = `场馆: ${entry.venue || '-'} | 日期: ${entry.date || '-'} | 校时: ${entry.serverOffsetMs ?? 0}ms`;
    const resultLine = entry.result ? `\n结果: ${entry.result}` : '';
    return `${headerLine}${resultLine}\n${(entry.events ?? []).join('\n')}`;
  }

  function renderRunLog() {
    if (!runLogBox || !runLogPre) return;
    let history = loadLogHistory();
    if (!history.length && runLog?.events?.length) history = [runLog];
    if (!history.length) {
      runLogBox.hidden = true;
      if (runLogSelect) runLogSelect.hidden = true;
      runLogPre.textContent = '';
      return;
    }
    let activeIdx = selectedLogRunId ? history.findIndex(item => item.runId === selectedLogRunId) : 0;
    if (activeIdx < 0) activeIdx = 0;
    selectedLogRunId = history[activeIdx].runId || '';
    if (runLogSelect) {
      if (history.length > 1) {
        const pad = n => String(n).padStart(2, '0');
        runLogSelect.replaceChildren(...history.map((entry, i) => {
          const d = new Date((entry.armedAt || entry.startedAt || Date.now()) + chinaOffset);
          const hhmm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
          const tag = entry.kind === 'success' ? '成功' : entry.kind === 'warn' ? '需处理' : entry.kind === 'fail' ? '失败' : '进行中';
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = `#${i + 1} [${tag}] ${hhmm} ${entry.venue || '-'} (${entry.date || '-'})`;
          return opt;
        }));
        runLogSelect.value = String(activeIdx);
        runLogSelect.hidden = false;
      } else {
        runLogSelect.hidden = true;
      }
    }
    runLogPre.textContent = formatLogEntry(history[activeIdx]);
    runLogBox.hidden = false;
  }

  runLogSelect?.addEventListener('change', () => {
    const idx = Number(runLogSelect.value);
    const history = loadLogHistory();
    const entry = history[idx];
    if (!entry) return;
    selectedLogRunId = entry.runId || '';
    runLogPre.textContent = formatLogEntry(entry);
  });

  copyLogButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const text = runLogPre.textContent;
    if (!text) return;
    const markCopied = () => {
      copyLogButton.textContent = '已复制';
      setTimeout(() => { copyLogButton.textContent = '复制日志'; }, 1500);
    };
    const fallbackCopy = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { if (document.execCommand('copy')) markCopied(); } catch {}
      ta.remove();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  });

  let queued = false;
  function scheduleLocate() {
    if (queued) return;
    queued = true;
    const activeGrab = Boolean(job && ['choosing', 'selected', 'retrying'].includes(job.phase));
    const run = () => {
      queued = false;
      if (dateSwitch.clickedAt > 0 && isPageLoading()) dateSwitch.sawLoading = true;
      const suppressLocate = Boolean(job && ['choosing', 'selected', 'retrying', 'submitted'].includes(job.phase));
      if (!suppressLocate) locate();
      checkReservation();
    };
    if (activeGrab) queueMicrotask(run);
    else requestAnimationFrame(run);
  }
  new MutationObserver(scheduleLocate).observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['class', 'disabled', 'aria-busy', 'aria-disabled', 'hidden', 'aria-hidden'],
  });
  window.addEventListener('hashchange', scheduleLocate);
  window.addEventListener('pageshow', checkReservation);
  function applyPosition(left, top) {
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - host.offsetWidth - margin);
    const maxTop = Math.max(margin, window.innerHeight - host.offsetHeight - margin);
    const clampedLeft = Math.min(Math.max(margin, Math.round(left)), maxLeft);
    const clampedTop = Math.min(Math.max(margin, Math.round(top)), maxTop);
    host.style.left = `${clampedLeft}px`;
    host.style.top = `${clampedTop}px`;
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    return { left: clampedLeft, top: clampedTop };
  }

  let dragState = null;
  let suppressClick = false;
  const savedPos = read(() => localStorage, posKey);
  if (savedPos && Number.isFinite(savedPos.left) && Number.isFinite(savedPos.top)) {
    applyPosition(savedPos.left, savedPos.top);
  }

  header.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const rect = host.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false,
    };
    try { header.setPointerCapture(event.pointerId); } catch {}
  });

  header.addEventListener('pointermove', (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved) {
      if (Math.hypot(dx, dy) <= 4) return;
      dragState.moved = true;
      header.classList.add('dragging');
    }
    applyPosition(dragState.originLeft + dx, dragState.originTop + dy);
  });

  function finishDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    dragState = null;
    header.classList.remove('dragging');
    try {
      if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
    } catch {}
    if (!wasMoved) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const rect = host.getBoundingClientRect();
    const pos = applyPosition(rect.left, rect.top);
    try { localStorage.setItem(posKey, JSON.stringify(pos)); } catch {}
  }

  header.addEventListener('pointerup', finishDrag);
  header.addEventListener('pointercancel', finishDrag);
  header.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  });

  function clampIfPositioned() {
    if (host.style.left && host.style.top) {
      applyPosition(parseFloat(host.style.left), parseFloat(host.style.top));
    }
  }

  window.addEventListener('resize', clampIfPositioned);

  for (const det of panel.querySelectorAll('details')) {
    det.addEventListener('toggle', () => requestAnimationFrame(clampIfPositioned));
  }

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(clampIfPositioned).observe(host);
  }

  document.addEventListener('visibilitychange', checkReservation);
  document.addEventListener('change', scheduleLocate);
  if (job) shell.open = true;
  const logHistory = loadLogHistory();
  runLog = (job?.runId ? logHistory.find(item => item.runId === job.runId) : logHistory[0]) ?? null;
  selectedLogRunId = runLog?.runId || '';
  renderRunLog();
  locate();
  checkReservation();
})();
