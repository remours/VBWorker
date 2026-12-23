// Aksi DOM Instagram self-contained untuk VBoost Worker (Follow, Like, Like comment).
export async function igPage(op, ...args) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const txt = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const rect = el => el.getBoundingClientRect();
  const isVis = el => { if (!el || !el.isConnected) return false; const r = rect(el); return r.width > 0 && r.height > 0; };
  const norm = s => String(s || '').normalize('NFC').replace(/\uFE0F/g, '').replace(/\s+/g, '').toLowerCase();
  const body = () => document.body?.innerText || '';

  const LIMIT_RX = /try again later|we limit how often|action blocked|coba lagi nanti|tindakan diblokir|kami membatasi/i;
  const GONE_RX = /(sorry,\s*this\s*page\s*isn['\u2019]?t\s*available|the\s*link\s*you\s*followed\s*may\s*be\s*broken|page\s*may\s*have\s*been\s*removed|profile\s*isn['\u2019]?t\s*available|post\s*isn['\u2019]?t\s*available|content\s*isn['\u2019]?t\s*available|restricted\s*profile|age-?restricted|you\s*must\s*be\s*\d+\s*years\s*old|user\s*not\s*found|maaf,?\s*halaman\s*ini\s*tidak\s*tersedia|tautan\s*yang\s*anda\s*ikuti\s*mungkin\s*rusak|halaman\s*mungkin\s*telah\s*dihapus|konten\s*(?:ini\s*)?tidak\s*tersedia|pengguna\s*tidak\s*ditemukan|profil\s*dibatasi)/i;
  const PRIVATE_RX = /this\s*account\s*is\s*private|akun\s*ini\s*bersifat\s*pribadi|sorry,\s*this\s*page\s*isn['\u2019]?t\s*available|post\s*isn['\u2019]?t\s*available/i;
  const ANY_BTN = /^(follow|follow back|following|requested|ikuti|ikuti balik|mengikuti|diminta)$/i;
  const FOLLOW_RX = /^(follow|follow back|ikuti|ikuti balik)$/i;
  const DONE_RX = /^(following|requested|mengikuti|diminta)$/i;
  const LIKE_SEL = 'svg[aria-label="Like" i], svg[aria-label="Suka" i]';
  const UNLIKE_SEL = 'svg[aria-label="Unlike" i], svg[aria-label="Batal Suka" i]';
  const COMMENT_SEL = 'svg[aria-label="Comment" i], svg[aria-label="Komentar" i]';

  const isLimit = () => LIMIT_RX.test(all('[role="dialog"], [role="alertdialog"], [aria-modal="true"]').map(d => (d.innerText || '') + ' ' + (d.textContent || '')).join(' '));
  const outDlg = s => !s.closest('div[role="dialog"]');
  const fireClick = el => {
    if (!el) return;
    const r = rect(el);
    const o = { bubbles: true, cancelable: true, view: window, button: 0, clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
    try { ['pointerover', 'pointerdown', 'pointerup'].forEach(ev => el.dispatchEvent(new PointerEvent(ev, o))); } catch {}
    ['mouseover', 'mousedown', 'mouseup'].forEach(ev => el.dispatchEvent(new MouseEvent(ev, o)));
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new MouseEvent('click', o));
  };
  const findBtn = rx => all('button, [role="button"]', document.querySelector('main') || document.body)
    .filter(b => { const r = rect(b); return rx.test(txt(b)) && r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 750; })
    .sort((a, b) => rect(a).top - rect(b).top)[0] || null;

  const ops = {
    ready() {
      if (isLimit()) return 'limit';
      if (/\/accounts\/login/i.test(location.pathname)) return 'login_required';
      if (findBtn(ANY_BTN) || document.querySelector(`${LIKE_SEL}, ${UNLIKE_SEL}, ${COMMENT_SEL}`)) return 'ready';
      return GONE_RX.test(body()) ? 'invalid' : null;
    },

    async follow() {
      if (isLimit()) return 'rate_limited';
      const btn = findBtn(FOLLOW_RX);
      if (!btn) return findBtn(DONE_RX) ? 'already' : (GONE_RX.test(body()) ? 'invalid_link' : 'button_not_found');
      fireClick(btn);
      let okAt = 0;
      for (let i = 0; i < 35; i++) {
        await sleep(300);
        if (isLimit()) return 'rate_limited';
        if (findBtn(DONE_RX)) {
          if (!okAt) okAt = Date.now();
          else if (Date.now() - okAt >= 1200) return 'followed';
        } else okAt = 0;
      }
      return findBtn(DONE_RX) ? 'followed' : 'follow_unconfirmed';
    },

    async like() {
      if (isLimit()) return 'rate_limited';
      const getRow = () => {
        for (const s of all(COMMENT_SEL).filter(outDlg)) {
          let row = (s.closest('button, [role="button"]') || s.parentElement)?.parentElement;
          for (let i = 0; i < 3 && row; i++, row = row.parentElement) {
            if (row.querySelector(`${LIKE_SEL}, ${UNLIKE_SEL}`)) return row;
          }
        }
        return null;
      };
      const isLiked = () => {
        const row = getRow();
        if (row) return !!row.querySelector(UNLIKE_SEL);
        return all(UNLIKE_SEL).some(s => outDlg(s) && rect(s).width >= 20);
      };
      if (isLiked()) return 'already';

      let target = null;
      for (const end = Date.now() + 8000; !target && Date.now() < end;) {
        if (isLiked()) return 'already';
        const svg = getRow()?.querySelector(LIKE_SEL) || all(LIKE_SEL).find(s => outDlg(s) && rect(s).width >= 20);
        target = svg ? (svg.closest('button, [role="button"]') || svg.parentElement || svg) : null;
        if (!target) await sleep(350);
      }
      if (!target) return PRIVATE_RX.test(body()) ? 'invalid_link' : 'button_not_found';
      try { target.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch {}
      await sleep(300);
      fireClick(target);
      await sleep(1400);
      if (isLimit()) return 'rate_limited';
      return isLiked() ? 'liked' : 'liked_unconfirmed';
    },

    async like_comment(targetUser = '', targetText = '') {
      if (isLimit()) return 'rate_limited';
      const userNorm = norm(String(targetUser || '').replace(/^@/, ''));
      const textNorm = norm(targetText);
      const textKey = textNorm.slice(0, Math.min(textNorm.length, 18));

      const findCommentRow = () => {
        // Kumpulkan semua ikon hati kecil (ukuran <= 18px) di baris komentar
        const hearts = all(`${LIKE_SEL}, ${UNLIKE_SEL}`).filter(s => {
          if (!isVis(s)) return false;
          const r = rect(s);
          return r.width > 0 && r.width <= 18;
        });

        const scored = [];
        for (const svg of hearts) {
          let row = svg.closest('li, div[role="menuitem"]') || svg.parentElement;
          let matchedRow = null;
          for (let i = 0; i < 6 && row && row !== document.body; i++, row = row.parentElement) {
            const rt = norm(txt(row));
            if (rt.length > 900) break;
            // Pastikan baris hanya memuat 1 ikon hati kecil agar tidak salah naik ke container list
            if (row.querySelectorAll(`${LIKE_SEL}, ${UNLIKE_SEL}`).length > 2) break;
            const hasUser = !userNorm || rt.includes(userNorm);
            const hasTxt = !textKey || rt.includes(textKey);
            if (userNorm && rt.includes(userNorm)) {
              matchedRow = { svg, row, score: hasTxt ? 3 : 2, top: rect(svg).top };
              break;
            }
            if (textKey && rt.includes(textKey)) {
              matchedRow = { svg, row, score: 1, top: rect(svg).top };
              break;
            }
            if (!userNorm && !textKey && /reply|balas|\d+\s*like|\d+\s*suka/i.test(txt(row))) {
              matchedRow = { svg, row, score: 0, top: rect(svg).top };
            }
          }
          if (matchedRow) scored.push(matchedRow);
        }

        // Prioritaskan skor tertinggi, lalu komentar paling atas (karena link /c/<id> menampilkan target di paling atas)
        if (scored.length) {
          scored.sort((a, b) => (b.score - a.score) || (a.top - b.top));
          return scored[0];
        }
        // Fallback: jika link langsung /c/<id>, ambil ikon hati komentar paling atas
        if (/\/c\/\d+/i.test(location.pathname) && hearts.length) {
          const topHeart = hearts.sort((a, b) => rect(a).top - rect(b).top)[0];
          return { svg: topHeart, row: topHeart.parentElement, score: 0, top: rect(topHeart).top };
        }
        return null;
      };

      let found = null;
      for (const end = Date.now() + 9000; !found && Date.now() < end;) {
        if (isLimit()) return 'rate_limited';
        found = findCommentRow();
        if (!found) await sleep(350);
      }
      if (!found) return PRIVATE_RX.test(body()) ? 'invalid_link' : 'comment_not_found';

      const { svg, row } = found;
      const isRowLiked = () => {
        const cur = findCommentRow();
        if (cur?.svg) return /^unlike$|^batal\s*suka$/i.test((cur.svg.getAttribute('aria-label') || '').trim());
        return /^unlike$|^batal\s*suka$/i.test((svg.getAttribute('aria-label') || '').trim());
      };
      if (isRowLiked()) return 'already';

      const btn = svg.closest('button, [role="button"]') || svg.parentElement || svg;
      try { (row || btn).scrollIntoView({ behavior: 'instant', block: 'center' }); } catch {}
      await sleep(300);
      fireClick(btn);

      for (let i = 0; i < 14; i++) {
        await sleep(300);
        if (isLimit()) return 'rate_limited';
        if (isRowLiked()) { await sleep(800); return 'liked'; }
      }
      return 'liked_unconfirmed';
    }
  };

  try { return await ops[op](...args); }
  catch (e) { return op === 'ready' ? null : 'error:' + (e?.message || e); }
}

export const PLATFORM_ACTIONS = { ig: igPage };
