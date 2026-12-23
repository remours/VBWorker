import { vboostPage } from './vboost.js';
import { PLATFORM_ACTIONS } from './platforms.js';

const VBOOST_IG_URL = 'https://vboost.io/cabinet/social/ig';
const STORAGE_KEY = 'vboost_worker_state_v1';
const HOUR_MS = 3600000;
const REST_CFG = { streakRange: [3, 5], shortRestSec: [60, 150], longActiveMin: [22, 35], longRestSec: [180, 360] };

const DEFAULT_PREFS = {
  types: { follow: true, like: true, like_comment: true },
  followHourlyMax: 10,
  smartRest: true,
  minEnabled: false,
  minValue: 0.001,
  delayMinSec: 5,
  delayMaxSec: 10
};

let loopActive = false;
let runId = 0;
let workerTabId = null;
let statusText = 'Siap dijalankan.';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const randDelay = (min, max) => Math.floor(Math.random() * (Math.max(min, max) - min + 1)) + min;
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const freshStats = () => ({ dateKey: todayKey(), counts: { follow: 0, like: 0, like_comment: 0 }, earnedMicro: 0 });
const pruneTs = raw => {
  const cutoff = Date.now() - HOUR_MS;
  return (Array.isArray(raw) ? raw : []).filter(t => typeof t === 'number' && t > cutoff);
};

async function getStore() {
  const raw = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
  const p = raw.prefs || {};
  const prefs = { ...DEFAULT_PREFS, ...p, types: { ...DEFAULT_PREFS.types, ...p.types } };
  const followTs = pruneTs(raw.followTs);
  const stats = raw.stats?.dateKey === todayKey()
    ? { ...freshStats(), ...raw.stats, counts: { ...freshStats().counts, ...raw.stats.counts } }
    : freshStats();
  return {
    prefs,
    stats,
    followTs,
    hourlyFollowUsed: followTs.length,
    cooldownUntil: Number(raw.cooldownUntil || 0),
    running: !!raw.running,
    restUntil: Number(raw.restUntil || 0),
    logs: Array.isArray(raw.logs) ? raw.logs.slice(0, 80) : []
  };
}

let storeQueue = Promise.resolve();
function saveStore(patch) {
  const job = storeQueue.then(async () => {
    const { hourlyFollowUsed, ...cur } = await getStore();
    const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    chrome.runtime.sendMessage({ type: 'vb_state_updated' }).catch(() => {});
    return next;
  });
  storeQueue = job.catch(() => {});
  return job;
}

function addLog(tag, msg, level = 'info') {
  statusText = msg;
  const d = new Date();
  const ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  return saveStore(cur => ({ logs: [{ ts, tag, msg, level }, ...cur.logs].slice(0, 80) }));
}

const setBadge = (text, color) => Promise.all([
  chrome.action.setBadgeText({ text }).catch(() => {}),
  chrome.action.setBadgeBackgroundColor({ color }).catch(() => {})
]);
const clearBadge = () => chrome.action.setBadgeText({ text: '' }).catch(() => {});

async function exec(tabId, func, args = []) {
  try {
    const res = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return res?.[0]?.result ?? null;
  } catch (e) {
    return `exec_err:${e?.message || e}`;
  }
}
const runVb = (tabId, op, args = []) => exec(tabId, vboostPage, [op, ...args]);
const runIg = (tabId, op, args = []) => exec(tabId, PLATFORM_ACTIONS.ig, [op, ...args]);

async function waitNavigated(tabId, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'complete') return;
    await sleep(300);
  }
}

async function ensureVbTab() {
  const tabs = await chrome.tabs.query({ url: 'https://vboost.io/*' });
  let tab = tabs.find(t => /\/cabinet\/social\/ig\b/i.test(t.url || '')) || tabs[0];
  if (!tab) {
    tab = await chrome.tabs.create({ url: VBOOST_IG_URL, active: true });
    await waitNavigated(tab.id);
    await sleep(1500);
  } else if (!/\/cabinet\/social\/ig\b/i.test(tab.url || '')) {
    await chrome.tabs.update(tab.id, { url: VBOOST_IG_URL, active: true });
    await waitNavigated(tab.id);
    await sleep(1500);
  }
  return tab.id;
}

async function backToVb(tabId) {
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !/\/cabinet\/social\/ig\b/i.test(tab.url || '')) {
    await chrome.tabs.update(tabId, { url: VBOOST_IG_URL }).catch(() => {});
    await waitNavigated(tabId);
    await sleep(1200);
  }
}

