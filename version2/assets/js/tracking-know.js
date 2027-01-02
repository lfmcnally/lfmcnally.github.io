// Classicalia: shared by the class page (tracking/teacher.html) and the
// student's progress page (tracking/dashboard.html).
//
// ClassicaliaKnow.level(rec) is the one rule for what a pupil "knows", for
// vocabulary words and Class Civ questions alike:
//   0 Not tried yet            no record, or no attempts
//   1 Mostly gets it wrong     below 0.95, right less than half the time
//   2 Still learning           below 0.95, right at least half the time
//   3 Knows it                 p_know of 0.95 or more
// A known item that hasn't yet been right on three different days
// (distinct_correct_days) is "building". It still counts as known in every
// total, but shade() gives it its own number, 4, so its square is pale green
// and pupils can see what to go over again.
//
// The rest is what the two pages share on screen: the pop-up box (sheet), the
// full-screen views (screen, and board for the Do Now), word lists and the message at the bottom.
(function () {
  'use strict';
  const KNOWS = 0.95, DAYS = 3;   // DAYS mirrors MASTERY.daysRequired in the testers
  const LEVELS = ['Not tried yet', 'Mostly gets it wrong', 'Still learning', 'Knows it', 'Building: practise on another day'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  // A record as either page holds it: the database's names, or the class
  // page's shorter ones (p, t, next_review_at).
  function read(r) {
    if (!r) return { p: 0, trials: 0, correct: 0, review: null, days: 0 };
    return {
      p: Number(r.p_know != null ? r.p_know : r.p) || 0,
      trials: (r.trials != null ? r.trials : r.t) | 0,
      correct: r.correct | 0,
      review: r.next_review_at || null,
      days: r.distinct_correct_days | 0
    };
  }
  function level(rec) {
    const r = read(rec);
    if (!r.trials) return 0;
    if (r.p >= KNOWS) return 3;
    return r.correct * 2 >= r.trials ? 2 : 1;
  }
  const knows = rec => level(rec) === 3;
  const daysLeft = rec => knows(rec) ? Math.max(0, DAYS - read(rec).days) : 0;
  const building = rec => daysLeft(rec) > 0;
  // The colour of a square: the level, or 4 for building. inOrder sorts what
  // isn't known first, then building, then known, then not tried.
  const shade = rec => building(rec) ? 4 : level(rec);
  const inOrder = (a, b) => [9, 1, 2, 4, 3][a] - [9, 1, 2, 4, 3][b];
  // Known, but its review date has passed.
  function faded(rec) {
    const r = read(rec);
    return knows(rec) && !!r.review && Date.parse(r.review) <= Date.now();
  }
  function describe(rec, names) {
    const r = read(rec), n = daysLeft(rec), score = r.trials ? `: right ${r.correct} out of ${r.trials}` : '';
    if (n) return `Building${score}, needs to be right on ${n} more day${n === 1 ? '' : 's'}`;
    return (names || LEVELS)[level(rec)] + score + (faded(rec) ? ', but not practised for a while' : '');
  }

  // ── words on the page ──
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const niceDay = d => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const isoDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const daysFromNow = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  // items: [{ a: word or question, b: meaning or answer, n: optional count }]
  function wordList(items, civ) {
    const n = it => it.n == null ? '' : ` <i>(${it.n})</i>`;
    return `<ul class="words${civ ? ' q' : ''}">${items.map(it =>
      `<li><b>${esc(it.a)}${civ ? n(it) : ''}</b><span>${esc(it.b)}${civ ? '' : n(it)}</span></li>`).join('')}</ul>`;
  }

  // ── a square for every word ──
  // Left and right go through the squares in order; up and down go to the
  // nearest square in the row above or below.
  function nextSquare(b, key) {
    const all = Array.from((b.closest('[role=dialog]') || document).querySelectorAll('[data-sq]')), i = all.indexOf(b);
    if (key === 'ArrowRight') return all[i + 1];
    if (key === 'ArrowLeft') return all[i - 1];
    const dir = key === 'ArrowDown' ? 1 : -1, r = b.getBoundingClientRect();
    let next = null, row = null, best = Infinity;
    for (let j = i + dir; j >= 0 && j < all.length; j += dir) {
      const q = all[j].getBoundingClientRect();
      if (Math.abs(q.top - r.top) < 4) continue;
      if (row === null) row = q.top;
      if (Math.abs(q.top - row) > 4) break;
      if (Math.abs(q.left - r.left) < best) { best = Math.abs(q.left - r.left); next = all[j]; }
    }
    return next;
  }

  // ── layers over the page ──
  let layers = null;
  function build() {
    if (layers) return layers;
    const box = document.createElement('div');
    box.className = 'tp tp-layers';
    box.innerHTML = '<div class="over" hidden><div class="sheet" role="dialog" aria-modal="true" tabindex="-1"></div></div>' +
      '<div class="board donow" role="dialog" aria-modal="true" aria-label="Do Now" hidden></div>' +
      '<div class="toast" role="status" hidden></div>';
    document.body.appendChild(box);
    layers = { over: box.children[0], sheet: box.children[0].firstChild, board: box.children[1], toast: box.children[2] };
    layers.over.addEventListener('click', e => { if (e.target === layers.over) close(); });
    box.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return layers;
  }
  let back = null;
  const isOpen = () => !!layers && (!layers.over.hidden || !layers.board.hidden);
  function hold() { if (!isOpen()) back = document.activeElement; document.documentElement.classList.add('tp-held'); }

  function sheet(html, opts) {
    const o = opts || {}, l = build();
    hold();
    l.board.hidden = true;
    l.sheet.className = 'sheet' + (o.wide ? ' wide' : '');
    l.sheet.setAttribute('aria-label', o.label || 'Details');
    l.sheet.innerHTML = '<button type="button" class="x" data-tp-close aria-label="Close">&times;</button>' + html;
    l.over.hidden = false;
    l.over.scrollTop = 0;
    l.sheet.querySelector('.x').focus();
    return l.sheet;
  }
  function close() {
    if (!isOpen()) return;
    layers.over.hidden = true;
    layers.board.hidden = true;
    document.documentElement.classList.remove('tp-held');
    if (back && back.isConnected) back.focus({ preventScroll: true });
    back = null;
  }
  let toastTimer = null;
  function toast(text) {
    const l = build();
    l.toast.textContent = text;
    l.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { l.toast.hidden = true; }, 4200);
  }

  // ── the board: every question at once, for the class to write down ──
  let B = null, fit = null;
  // Anything that fills the screen. `opts.fit(el)` is called to size it: at
  // once, when the lettering arrives, and whenever the window changes.
  function screen(html, opts) {
    const l = build();
    hold();
    l.over.hidden = true;
    B = null;
    fit = opts.fit || null;
    l.board.className = 'board ' + opts.cls;
    l.board.setAttribute('aria-label', opts.label);
    l.board.innerHTML = html;
    l.board.hidden = false;
    refit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
    l.board.querySelector('[data-tp-close]').focus();
    return l.board;
  }
  function refit() {
    if (!layers || layers.board.hidden) return;
    if (B) fitBoard(); else if (fit) fit(layers.board);
  }
  function board(items, opts) {
    const l = build();
    hold();
    l.over.hidden = true;
    l.board.setAttribute('aria-label', 'Do Now');
    B = { items, civ: !!(opts && opts.civ), seen: new Set() };
    l.board.className = 'board donow' + (B.civ ? ' civ' : '');
    l.board.innerHTML = `<div class="row"><h2>Do Now</h2><div class="row"><button type="button" class="lamp" data-tp-all></button><button type="button" data-tp-close>Close</button></div></div>
      <p>${B.civ ? 'Answer these in your book.' : 'Write down what each word means.'}</p>
      <ol>${items.map((it, k) => `<li><button type="button" data-tp-card="${k}"><i>${k + 1}</i><span><b>${esc(it.a)}</b><em>${esc(it.b)}</em></span></button></li>`).join('')}</ol>`;
    l.board.hidden = false;
    paintBoard();
    fitBoard();
    // The lettering can arrive after the first measure.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
    l.board.querySelector('[data-tp-all]').focus();
  }
  function paintBoard() {
    const all = B.seen.size === B.items.length;
    layers.board.querySelector('[data-tp-all]').textContent = all ? 'Hide the answers' : 'Show the answers';
    layers.board.querySelectorAll('[data-tp-card]').forEach((b, k) => {
      b.setAttribute('aria-expanded', B.seen.has(k));
      b.querySelector('em').classList.toggle('shown', B.seen.has(k));
    });
  }
  // Answers keep their space while hidden, so nothing jumps when one is
  // tapped. If anything is too big for the screen, the writing gets smaller
  // until it all fits.
  function fitBoard() {
    const el = layers.board, ol = el.querySelector('ol');
    el.style.setProperty('--fit', 1);
    if (el.hidden || window.innerWidth <= 640) return;
    const cards = Array.from(ol.querySelectorAll('button'));
    const over = () => el.scrollHeight > el.clientHeight + 1 || ol.scrollHeight > ol.clientHeight + 1 ||
      cards.some(b => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1);
    for (let f = 0.96; f >= 0.4 && over(); f -= 0.04) el.style.setProperty('--fit', f.toFixed(2));
  }
  window.addEventListener('resize', refit);

  function onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if ('tpClose' in b.dataset) close();
    else if ('tpAll' in b.dataset) { B.seen = B.seen.size === B.items.length ? new Set() : new Set(B.items.keys()); paintBoard(); }
    else if (b.dataset.tpCard) { const k = +b.dataset.tpCard; if (!B.seen.delete(k)) B.seen.add(k); paintBoard(); }
  }
  function onKey(e) {
    if (!isOpen()) return;
    // The site's own boxes open on top of these; leave the keys to them.
    if (Array.from(document.querySelectorAll('.t-modal')).some(m => m.style.display === 'block')) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const root = layers.board.hidden ? layers.sheet : layers.board;
    const stops = Array.from(root.querySelectorAll('button, a[href], select, input, summary')).filter(x => !x.disabled && x.tabIndex >= 0 && x.offsetParent);
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1], at = document.activeElement;
    if (!root.contains(at)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  }

  window.ClassicaliaKnow = { LEVELS, level, knows, building, daysLeft, shade, inOrder, faded, describe, esc, cap, list, niceDay, isoDay, daysFromNow, wordList, nextSquare, sheet, close, screen, board, toast, isOpen };
})();
