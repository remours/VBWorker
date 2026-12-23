const $ = id => document.getElementById(id);

const THEME_KEY = 'vboost_worker_theme';
const THEME_ORDER = ['auto', 'light', 'dark'];
const THEME_META = {
  auto: { label: 'Auto', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg>' },
  light: { label: 'Siang', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>' },
  dark: { label: 'Malam', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>' }
};
const mql = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(mode) {
  const safe = THEME_ORDER.includes(mode) ? mode : 'auto';
  const resolved = safe === 'auto' ? (mql.matches ? 'dark' : 'light') : safe;
  document.documentElement.dataset.theme = resolved;
  const meta = THEME_META[safe];
  $('themeIco').innerHTML = meta.svg;
  $('themeBtn').title = `Tema: ${meta.label} (klik untuk ganti)`;
  $('dotAuto').classList.toggle('on', safe === 'auto');
  $('dotLight').classList.toggle('on', safe === 'light');
  $('dotDark').classList.toggle('on', safe === 'dark');
  $('brandLogo').src = resolved === 'dark' ? 'icons/logo-dark.svg' : 'icons/logo-light.svg';
}

let themeMode = 'auto';
chrome.storage.local.get(THEME_KEY).then(res => {
  themeMode = THEME_ORDER.includes(res[THEME_KEY]) ? res[THEME_KEY] : 'auto';
  applyTheme(themeMode);
});
mql.addEventListener('change', () => { if (themeMode === 'auto') applyTheme('auto'); });
$('themeBtn').addEventListener('click', () => {
  themeMode = THEME_ORDER[(THEME_ORDER.indexOf(themeMode) + 1) % THEME_ORDER.length];
  chrome.storage.local.set({ [THEME_KEY]: themeMode });
  applyTheme(themeMode);
});

function render(st) {
  if (!st) return;
  const resting = st.running && Number(st.restUntil || 0) > Date.now();
  const badge = $('stateBadge');
  badge.classList.toggle('is-run', !!st.running && !resting);
  badge.classList.toggle('is-rest', resting);
  if (resting) {
    $('stateText').textContent = `Istirahat (${Math.max(1, Math.ceil((st.restUntil - Date.now()) / 60000))}m)`;
  } else {
    $('stateText').textContent = st.running ? 'Jalan (IG)' : 'Siap';
  }
  $('startBtn').classList.toggle('hidden', !!st.running);
  $('stopBtn').classList.toggle('hidden', !st.running);

  $('maxIg').value = st.prefs.followHourlyMax;
  $('chkFollow').checked = !!st.prefs.types.follow;
  $('chkLike').checked = !!st.prefs.types.like;
  $('chkLikeComment').checked = !!st.prefs.types.like_comment;
  $('chkRest').checked = st.prefs.smartRest !== false;
  $('chkMin').checked = !!st.prefs.minEnabled;
  $('minVal').value = st.prefs.minValue;
  $('minVal').classList.toggle('is-dim', !st.prefs.minEnabled);
  $('delayMin').value = st.prefs.delayMinSec;
  $('delayMax').value = st.prefs.delayMaxSec;

  const c = st.stats.counts || {};
  const usedF = Number(st.hourlyFollowUsed || 0);
  const limit = Math.max(0, Number(st.prefs.followHourlyMax || 0));
  $('usedIg').textContent = String(usedF);
  $('usedIg').title = limit > 0 ? `Follow jam ini: ${usedF}/${limit}` : 'Follow nonaktif (0)';
  $('subIg').textContent = `F:${c.follow || 0} · L:${c.like || 0} · LC:${c.like_comment || 0}`;
  const pct = limit > 0 ? Math.min(100, Math.round((usedF / limit) * 100)) : 0;
  const bar = $('barIg');
  bar.style.width = `${pct}%`;
  bar.classList.toggle('warn', limit > 0 && pct >= 80);

  $('earnLine').textContent = `Tercatat hari ini: $${((st.stats.earnedMicro || 0) / 10000).toFixed(4)}`;
  $('statusLine').textContent = st.statusText || '';

  const ul = $('logList');
  const stickBottom = !ul.dataset.ready || (ul.scrollHeight - ul.scrollTop - ul.clientHeight < 28);
  ul.innerHTML = '';
  for (const l of [...(st.logs || [])].reverse()) {
    const li = document.createElement('li');
    if (l.level === 'warn') li.className = 'warn';
    li.textContent = `[${l.ts}] [${l.tag}] ${l.msg}`;
    ul.appendChild(li);
  }
  ul.dataset.ready = '1';
  if (stickBottom) ul.scrollTop = ul.scrollHeight;
}

async function refresh() {
  const st = await chrome.runtime.sendMessage({ type: 'vb_get_state' }).catch(() => null);
  render(st);
}

async function savePrefs() {
  const delayMinSec = Math.max(3, parseInt($('delayMin').value || '5', 10));
  const delayMaxSec = Math.max(delayMinSec, Math.max(4, parseInt($('delayMax').value || '10', 10)));
  $('delayMin').value = delayMinSec;
  $('delayMax').value = delayMaxSec;
  const prefs = {
    types: {
      follow: $('chkFollow').checked,
      like: $('chkLike').checked,
      like_comment: $('chkLikeComment').checked
    },
    followHourlyMax: Math.max(0, parseInt($('maxIg').value || '10', 10)),
    minEnabled: $('chkMin').checked,
    smartRest: $('chkRest').checked,
    minValue: Math.max(0, parseFloat($('minVal').value || '0')),
    delayMinSec,
    delayMaxSec
  };
  await chrome.runtime.sendMessage({ type: 'vb_save_prefs', prefs });
  refresh();
}

['maxIg', 'chkFollow', 'chkLike', 'chkLikeComment', 'chkRest', 'chkMin', 'minVal', 'delayMin', 'delayMax']
  .forEach(id => $(id).addEventListener('change', savePrefs));

$('startBtn').addEventListener('click', async () => {
  await savePrefs();
  await chrome.runtime.sendMessage({ type: 'vb_start' });
  refresh();
});
$('stopBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'vb_stop' });
  refresh();
});
$('clearLogs').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'vb_clear_logs' });
  refresh();
});

chrome.runtime.onMessage.addListener(msg => { if (msg?.type === 'vb_state_updated') refresh(); });
refresh();
setInterval(refresh, 2000);
