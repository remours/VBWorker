// Semua aksi DOM di halaman VBoost.io digabung dalam satu fungsi self-contained
// agar chrome.scripting.executeScript({ func: vboostPage, args: [op, ...args] }) tetap stateless.
export async function vboostPage(op, ...args) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const txt = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const rect = el => el.getBoundingClientRect();
  const isVis = el => { if (!el || !el.isConnected) return false; const r = rect(el); return r.width > 0 && r.height > 0; };
  const enabled = el => !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const parseUsd = s => { const m = String(s || '').match(/\$\s*([0-9]+(?:\.[0-9]+)?)/); return m ? parseFloat(m[1]) : 0; };

  const click = el => {
    if (!el) return;
    try { el.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch {}
    const r = rect(el);
    const o = {
      bubbles: true, cancelable: true, view: window, button: 0, pointerType: 'mouse',
      clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2)
    };
    try { ['pointerover', 'pointerdown', 'pointerup'].forEach(ev => el.dispatchEvent(new PointerEvent(ev, o))); } catch {}
    ['mouseover', 'mousedown', 'mouseup'].forEach(ev => el.dispatchEvent(new MouseEvent(ev, o)));
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new MouseEvent('click', o));
  };

  const txtNoBtns = el => {
    if (!el) return '';
    const c = el.cloneNode(true);
    all('button, [role="button"], a', c).forEach(n => n.remove());
    return (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim();
  };

  const typeFromText = s => {
    const low = String(s || '').toLowerCase();
    if (/\blike\s+comment\b/.test(low)) return 'like_comment';
    if (/\bfollow\b/.test(low)) return 'follow';
    if (/\blike\b/.test(low)) return 'like';
    if (/\breport\b/.test(low)) return 'report';
    if (/\bview\b/.test(low)) return 'view';
    return null;
  };

  const findInProgressCard = () => {
    const heading = all('h1, h2, h3, h4, div, span, p').find(el => {
      if (!isVis(el)) return false;
      const t = txt(el);
      return /^in\s+progress\s*\(\s*\d+\s*\)$/i.test(t) || /^in\s+progress$/i.test(t);
    });
    if (!heading) return null;
    for (let box = heading.parentElement, i = 0; box && box !== document.body && i < 5; box = box.parentElement, i++) {
      const t = txt(box);
      if (/open\s+target|submit\s+screenshot|complete\s+the\s+action/i.test(t) && /cancel/i.test(t)) {
        return box;
      }
    }
    return null;
  };

  const parseCommentTarget = card => {
    if (!card) return { targetUser: '', targetText: '' };
    const full = card.innerText || '';
    const m = full.match(/target\s+comment\s*:\s*([^\s«"'\n]+)\s*[«"“]?([^»"”\n]*)[»"”]?/i);
    if (m) {
      return {
        targetUser: (m[1] || '').replace(/^@/, '').trim(),
        targetText: (m[2] || '').trim()
      };
    }
    const line = full.split('\n').map(s => s.trim()).find(s => /target\s+comment/i.test(s)) || '';
    if (line) {
      const cleaned = line.replace(/^.*target\s+comment\s*:\s*/i, '').trim();
      const firstSpace = cleaned.search(/\s/);
      if (firstSpace > 0) {
        return {
          targetUser: cleaned.slice(0, firstSpace).replace(/^@/, '').trim(),
          targetText: cleaned.slice(firstSpace + 1).replace(/^[«"“]+|[»"”]+$/g, '').trim()
        };
      }
      return { targetUser: cleaned.replace(/^@/, ''), targetText: '' };
    }
    return { targetUser: '', targetText: '' };
  };

  const parseActive = card => {
    if (!card) return { hasActive: false };
    const lines = (card.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    const metaLine = lines.find(l => /(?:like\s+comment|follow|like|report|view).*\$/i.test(l)) || card.innerText || '';
    const taskType = typeFromText(metaLine) || typeFromText(card.innerText || '') || 'follow';
    const rewardUsd = parseUsd(metaLine) || parseUsd(card.innerText || '');
    const openEl = all('a, button, [role="button"]', card).find(el => isVis(el) && /open\s+target/i.test(txt(el)));
    const href = openEl?.tagName === 'A' ? (openEl.href || null) : null;
    const { targetUser, targetText } = parseCommentTarget(card);
    const titleIdx = lines.findIndex(l => /in\s+progress/i.test(l));
    const titleLine = titleIdx >= 0 ? (lines[titleIdx + 1] || '') : (lines[0] || '');
    return {
      hasActive: true,
      taskType,
      rewardUsd,
      targetHref: href,
      title: titleLine.slice(0, 80),
      targetUser,
      targetText
    };
  };

  const ops = {
    inspect() {
      const isIgPage = /\/cabinet\/social\/ig\b/i.test(location.pathname);
      const card = findInProgressCard();
      const bodyLow = (document.body?.innerText || '').toLowerCase();
      const hasLoginWall = /log\s*in|sign\s*in/i.test(document.title) && !isIgPage;
      if (card) return { isIgPage, hasLoginWall, ...parseActive(card) };
      return { isIgPage, hasLoginWall, hasActive: false };
    },

    clickFilter(filterKey) {
      const LABEL = {
        all: /^all(?:\s*\(\d+\))?$/i,
        follow: /^follow(?:\s*\(\d+\))?$/i,
        like: /^like(?:\s*\(\d+\))?$/i,
        like_comment: /^like\s+comment(?:\s*\(\d+\))?$/i
      };
      const rx = LABEL[filterKey];
      if (!rx) return 'unknown_filter';
      const btn = all('button, a, [role="tab"], [role="button"]').find(el => isVis(el) && rx.test(txt(el)));
      if (!btn) return 'not_found';
      click(btn);
      return 'clicked';
    },

    async clickRefresh() {
      const btn = all('button, [role="button"]').find(el => isVis(el) && /^refresh$/i.test(txt(el)));
      if (!btn) return 'not_found';
      click(btn);
      await sleep(700);
      return 'clicked';
    },

    async pickAndStart(allowed, minEnabled, minValue, skipMap = {}) {
      const activeCard = findInProgressCard();
      if (activeCard) return { status: 'has_active', ...parseActive(activeCard) };

      const startBtns = all('button, [role="button"]').filter(el => {
        if (!isVis(el) || !enabled(el)) return false;
        if (!/^start$/i.test(txt(el))) return false;
        const r = rect(el);
        return r.left > innerWidth * 0.45 && r.width >= 40 && r.height >= 24;
      });

      let skipped = 0;
      const cards = [];
      for (const btn of startBtns) {
        let row = btn.parentElement;
        for (let i = 0; i < 4 && row && row !== document.body; i++, row = row.parentElement) {
          const t = txt(row);
          if (/\$\s*[0-9]+(?:\.[0-9]+)?/.test(t) && /left\s+\d+|follow|like|report|view/i.test(t) && (row.innerText || '').length < 320) {
            break;
          }
        }
        if (!row || row === document.body) continue;
        const t = txt(row);
        const type = typeFromText(t);
        // Jangan pernah ambil task Report (atau View belum didukung)
        if (!type || type === 'report' || type === 'view' || !allowed?.[type]) continue;
        const reward = parseUsd(t);
        if (!(reward > 0)) continue;
        const leftM = t.match(/\bleft\s+(\d[\d,.]*)/i);
        const left = leftM ? (parseInt(leftM[1].replace(/[,.]/g, ''), 10) || 0) : 0;
        const firstLine = (row.innerText || '').split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
        const sig = `ig:${type}:${reward.toFixed(4)}:${firstLine.slice(0, 60)}`;
        if ((skipMap[sig] || 0) >= 2) { skipped++; continue; }
        cards.push({ btn, type, reward, left, sig, title: firstLine.slice(0, 60) });
      }

      if (!cards.length) return { status: skipped ? 'skipped_all' : 'empty' };
      const best = cards.sort((a, b) => (b.reward - a.reward) || (b.left - a.left))[0];
      if (minEnabled && best.reward < minValue) return { status: 'below_min', highest: best.reward };

      click(best.btn);
      for (const end = Date.now() + 5000; Date.now() < end;) {
        await sleep(250);
        const c = findInProgressCard();
        if (c) return { status: 'started', sig: best.sig, ...parseActive(c) };
      }
      return { status: 'start_unconfirmed', sig: best.sig };
    },

    clickOpenTarget() {
      const card = findInProgressCard();
      if (!card) return { ok: false, reason: 'no_active_card' };
      const openEl = all('a, button, [role="button"]', card).find(el => isVis(el) && /open\s+target/i.test(txt(el)));
      if (!openEl) return { ok: false, reason: 'no_open_btn' };
      const href = openEl.tagName === 'A' ? (openEl.href || null) : null;
      if (href) return { ok: true, href };
      click(openEl);
      return { ok: true, clicked: true };
    },

    async uploadProof(dataUrl) {
      const card = findInProgressCard();
      if (!card) return 'no_active_card';
      const input = card.querySelector('input[type="file"]') || document.querySelector('input[type="file"]');
      if (!input) return 'no_file_input';

      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], `proof_${Date.now()}.jpg`, { type: 'image/jpeg' });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));

      await sleep(700);

      let submitBtn = null;
      for (const end = Date.now() + 4000; !submitBtn && Date.now() < end;) {
        const curCard = findInProgressCard() || card;
        submitBtn = all('button, [role="button"]', curCard).find(el => isVis(el) && enabled(el) && /^submit\s+screenshot$/i.test(txt(el)));
        if (!submitBtn) await sleep(250);
      }
      if (!submitBtn) return 'no_submit_btn';

      click(submitBtn);
      for (const end = Date.now() + 9000; Date.now() < end;) {
        await sleep(350);
        if (!findInProgressCard()) return 'submitted';
        const bodyTxt = document.body?.innerText || '';
        if (/screenshot\s+submitted|sent\s+for\s+review|moderation|under\s+review|awaiting\s+check/i.test(bodyTxt)) {
          return 'submitted';
        }
      }
      return 'submit_unconfirmed';
    },

    async cancelActive() {
      const card = findInProgressCard();
      if (!card) return 'no_active';
      const btn = all('button, [role="button"]', card).find(el => isVis(el) && /^cancel$/i.test(txt(el)));
      if (!btn) return 'no_cancel_btn';
      click(btn);
      await sleep(400);
      const confirm = all('[role="dialog"] button, [aria-modal="true"] button').find(el => isVis(el) && /^(?:confirm|yes|cancel\s+task|ok)$/i.test(txt(el)));
      if (confirm) click(confirm);
      for (const end = Date.now() + 4000; Date.now() < end;) {
        await sleep(250);
        if (!findInProgressCard()) return 'cancelled';
      }
      return 'cancel_unconfirmed';
    }
  };

  try { return await ops[op](...args); }
  catch (e) { return 'error:' + (e?.message || e); }
}