async function openWorkerTab(url, vbTabId) {
  const before = new Set((await chrome.tabs.query({})).map(t => t.id));
  if (url) {
    if (workerTabId) {
      const exists = await chrome.tabs.get(workerTabId).catch(() => null);
      if (exists) {
        await chrome.tabs.update(workerTabId, { url, active: true });
        await waitNavigated(workerTabId);
        return workerTabId;
      }
      workerTabId = null;
    }
    const created = await chrome.tabs.create({ url, active: true });
    workerTabId = created.id;
    await waitNavigated(workerTabId);
    return workerTabId;
  }

  // Fallback jika Open target berupa <button> JS
  const res = await runVb(vbTabId, 'clickOpenTarget');
  if (res?.href) return openWorkerTab(res.href, vbTabId);
  for (let i = 0; i < 12; i++) {
    await sleep(300);
    const tabs = await chrome.tabs.query({});
    const newest = tabs.find(t => !before.has(t.id));
    if (newest) {
      if (workerTabId && workerTabId !== newest.id) chrome.tabs.remove(workerTabId).catch(() => {});
      workerTabId = newest.id;
      await chrome.tabs.update(workerTabId, { active: true }).catch(() => {});
      await waitNavigated(workerTabId);
      return workerTabId;
    }
  }
  return null;
}

async function mainLoop(myRunId) {
  loopActive = true;
  const alive = () => runId === myRunId;
  const skipMap = {};
  const badUrls = new Set();
  let emptyCount = 0;
  let nonFollowStreak = 0;
  let streakTarget = randDelay(...REST_CFG.streakRange);
  let longBreakAt = Date.now() + randDelay(...REST_CFG.longActiveMin) * 60000;

  const restFor = async (ms, reason) => {
    const mins = Math.max(1, Math.round(ms / 60000));
    await saveStore({ restUntil: Date.now() + ms });
    await setBadge('ZZ', '#e8a317');
    await addLog('SYS', `Istirahat ~${mins} menit (${reason})...`);
    for (const end = Date.now() + ms; Date.now() < end && alive();) {
      await sleep(Math.min(2000, end - Date.now()));
    }
    await saveStore({ restUntil: 0 });
  };

  try {
    await addLog('SYS', 'VBoost Worker dimulai (IG: Follow / Like / Like komen).');
    while (alive()) {
      const st = await getStore();
      if (!st.running) break;

      const { prefs, hourlyFollowUsed, cooldownUntil } = st;
      if (Date.now() < cooldownUntil) {
        const waitMin = Math.ceil((cooldownUntil - Date.now()) / 60000);
        await addLog('IG', `Instagram sedang dijeda limit (~${waitMin} menit lagi)...`, 'warn');
        await setBadge('LIM', '#c0392b');
        for (let i = 0; i < 30 && alive(); i++) await sleep(2000);
        continue;
      }

      const maxF = Math.max(0, Number(prefs.followHourlyMax ?? 10));
      const allowed = {
        follow: !!prefs.types.follow && maxF > 0 && hourlyFollowUsed < maxF,
        like: !!prefs.types.like,
        like_comment: !!prefs.types.like_comment
      };
      if (!allowed.follow && !allowed.like && !allowed.like_comment) {
        await addLog('IG', maxF === 0 ? 'Follow nonaktif (0) dan Like/Like komen tidak dicentang.' : `Kuota follow jam ini penuh (${hourlyFollowUsed}/${maxF}). Menunggu slot kosong...`);
        await setBadge('WAIT', '#687586');
        for (let i = 0; i < 15 && alive(); i++) await sleep(2000);
        continue;
      }

      await setBadge('IG', '#2563eb');
      const vbTab = await ensureVbTab();
      if (!alive()) break;

      let info = await runVb(vbTab, 'inspect');
      if (typeof info === 'string' && info.startsWith('exec_err:')) {
        await addLog('SYS', `Gagal akses tab VBoost (${info})`, 'warn');
        await sleep(3000);
        continue;
      }
      if (info?.hasLoginWall) {
        await addLog('SYS', 'Silakan login ke vboost.io terlebih dahulu.', 'warn');
        await sleep(5000);
        continue;
      }

      let currentSig = null;
      if (info?.hasActive) {
        if (info.taskType === 'report' || info.taskType === 'view') {
          await addLog('IG', `Task aktif bertipe ${info.taskType.toUpperCase()} dilewati (tidak didukung bot).`, 'warn');
          await sleep(5000);
          continue;
        }
        await addLog('IG', `Melanjutkan task ${info.taskType.toUpperCase()} yang sedang aktif...`);
      } else {
        // Pastikan filter di All agar bisa memilih reward tertinggi dari tipe yang aktif
        await runVb(vbTab, 'clickFilter', ['all']);
        await sleep(500);
        const pick = await runVb(vbTab, 'pickAndStart', [allowed, prefs.minEnabled, prefs.minValue, skipMap]);
        if (!alive()) break;
        if (pick?.status === 'has_active') {
          info = pick;
        } else if (pick?.status === 'started') {
          currentSig = pick.sig;
          info = pick;
          emptyCount = 0;
        } else {
          emptyCount++;
          const waitSec = randDelay(15, 22);
          const why = pick?.status === 'below_min'
            ? `Task tertinggi $${Number(pick.highest || 0).toFixed(4)} di bawah Min ($${prefs.minValue})`
            : pick?.status === 'skipped_all'
              ? 'Task tersisa sudah di-skip'
              : 'Belum ada task cocok';
          await addLog('IG', `${why} -> tunggu ${waitSec} dtk lalu Refresh...`);
          for (let i = 0; i < waitSec && alive(); i++) await sleep(1000);
          if (emptyCount >= 2) { await runVb(vbTab, 'clickRefresh'); emptyCount = 0; }
          continue;
        }
      }

      const taskType = info.taskType || 'follow';
      const rewardUsd = Number(info.rewardUsd || 0);
      const targetUrl = info.targetHref || null;
      if (targetUrl && badUrls.has(targetUrl)) {
        await runVb(vbTab, 'cancelActive');
        if (currentSig) skipMap[currentSig] = (skipMap[currentSig] || 0) + 2;
        await addLog('IG', 'Link sebelumnya tidak valid -> Cancel task.', 'warn');
        continue;
      }

      await sleep(randDelay(1000, 1800));
      if (!alive()) break;

      await addLog('IG', `Membuka ${taskType.toUpperCase()} + SS${targetUrl ? `: ${targetUrl}` : '...'}`);
      const wTab = await openWorkerTab(targetUrl, vbTab);
      if (!wTab) {
        if (currentSig) skipMap[currentSig] = (skipMap[currentSig] || 0) + 1;
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', 'Gagal membuka link target -> Cancel task.', 'warn');
        continue;
      }

      await sleep(randDelay(2200, 3500));
      if (!alive()) break;

      let ready = null;
      for (const end = Date.now() + 10000; Date.now() < end && alive();) {
        ready = await runIg(wTab, 'ready');
        if (ready && !(typeof ready === 'string' && ready.startsWith('exec_err:'))) break;
        await sleep(450);
      }
      if (ready === 'login_required') {
        await addLog('IG', 'Instagram belum login di browser ini! Bot dijeda.', 'warn');
        await saveStore({ running: false });
        break;
      }
      if (ready === 'limit') {
        await saveStore({ cooldownUntil: Date.now() + 2 * HOUR_MS });
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', 'Limit/blokir terdeteksi di Instagram! Dijeda 2 jam.', 'warn');
        continue;
      }
      if (!ready || ready === 'invalid') {
        if (targetUrl) badUrls.add(targetUrl);
        if (currentSig) skipMap[currentSig] = (skipMap[currentSig] || 0) + 2;
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', 'Halaman target tidak tersedia / privat -> Cancel task.', 'warn');
        continue;
      }

      const args = taskType === 'like_comment' ? [info.targetUser || '', info.targetText || ''] : [];
      if (taskType === 'like_comment') {
        await addLog('IG', `Mencari komentar: ${info.targetUser || '(paling atas)'}`);
      }
      const actionRes = await runIg(wTab, taskType, args);
      if (actionRes === 'rate_limited') {
        await saveStore({ cooldownUntil: Date.now() + 2 * HOUR_MS });
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', 'Instagram membatasi aksi! Dijeda 2 jam.', 'warn');
        continue;
      }
      const ok = ['followed', 'liked'].includes(actionRes);
      if (!ok) {
        if (actionRes === 'invalid_link' && targetUrl) badUrls.add(targetUrl);
        if (currentSig) skipMap[currentSig] = (skipMap[currentSig] || 0) + (actionRes === 'already' ? 2 : 1);
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', actionRes === 'already' ? 'Sudah diikuti/di-like sebelumnya -> Cancel task.' : `Aksi gagal (${actionRes || 'timeout'}) -> Cancel task.`, 'warn');
        await sleep(1200);
        continue;
      }

      // Ambil screenshot full-tab yang menampilkan bukti aksi
      await chrome.tabs.update(wTab, { active: true }).catch(() => {});
      await sleep(900);
      let ssDataUrl = null;
      try {
        const ti = await chrome.tabs.get(wTab);
        ssDataUrl = await chrome.tabs.captureVisibleTab(ti.windowId, { format: 'jpeg', quality: 82 });
      } catch {}
      if (!ssDataUrl) {
        await backToVb(vbTab);
        await runVb(vbTab, 'cancelActive');
        await addLog('IG', 'Gagal menangkap screenshot bukti -> Cancel task.', 'warn');
        continue;
      }

      await backToVb(vbTab);
      await sleep(700);
      if (!alive()) break;

      const upRes = await runVb(vbTab, 'uploadProof', [ssDataUrl]);
      if (upRes !== 'submitted') {
        if (currentSig) skipMap[currentSig] = (skipMap[currentSig] || 0) + 1;
        await addLog('IG', `Gagal upload/submit SS (${upRes}) -> cek tab VBoost.`, 'warn');
        await sleep(2000);
        continue;
      }

      const latest = await saveStore(cur => {
        cur.stats.counts[taskType] = (cur.stats.counts[taskType] || 0) + 1;
        cur.stats.earnedMicro += Math.round(rewardUsd * 10000);
        const followTs = taskType === 'follow' ? pruneTs([...cur.followTs, Date.now()]) : cur.followTs;
        return { stats: cur.stats, followTs };
      });
      const usedF = latest.followTs.length;
      await addLog('IG', `Sukses ${taskType.toUpperCase()} (+$${rewardUsd.toFixed(4)}) | Follow jam ini: ${maxF > 0 ? `${usedF}/${maxF}` : 'OFF'}`);

      if (latest.prefs.smartRest !== false) {
        const followFull = latest.prefs.types.follow && maxF > 0 && usedF >= maxF;
        if (taskType === 'follow') nonFollowStreak = 0;
        else if (followFull) nonFollowStreak++;

        if (Date.now() >= longBreakAt) {
          await restFor(randDelay(...REST_CFG.longRestSec) * 1000, 'Sudah aktif cukup lama');
          longBreakAt = Date.now() + randDelay(...REST_CFG.longActiveMin) * 60000;
          nonFollowStreak = 0;
          continue;
        }
        if (nonFollowStreak >= streakTarget) {
          await restFor(randDelay(...REST_CFG.shortRestSec) * 1000, `Kuota follow penuh & ${nonFollowStreak} aksi Like`);
          nonFollowStreak = 0;
          streakTarget = randDelay(...REST_CFG.streakRange);
          continue;
        }
      }

      await sleep(randDelay(prefs.delayMinSec, prefs.delayMaxSec) * 1000);
    }
  } finally {
    loopActive = false;
    await clearBadge();
    chrome.runtime.sendMessage({ type: 'vb_state_updated' }).catch(() => {});
  }
}

async function startBot() {
  if (loopActive) return;
  await saveStore({ running: true, restUntil: 0 });
  runId++;
  mainLoop(runId);
}

async function stopBot(reason = 'Bot dihentikan manual.') {
  runId++;
  await saveStore({ running: false, restUntil: 0 });
  await addLog('SYS', reason);
  await clearBadge();
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === 'vb_get_state') {
      const st = await getStore();
      sendResponse({ ...st, loopActive, statusText });
    } else if (msg?.type === 'vb_save_prefs') {
      await saveStore(cur => ({ prefs: { ...cur.prefs, ...msg.prefs, types: { ...cur.prefs.types, ...msg.prefs?.types } } }));
      sendResponse({ ok: true });
    } else if (msg?.type === 'vb_start') {
      await startBot();
      sendResponse({ ok: true });
    } else if (msg?.type === 'vb_stop') {
      await stopBot();
      sendResponse({ ok: true });
    } else if (msg?.type === 'vb_clear_logs') {
      await saveStore({ logs: [] });
      sendResponse({ ok: true });
    }
  })();
  return true;
});
