// Classicalia: the student's progress page (tracking/dashboard.html).
//
// One course at a time, in three parts:
//   • "Do this first": the live Do Now or game, unfinished set work, words
//     that need going over, or something new, in that order
//   • "What do I know?": pick chapters or topics, see what is known and what
//     is left to learn, and practise just that
//   • "Every question" (or word): a coloured square for each one in the course
// The button in the heading opens all the squares at once, filling the screen.
// The sidebar (tracking-nav.js) lists the courses; choosing one switches
// course in place.
//
// What counts as "knows" comes from tracking-know.js, shared with the class
// page. Needs the vocab and quiz data files, bkt-store.js, homework.js and
// course-map.js.
(function () {
  'use strict';
  const K = window.ClassicaliaKnow, map = window.ClassicaliaCourseMap, HW = window.ClassicaliaHomework;
  const $ = id => document.getElementById(id);
  const esc = K.esc;

  // ── what each course is made of ──
  // Vocab files declare top-level consts, which other scripts can read by
  // name but not through window, hence the typeof guards.
  const VOCAB = {
    'latin-gcse':   { get: () => typeof VOCAB_LATIN_GCSE !== 'undefined' && VOCAB_LATIN_GCSE, field: 'latin' },
    'latin-alevel': { get: () => typeof VOCAB_LATIN_ALEVEL !== 'undefined' && VOCAB_LATIN_ALEVEL, field: 'latin' },
    'latin-prep':   { get: () => typeof VOCAB_SUBURANI !== 'undefined' && VOCAB_SUBURANI, field: 'latin' },
    'greek-gcse':   { get: () => typeof VOCAB_GREEK_GCSE !== 'undefined' && VOCAB_GREEK_GCSE, field: 'greek' },
    'greek-alevel': { get: () => typeof VOCAB_GREEK_ALEVEL !== 'undefined' && VOCAB_GREEK_ALEVEL, field: 'greek' }
  };
  const TOPICS = {
    'civ-gcse':    () => window.CivQuiz && window.CivQuiz.topics,
    'civ-homeric': () => window.HomericQuiz && window.HomericQuiz.topics,
    'civ-alevel':  () => window.OdysseyQuiz && window.OdysseyQuiz.topics
  };
  const isCiv = type => type in TOPICS;

  // A course as chapters (or topics) of items: { key, a: word or question,
  // b: meaning or answer, g: chapter id, explain }. Headwords that appear in
  // more than one chapter count once, in the earliest, as in the testers.
  function courseOf(type) {
    const groups = [], items = [];
    if (isCiv(type)) {
      for (const t of TOPICS[type]() || []) {
        const g = String(t.id);
        groups.push({ id: g, label: g + ' ' + t.title });
        (t.questions || []).forEach(q => items.push({ key: q.id, a: q.q, b: q.answers[0], g }));
        // The Odyssey's longer questions have a model answer instead of options.
        (t.explain || []).forEach(q => items.push({ key: q.id, a: q.q, b: q.model, g, explain: true }));
      }
    } else if (VOCAB[type]) {
      const { get, field } = VOCAB[type], noun = map.hubFor(type).noun, seen = new Set(), ids = new Set();
      for (const e of get() || []) {
        if (!(e.chapter > 0) || seen.has(e[field])) continue;
        seen.add(e[field]); ids.add(e.chapter);
        items.push({ key: e[field], a: e[field], b: e.english, g: String(e.chapter) });
      }
      Array.from(ids).sort((a, b) => a - b).forEach(n => groups.push({ id: String(n), label: noun + ' ' + n }));
    }
    return { groups, items };
  }

  // ── state ──
  let uid = null;              // the signed-in user, or null
  let reached = {};            // course type → where the pupil's class has got to
  let accountRanges = null;    // users.course_ranges; null = can't be read or saved
  let C = null;                // the course on screen; see setCourse
  let tab = 'learn', covered = false;
  let homework = null, otherWork = 0, game = null;
  let drawn = false;
  let account = {};            // users.tracked_courses and the pupil's classes, read once

  const sb = () => window.supabase;
  const rec = it => C.stored.get(it.key);
  const knowsIt = it => K.knows(rec(it));
  const inGroups = ids => C.items.filter(it => ids.has(it.g));
  const labelOf = id => (C.groups.find(g => g.id === id) || { label: id }).label;
  const noun = n => C.civ ? (n === 1 ? 'question' : 'questions') : (n === 1 ? 'word' : 'words');
  // About 8 seconds an answer, plus a third again for ones that come back:
  // the same sum the class page uses for homework.
  const minutes = answers => { const m = Math.max(1, Math.round(answers * 8 * 1.33 / 60)); return `about ${m} minute${m === 1 ? '' : 's'}`; };

  // ── the tester, narrowed ──
  function testerUrl(ids, opts) {
    const o = opts || {}, base = map.get(C.type).weakSpotsUrl;
    const order = C.groups.map(g => g.id).filter(id => ids.has(id));
    return base + map.scopeQuery(C.type, order) + (o.unknown ? '&unknown=1' : '') + (o.due ? '&due=1' : '') + (o.building ? '&building=1' : '') + (o.ask ? '&ask=' + o.ask : '');
  }

  // ── remembered picks ──
  // Saved in this browser and on the pupil's account, as { from, to, picks }.
  // from/to keep older links and the profile page working.
  const storeKey = type => (isCiv(type) ? 'classicalia.topicRange.' : 'classicalia.scope.') + type;
  function savedPicks() {
    const ids = C.groups.map(g => g.id);
    let r = accountRanges && accountRanges[C.type];
    if (!r) {
      try { r = JSON.parse(localStorage.getItem(storeKey(C.type)) || 'null'); } catch (_e) { r = null; }
      // Other pages fill this in with "everything up to where the class has
      // reached" when nothing has been chosen, so that isn't a choice.
      if (r && !r.picks && uid) r = null;
    }
    if (!r) return null;
    if (Array.isArray(r.picks)) { const p = r.picks.map(String).filter(x => ids.includes(x)); return p.length ? new Set(p) : null; }
    const a = ids.indexOf(String(r.from)), b = ids.indexOf(String(r.to));
    return a >= 0 && b >= a ? new Set(ids.slice(a, b + 1)) : null;
  }
  // With nothing chosen: what the current homework is on, else where the class
  // has reached, else the first chapter.
  function defaultPicks() {
    const ids = C.groups.map(g => g.id), first = todo().find(x => !x.old);
    if (first) {
      const a = first.a, set = a.scope_kind === 'topic' ? [String(a.topic_id)] : ids.filter(id => +id >= a.chapter_from && +id <= a.chapter_to);
      const ok = set.filter(id => ids.includes(id));
      if (ok.length) return new Set(ok);
    }
    return new Set([reachedGroup() || ids[0]].filter(Boolean));
  }
  function reachedGroup() {
    const n = reached[C.type], ids = C.groups.map(g => g.id);
    if (!(n > 0) || !ids.length) return null;
    return C.civ ? ids[Math.min(n, ids.length) - 1] : ids.filter(id => +id <= n).pop() || null;
  }
  function savePicks() {
    const ids = C.groups.map(g => g.id).filter(id => C.picks.has(id));
    if (!ids.length) return;
    const val = id => C.civ ? id : +id;
    const r = { from: val(ids[0]), to: val(ids[ids.length - 1]), picks: ids.map(val) };
    try { localStorage.setItem(storeKey(C.type), JSON.stringify(r)); } catch (_e) { /* private window: not remembered */ }
    if (accountRanges && uid) {
      accountRanges[C.type] = r;
      sb().from('users').update({ course_ranges: accountRanges }).eq('id', uid).then(() => {}, () => {});
    }
  }

  // ── loading ──
  async function setCourse(type) {
    const known = map.get(type);
    const me = C = Object.assign({ type, civ: isCiv(type), label: map.labelFor(type), stored: new Map(), offline: false, doNow: null, goal: null, picks: null }, courseOf(type));
    drawn = false; tab = 'learn'; covered = false;
    $('allBtn').hidden = true;
    $('topbarTitle').innerHTML = `<b>${esc(C.label)}</b>`;
    const hub = map.hubFor(type) || {}, link = $('cdSubject');
    link.hidden = !hub.subject;
    if (hub.subject) link.href = hub.subject;
    if (window.TrackingNav && window.TrackingNav.setActiveCourse) window.TrackingNav.setActiveCourse(type);
    if (!known || !known.bodyId || !C.items.length) {
      $('progressPage').innerHTML = `<section class="box message"><h2>${esc(C.label)}</h2><p>There is nothing to track for this course yet.</p></section>`;
      return;
    }
    $('progressPage').innerHTML = '<section class="box message"><p>Loading your progress…</p></section>';
    await load(me);
  }
  async function load(me) {
    const hub = map.hubFor(me.type) || {}, list = map.vocabListFor(me.type);
    // Show what they know as soon as it is read; set work follows.
    const stored = loadStored(me, list).then(() => {
      if (me !== C || me.ready) return;
      if (!me.touched) me.picks = savedPicks() || defaultPicks();
      draw();
    });
    await Promise.all([
      stored,
      uid ? HW.loadMine().then(r => { homework = r; }) : null,
      uid && hub.doNow ? loadDoNow(hub.doNow.lists).then(d => { me.doNow = d; }) : null,
      uid ? loadGame() : null,
      uid ? loadGoal(me, list) : null,
      uid ? countOtherWork().then(n => { otherWork = n; }) : null
    ]);
    if (me !== C) return;      // another course was chosen meanwhile
    if (!C.ready && !C.touched) C.picks = savedPicks() || defaultPicks();
    C.ready = true;
    draw();
  }
  async function loadStored(me, list) {
    if (!window.ClassicaliaBKT) { me.offline = !!uid; return; }
    try {
      const store = await window.ClassicaliaBKT.open({ vocabList: list });
      me.offline = !!uid && store.mode !== 'cloud';
      me.stored = await store.loadAll();
    } catch (_e) { me.offline = !!uid; }
  }
  async function loadDoNow(lists) {
    const found = await Promise.all(lists.map(async l => {
      try { const { data } = await sb().rpc('get_my_do_now', { p_vocab_list: l }); return data && data.ok ? data : null; }
      catch (_e) { return null; }
    }));
    return found.filter(Boolean).sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0] || null;
  }
  async function loadGame() {
    try { const { data } = await sb().rpc('get_my_do_now_game'); game = data && data.ok ? data : null; } catch (_e) { game = null; }
  }
  // Open weekly tests and assessments. They aren't tied to a course.
  async function countOtherWork() {
    try {
      const [wt, cls, asg] = await Promise.all([
        sb().from('weekly_tests').select('id').eq('status', 'open'),
        sb().from('v2_classes').select('id, teacher_id'),
        sb().from('bank_class_assignments').select('class_id').eq('status', 'open')
      ]);
      const mine = new Set((cls.data || []).filter(c => c.teacher_id !== uid).map(c => c.id));
      return (wt.data || []).length + (asg.data || []).filter(a => mine.has(a.class_id)).length;
    } catch (_e) { return 0; }
  }
  // Questions answered since Monday, against the pupil's own goal and the
  // highest set by their classes for this course.
  async function loadGoal(me, list) {
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    try {
      const [mine, classes, sessions] = await Promise.all([
        sb().from('users').select('weekly_goal').eq('id', uid).maybeSingle(),
        sb().from('v2_class_members').select('v2_classes(type, weekly_goal)').eq('student_id', uid),
        sb().from('vocab_sessions').select('answered, started_at').eq('student_id', uid).eq('vocab_list', list).gte('started_at', monday.toISOString())
      ]);
      if (mine.error) return;   // the column isn't there yet
      const goals = (classes.data || []).map(r => r.v2_classes).filter(c => c && c.type === me.type && c.weekly_goal != null).map(c => c.weekly_goal);
      me.goal = {
        mine: mine.data && mine.data.weekly_goal != null ? mine.data.weekly_goal : null,
        cls: goals.length ? Math.max(...goals) : null,
        done: (sessions.data || []).reduce((n, s) => n + (s.answered | 0), 0)
      };
    } catch (_e) { /* leave the line out */ }
  }

  // ── 1. Do this first ──
  // This course's unfinished homework, soonest due first. `old` marks work
  // more than a week late, which is gathered into one row.
  function todo() {
    const list = map.vocabListFor(C.type), weekAgo = K.isoDay(K.daysFromNow(-7));
    return (homework || []).filter(x => !x.p.done && x.a.vocab_list === list && HW.practiseHref(x.a) !== '#')
      .map(x => ({ a: x.a, p: x.p, old: !!x.a.due_date && x.a.due_date < weekAgo }));
  }
  function homeworkJob({ a, p }) {
    const prep = a.target_kind === 'prep', n = p.total;
    const left = prep ? n * (a.reps || 5) * (100 - p.pct) / 100 : Math.max(1, Math.ceil(n * a.target_pct / 100) - p.met);
    const today = K.isoDay(new Date()), d = a.due_date;
    const when = !d ? '' : d < today ? `<span class="late">It was due on ${K.niceDay(new Date(d + 'T12:00:00'))}.</span>`
      : d === today ? 'Due today.' : `Due ${K.niceDay(new Date(d + 'T12:00:00'))}.`;
    const title = HW.titleOf(a), picked = (a.item_keys || []).length;
    let name = title;
    if (!(a.title && String(a.title).trim())) {   // no need to name the course again here
      name = a.scope_kind === 'topic' ? labelOf(String(a.topic_id)) : title.split(' · ')[1] || title;
      if (picked) name += `, ${picked} ${noun(picked)}`;
    }
    return { t: 'Homework: ' + name, d: `${p.pct > 0 ? `You are ${p.pct}% of the way there, with ${minutes(left)} to go.` : `${n} ${noun(n)}, ${minutes(left)}.`} ${when}`,
      b: p.pct > 0 ? 'Carry on' : 'Start', href: HW.practiseHref(a) };
  }
  function jobs() {
    const hub = map.hubFor(C.type) || {}, out = [], work = todo();
    if (game) out.push({ t: 'Play the live game', d: `Your teacher has started a game${game.class_name ? ' for ' + esc(game.class_name) : ''}.`, b: 'Play', href: '/version2/tools/game/gold-rush.html' });
    if (C.doNow) {
      const on = C.doNow.topic_id ? C.groups.find(g => g.id === String(C.doNow.topic_id)) : null;
      out.push({ t: 'Today’s Do Now', d: `Your teacher has started one${on ? ' on ' + esc(on.label) : C.doNow.class_name ? ' for ' + esc(C.doNow.class_name) : ''}.`, b: 'Start the Do Now', href: hub.doNow.url });
    }
    work.filter(x => !x.old).forEach(x => out.push(homeworkJob(x)));
    const fade = C.items.filter(it => K.faded(rec(it)));
    if (fade.length) out.push({ t: 'Keep what you’ve learnt', d: `${fade.length} ${noun(fade.length)} you knew but haven’t practised for a while, ${minutes(fade.length)}.`, b: 'Go over them', href: testerUrl(new Set(fade.map(it => it.g)), { due: true }) });
    if (!out.length) out.push(somethingNew());
    // Smaller rows, whatever comes first.
    const old = work.filter(x => x.old).length;
    if (old) out.push({ t: `${old} older homework${old === 1 ? '' : 's'} not finished`, d: 'Due more than a week ago.', b: 'See ' + (old === 1 ? 'it' : 'them'), href: '/version2/tracking/todo.html' });
    const list = map.vocabListFor(C.type), today = K.isoDay(K.daysFromNow(-7));
    const others = (homework || []).filter(x => !x.p.done && x.a.vocab_list !== list && !(x.a.due_date && x.a.due_date < today)).length;
    if (others) out.push({ t: 'Homework for your other courses', d: `${others} still to finish.`, b: 'See ' + (others === 1 ? 'it' : 'them'), href: '/version2/tracking/todo.html' });
    if (otherWork) out.push({ t: 'Tests and assessments', d: `Your teacher has set ${otherWork}.`, b: 'See ' + (otherWork === 1 ? 'it' : 'them'), href: '/version2/tracking/todo.html' });
    return out;
  }
  // Nothing has to be done: the chapter the class is on, or the next one after
  // it with something left to learn, or any earlier one.
  function somethingNew() {
    const ids = C.groups.map(g => g.id), at = Math.max(0, ids.indexOf(reachedGroup()));
    const id = ids.slice(at).concat(ids.slice(0, at)).find(x => C.items.some(it => it.g === x && !knowsIt(it)));
    if (!id) return { t: 'You know all of it', d: `Every one of the ${C.items.length} ${noun(2)} in this course.`, b: 'Practise them again', href: testerUrl(new Set(ids)) };
    const left = C.items.filter(it => it.g === id && !knowsIt(it)), quick = left.some(it => !it.explain);
    return { t: 'Learn something new', d: `${uid && homework ? 'Nothing is set for this course right now. ' : ''}${esc(labelOf(id))} has ${left.length} ${noun(left.length)} you don’t know yet.`, b: 'Start', href: testerUrl(new Set([id]), { unknown: true, ask: C.type === 'civ-alevel' ? (quick ? 'recall' : 'explain') : '' }) };
  }
  function goalLine() {
    const g = C.goal;
    if (!g) return '';
    const edit = text => `<button type="button" class="plain" data-goal="edit">${text}</button>`;
    if (g.editing) return `<form data-goalform><label for="goalInput">My goal: questions a week</label><input type="number" id="goalInput" min="1" max="100000" value="${g.mine || g.cls || 100}"><button type="submit">Save</button>${g.mine != null ? '<button type="button" class="plain" data-goal="clear">Remove my goal</button>' : ''}<button type="button" class="plain" data-goal="cancel">Cancel</button></form>`;
    if (g.mine == null && g.cls == null) return edit('Set yourself a weekly goal');
    const goals = [g.mine != null ? 'your goal is ' + g.mine : '', g.cls != null ? 'your class goal is ' + g.cls : ''].filter(Boolean).join(' and ');
    const hit = g.done >= Math.max(g.mine || 0, g.cls || 0);
    return `<b>${g.done} question${g.done === 1 ? '' : 's'}</b> answered this week; ${goals}.${hit ? ' You’ve done it.' : ''} ${edit(g.mine != null ? 'Change' : 'Set my own')}`;
  }

  // ── 2. What do I know? ──
  function knowBox() {
    const all = inGroups(C.picks), kn = all.filter(knowsIt), un = all.filter(it => !knowsIt(it)), bu = kn.filter(it => K.building(rec(it)));
    const show = tab === 'learn' ? un : tab === 'building' ? bu : kn;
    const tile = g => {
      const its = C.items.filter(it => it.g === g.id), k = its.filter(knowsIt).length, on = C.picks.has(g.id);
      return `<button type="button" class="tile${on ? ' on' : ''}" aria-pressed="${on}" data-tile="${esc(g.id)}"><strong>${esc(g.label)}</strong><span>${k} of ${its.length}</span><span class="bar" aria-hidden="true"><i style="width:${its.length ? Math.round(k / its.length * 100) : 0}%"></i></span></button>`;
    };
    const row = it => {
      const n = K.daysLeft(rec(it));
      const note = tab === 'building' ? ` <i>(${n} more day${n === 1 ? '' : 's'})</i>` : tab === 'known' && K.faded(rec(it)) ? ' <i>(not practised for a while)</i>' : '';
      const b = covered ? `<button type="button" class="peek" data-peek aria-label="Show the ${C.civ ? 'answer' : 'meaning'} of ${esc(it.a)}">${esc(it.b)}</button>` : esc(it.b);
      return `<li><b>${esc(it.a)}${note}</b><span>${b}</span></li>`;
    };
    const go = (text, opts, cls) => `<a class="btnlike ${cls}" href="${esc(testerUrl(C.picks, opts))}">${text}</a>`;
    let practise = '';
    if (un.length && C.type === 'civ-alevel') {
      // The Odyssey asks its two kinds of question separately.
      const ex = un.filter(it => it.explain).length, q = un.length - ex;
      practise = '<div class="row">' + (q ? go(`Practise the ${q} short question${q === 1 ? '' : 's'} I don’t know`, { unknown: true, ask: 'recall' }, 'go') : '') +
        (ex ? go(`Practise the ${ex} explain question${ex === 1 ? '' : 's'}`, { unknown: true, ask: 'explain' }, q ? '' : 'go') : '') + '</div>';
    } else if (un.length) practise = go(`Practise the ${un.length} I don’t know`, { unknown: true }, 'go');
    // Building ones are known, so they are in the Know list too.
    const again = opts => `<a class="btnlike" href="${esc(testerUrl(C.picks, Object.assign({ building: true }, opts)))}">`;
    let more = '';
    if (tab === 'building') {
      const ex = C.type === 'civ-alevel' ? bu.filter(it => it.explain).length : 0, q = bu.length - ex;
      const text = (n, what) => `Practise the ${n} ${what}I’m building</a>`;
      more = `<div class="row" style="margin-top:14px"><p class="note" style="flex:1 1 300px">You know these, but each one has to be right on three different days to lock it in.${C.civ ? '' : ' Only typed answers count.'} Getting one right twice in a day counts once.</p>` +
        (q ? again(C.type === 'civ-alevel' ? { ask: 'recall' } : {}) + text(q, ex ? 'short ones ' : '') : '') +
        (ex ? again({ ask: 'explain' }) + text(ex, 'explain questions ') : '') + '</div>';
    }
    return `<div class="head"><h2>What do I know?</h2><p>Got a test? Pick the ${C.civ ? 'topics' : map.hubFor(C.type).noun.toLowerCase() + 's'} it’s on.</p></div>
      <div class="tiles">${C.groups.map(tile).join('')}</div>` +
      (!C.picks.size ? '<p class="sum">Pick at least one above.</p>' :
      `<div class="sum"><h3>${un.length ? `You know ${kn.length} of ${all.length}. ${un.length} to learn.` : `You know all ${all.length}.`}</h3>${practise}</div>
      <div class="row lists"><div class="seg" role="group" aria-label="Which to show"><button type="button" data-tab="learn" class="${tab === 'learn' ? 'on' : ''}" aria-pressed="${tab === 'learn'}">To learn (${un.length})</button><button type="button" data-tab="building" class="${tab === 'building' ? 'on' : ''}" aria-pressed="${tab === 'building'}">Building (${bu.length})</button><button type="button" data-tab="known" class="${tab === 'known' ? 'on' : ''}" aria-pressed="${tab === 'known'}">Know (${kn.length})</button></div>${show.length ? `<button type="button" data-cover>${covered ? 'Show' : 'Cover'} the ${C.civ ? 'answers' : 'meanings'}</button>` : ''}</div>${show.length ? more : ''}
      ${show.length ? `<ul class="words${C.civ ? ' q' : ''}">${show.map(row).join('')}</ul>` : `<p class="note" style="margin-top:14px">${tab === 'learn' ? 'Nothing left to learn here.' : tab === 'building' ? 'Nothing here. Anything you know but haven’t got right on three different days will be listed here.' : 'None yet. They appear here once you keep getting them right.'}</p>`}`);
  }

  // ── 3. A square for every question or word ──
  // The same squares, colours and order as the class page shows for one pupil.
  const MINE = ['Not tried yet', 'You mostly get it wrong', 'You’re still learning it', 'You know it', 'Building: practise on another day'];
  const squaresOf = g => C.items.map((it, i) => ({ it, i, l: K.shade(rec(it)) })).filter(x => x.it.g === g.id)
    .sort((x, y) => K.inOrder(x.l, y.l));
  const squareKey = () => `<div class="key">${[3, 4, 2, 1, 0].map(l => `<span><i class="s${l}"></i>${MINE[l]}</span>`).join('')}</div>`;
  const squareBar = id => `<div class="sq${C.civ ? ' civ' : ''}" id="${id}" aria-live="polite"><span class="note">Tap a square to see the ${C.civ ? 'question' : 'word'} and how you’ve done on it.</span></div>`;
  function squaresBox() {
    const one = C.civ ? 'question' : 'word';
    const block = g => {
      const its = squaresOf(g), kn = its.filter(x => x.l >= 3).length;
      return `<div class="sqh"><h3>${esc(g.label)}</h3><span class="note">${its.some(x => x.l) ? `You know ${kn} of ${its.length}` : 'Not started'}</span></div>
        <div class="sqs">${its.map(x => `<button type="button" class="s${x.l}" data-sq="${x.i}" tabindex="-1" aria-label="${esc(x.it.a)}: ${MINE[x.l]}"></button>`).join('')}</div>`;
    };
    return `<div class="head"><h2>Every ${one}</h2><p>One square for each ${one} in the course.</p></div>
      <div class="sqtop">${squareBar('ppSq')}
      ${squareKey()}</div>${C.groups.map(block).join('')}`;
  }
  function showSquare(b) {
    const it = C.items[+b.dataset.sq], wall = b.closest('.wall');
    (wall || $('ppSquares')).querySelectorAll('.sqs button[tabindex="0"], .sqs .on').forEach(e => { e.classList.remove('on'); e.tabIndex = -1; });
    b.classList.add('on'); b.tabIndex = 0;
    const bar = $(wall ? 'wallSq' : 'ppSq');
    bar.innerHTML = `<b>${esc(it.a)}</b><span>${esc(it.b)}</span><span class="note">${K.describe(rec(it), MINE)}</span>`;
    if (wall) fitBar(bar);
  }

  // ── every square at once, filling the screen ──
  function openWall() {
    const many = noun(2), kn = C.items.filter(knowsIt).length;
    const block = g => {
      const its = squaresOf(g);
      return `<section class="wallg" data-n="${its.length}"><div class="sqh"><h3>${esc(g.label)}</h3><span class="note">${its.filter(x => x.l >= 3).length} of ${its.length}</span></div>
        <div class="sqs">${its.map(x => `<button type="button" class="s${x.l}" data-sq="${x.i}" tabindex="-1" aria-label="${esc(x.it.a)}: ${MINE[x.l]}"></button>`).join('')}</div></section>`;
    };
    const el = K.screen(`<div class="walltop"><h2>All my ${many}</h2><p>${esc(C.label)}: you know ${kn} of ${C.items.length}</p><button type="button" data-tp-close>Close</button></div>
      <div>${squareBar('wallSq')}${squareKey()}</div><div class="wallsqs">${C.groups.map(block).join('')}</div>`,
      { cls: 'wall', label: 'All my ' + many, fit: fitWall });
    el.querySelector('[data-sq]').tabIndex = 0;
  }
  const onPhone = () => window.innerWidth <= 640 || (window.innerHeight <= 500 && matchMedia('(pointer:coarse)').matches);
  // The biggest squares, and the number of columns, that show the whole course
  // without scrolling. Chapters stay whole and in order, down each column. If
  // even 14px squares are too big, they are a comfortable size and it scrolls.
  function fitWall(el) {
    const area = el.querySelector('.wallsqs'), gs = Array.from(area.querySelectorAll('.wallg')), at = document.activeElement;
    const W = area.clientWidth, H = area.clientHeight, HEAD = 32, BETWEEN = 14, GUTTER = 34;
    const counts = gs.map(g => +g.dataset.n), widest = Math.max(1, Math.floor((W + GUTTER) / ((C.civ ? 300 : 210) + GUTTER)));
    const gapFor = s => s >= 24 ? 5 : s >= 18 ? 4 : 3;
    // Heights of the chapters when squares are `s` wide in `c` columns.
    const heights = (s, c) => {
      const gap = gapFor(s), per = Math.max(1, Math.floor(((W - GUTTER * (c - 1)) / c + gap) / (s + gap)));
      return counts.map(n => HEAD + Math.ceil(n / per) * (s + gap) - gap);
    };
    // Fill each column up to `limit`: how many chapters go in each.
    const fill = (hs, limit) => {
      const cols = [0]; let y = 0;
      hs.forEach(h => {
        if (y && y + BETWEEN + h > limit) { cols.push(0); y = 0; }
        y += (y ? BETWEEN : 0) + h; cols[cols.length - 1]++;
      });
      return cols;
    };
    const most = Math.min(widest, gs.length);
    // Even columns: the shortest limit that still needs no more than `c`.
    const share = (s, c) => {
      const hs = heights(s, c);
      let lo = Math.max(...hs), hi = hs.reduce((a, h) => a + h + BETWEEN, 0);
      while (hi - lo > 1) { const mid = (lo + hi) / 2; if (fill(hs, mid).length <= c) hi = mid; else lo = mid; }
      const cols = fill(hs, lo).length <= c ? fill(hs, lo) : fill(hs, hi);
      return { s, c, cols, tall: fill(hs, lo).length <= c ? lo : hi };
    };
    const best = s => {
      let b = null;
      for (let c = 1; c <= most; c++) { const x = share(s, c); if (!b || x.tall < b.tall) b = x; }
      return b;
    };
    const lay = x => {
      const cols = x.cols.map(() => { const d = document.createElement('div'); d.className = 'wallcol'; return d; });
      let k = 0;
      x.cols.forEach((n, i) => { while (n--) cols[i].appendChild(gs[k++]); });
      area.replaceChildren(...cols);
      area.style.setProperty('--sq', x.s + 'px');
      area.style.setProperty('--sqgap', gapFor(x.s) + 'px');
      area.style.setProperty('--cols', x.c);
    };
    if (onPhone()) lay(W > 640 ? share(30, Math.min(2, most)) : { s: 30, c: 1, cols: [gs.length] });
    else {
      let s = 44, x = null;
      for (; s >= 14; s--) {
        x = best(s);
        if (x.tall > H) continue;
        lay(x);
        if (area.scrollHeight <= area.clientHeight + 1) break;   // a long name can take a second line
      }
      if (s < 14) lay(best(22));
    }
    if (at && area.contains(at)) at.focus({ preventScroll: true });
    fitBar($('wallSq'));
  }
  // The bar keeps its height, so the squares stay still under the pointer; a
  // long answer is written smaller. On a phone the bar grows instead.
  function fitBar(bar) {
    bar.style.fontSize = '';
    bar.scrollTop = 0;
    if (onPhone()) return;
    for (let f = 17; f >= 14 && bar.scrollHeight > bar.clientHeight + 1; f--) bar.style.fontSize = f + 'px';
  }

  function draw() {
    const [first, ...rest] = C.ready ? jobs() : [];
    const banner = !uid ? `<section class="box head"><div><h3>Sign in to keep track of your learning</h3><p>Right now your answers are only saved in this browser. With a free account they are saved on any device.</p></div><div class="row"><a class="btnlike go" href="/auth/register.html">Create a free account</a><a class="btnlike" href="/auth/login.html">Sign in</a></div></section>`
      : C.offline ? '<section class="box" role="status"><h3>Cloud sync is offline</h3><p>Your progress is being saved in this browser for now. Reload in a minute.</p></section>' : '';
    $('progressPage').innerHTML = `${banner}<div id="ppJobs"><section class="dark first"><div><p>Do this first</p>${first ? `<h2>${esc(first.t)}</h2><p>${first.d}</p></div><a class="btnlike lamp" href="${esc(first.href)}">${esc(first.b)}</a>` : '<h2>One moment</h2><p>Checking what your teacher has set.</p></div>'}</section>
      ${rest.length ? `<div class="then">${rest.map(j => `<div><div><b>${esc(j.t)}</b><p class="note">${j.d}</p></div><a class="btnlike" href="${esc(j.href)}">${esc(j.b)}</a></div>`).join('')}</div>` : ''}
      <div class="goal" id="ppGoal">${goalLine()}</div></div>
      <section class="box${C.civ ? ' civ' : ''}" id="ppKnow">${knowBox()}</section>
      <section class="box squares" id="ppSquares">${squaresBox()}</section>`;
    const sq = document.querySelector('#ppSquares [data-sq]');
    if (sq) sq.tabIndex = 0;
    $('allBtn').textContent = 'See all my ' + noun(2);
    $('allBtn').hidden = false;
    drawn = true;
  }
  // Redraw one part and put the keyboard back where it was.
  function redraw(id, html, focus) {
    $(id).innerHTML = html;
    const el = focus && $(id).querySelector(focus);
    if (el) el.focus({ preventScroll: true });
  }

  // ── no courses yet ──
  function pickCourses() {
    $('topbarTitle').innerHTML = '<b>Your progress</b>';
    $('progressPage').innerHTML = `<section class="box"><h2>Which courses are you studying?</h2>
      <p class="note" style="margin-top:8px">Pick them below. From then on, every answer you give in their testers is saved here. You can change them any time on your profile.</p>
      <div class="civ"><div class="tiles">${map.shipped().map(c => `<button type="button" class="tile" aria-pressed="false" data-course="${c.type}"><strong>${esc(c.label)}</strong></button>`).join('')}</div></div>
      <div class="row" style="margin-top:14px"><button type="button" class="go" data-savecourses disabled>Start tracking</button></div></section>`;
  }
  async function saveCourses(btn) {
    const picked = Array.from(document.querySelectorAll('[data-course][aria-pressed="true"]')).map(b => b.dataset.course);
    btn.disabled = true; btn.textContent = 'Saving…';
    const { error } = await sb().from('users').update({ tracked_courses: picked }).eq('id', uid);
    if (error) { btn.disabled = false; btn.textContent = 'Start tracking'; alert('Could not save: ' + error.message); return; }
    location.reload();
  }

  async function saveGoal(value) {
    const me = C;
    const { error } = await sb().from('users').update({ weekly_goal: value }).eq('id', uid);
    if (error) { alert('Could not save your goal: ' + error.message); return; }
    me.goal.mine = value; me.goal.editing = false;
    if (me === C) redraw('ppGoal', goalLine(), '[data-goal]');
  }

  function help() {
    const civ = C && C.civ, one = civ ? 'question' : 'word', many = civ ? 'questions' : 'words';
    K.sheet(`<h2>How this page works</h2>
      <h3>Do this first</h3><p>The big button is the most useful thing to do now: a Do Now or game your teacher has started, then homework, then ${many} you are starting to forget. If there is nothing you have to do, it suggests something new.</p>
      <h3>What counts as knowing it</h3><p>Every answer you give moves your score for that ${one} up or down. When it is high enough that we can be sure you weren’t guessing, the ${one} counts as one you know. Get it wrong later and it can go back to your “To learn” list.</p>
      <h3>Pale green: building</h3><p>A pale green ${one} is one you know but haven’t yet ${civ ? 'got right' : 'typed correctly'} on three different days. Open the “Building” list to see how many more days each one needs, and to practise just those. After that it turns dark green.</p>
      ${civ ? '' : '<h3>Keeping what you’ve learnt</h3><p>Words you know come back for a quick check after a week or so, then after longer and longer gaps, so they stay in your memory.</p>'}
      <h3>Getting ready for a test</h3><p>Pick the ${civ ? 'topics' : 'chapters or sets'} it is on. “To learn” shows what you don’t know yet. Cover the ${civ ? 'answers' : 'meanings'} to test yourself, then tap one to check it. “Practise the ones I don’t know” asks only those.</p>
      <h3>Every ${one}</h3><p>Each square is one ${one}, coloured by how well you know it. Point at a square, or tap it, to see the ${one}, the ${civ ? 'answer' : 'meaning'} and how many times you’ve got it right. “See all my ${many}”, at the top, fills the screen with every square in the course.</p>`, { label: 'How this page works' });
  }

  // ── events ──
  document.addEventListener('click', e => {
    // Sidebar course links switch course in place.
    const link = e.target.closest('a.tnav-course');
    if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      history.pushState(null, '', map.hubUrl(link.dataset.course));
      setCourse(link.dataset.course);
      window.scrollTo(0, 0);
      return;
    }
    if (e.target.closest('#helpBtn')) { help(); return; }
    if (e.target.closest('#allBtn')) { openWall(); return; }
    const b = e.target.closest('.tp button'), d = b && b.dataset;
    if (!b) return;
    if (d.sq) { showSquare(b); if (b.closest('.wall')) b.scrollIntoView({ block: 'nearest' }); return; }
    if (d.course) {
      b.setAttribute('aria-pressed', b.classList.toggle('on'));
      document.querySelector('[data-savecourses]').disabled = !document.querySelector('[data-course][aria-pressed="true"]');
    } else if ('savecourses' in d) saveCourses(b);
    else if (!C || !drawn) return;
    else if (d.tile) {
      C.touched = true;
      if (!C.picks.delete(d.tile)) C.picks.add(d.tile);
      savePicks();
      redraw('ppKnow', knowBox(), `[data-tile="${CSS.escape(d.tile)}"]`);
    } else if (d.tab) { tab = d.tab; redraw('ppKnow', knowBox(), `[data-tab="${d.tab}"]`); }
    else if ('cover' in d) { covered = !covered; redraw('ppKnow', knowBox(), '[data-cover]'); }
    else if ('peek' in d) {
      const see = b.classList.toggle('see');
      if (see) b.removeAttribute('aria-label'); else b.setAttribute('aria-label', 'Show it again');
    } else if (d.goal === 'clear') saveGoal(null);
    else if (d.goal) { C.goal.editing = d.goal === 'edit'; redraw('ppGoal', goalLine(), d.goal === 'edit' ? '#goalInput' : '[data-goal]'); }
  });
  document.addEventListener('mouseover', e => {
    const b = e.target.closest('#ppSquares [data-sq], .wall [data-sq]');
    if (b && matchMedia('(hover:hover)').matches) showSquare(b);
  });
  document.addEventListener('keydown', e => {
    const b = e.target.closest && e.target.closest('#ppSquares [data-sq], .wall [data-sq]');
    if (!b || !/^Arrow/.test(e.key)) return;
    e.preventDefault();
    const next = K.nextSquare(b, e.key);
    if (next) { showSquare(next); next.focus(); }
  });
  document.addEventListener('submit', e => {
    if (!e.target.closest('[data-goalform]')) return;
    e.preventDefault();
    const n = parseInt($('goalInput').value, 10);
    if (n > 0) saveGoal(n);
  });
  window.addEventListener('popstate', () => {
    const t = new URLSearchParams(location.search).get('course');
    if (t && C && t !== C.type) { K.close(); setCourse(t); }
  });
  // Coming back to the page (from a tester, or another tab): a Do Now may have
  // started and answers will have changed.
  let hiddenAt = 0;
  const refresh = () => { if (C && drawn && !K.isOpen() && !(C.goal && C.goal.editing)) load(C); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (Date.now() - hiddenAt > 5000) refresh();
  });
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });

  // ── start ──
  // Asked for separately, and all at once, so that a column this database
  // doesn't have yet only loses its own answer.
  async function loadAccount() {
    const mine = col => sb().from('users').select(col).eq('id', uid).maybeSingle();
    const read = q => q.then(r => r, error => ({ data: null, error }));
    const [ranges, chapter, tracked, classes] = await Promise.all([
      read(mine('course_ranges')), read(mine('grammar_chapter')), read(mine('tracked_courses')),
      read(sb().from('v2_class_members').select('v2_classes(type, grammar_chapter)').eq('student_id', uid))
    ]);
    if (!ranges.error) accountRanges = (ranges.data && ranges.data.course_ranges) || {};
    // A pupil's own setting (older accounts) counts for GCSE Latin.
    if (chapter.data && chapter.data.grammar_chapter) reached['latin-gcse'] = chapter.data.grammar_chapter;
    const mineIn = (classes.data || []).map(r => r.v2_classes).filter(c => c && c.type);
    mineIn.forEach(c => { if (c.grammar_chapter > (reached[c.type] || 0)) reached[c.type] = c.grammar_chapter; });
    account = { error: tracked.error, tracked: (tracked.data && tracked.data.tracked_courses) || [], classes: mineIn.map(c => c.type) };
  }
  // The courses to offer: signed out, GCSE Latin; signed in, the ones ticked on
  // the profile plus those of the pupil's classes.
  function myCourses() {
    if (!uid) return ['latin-gcse'];
    const types = new Set([...account.tracked, ...account.classes]);
    if (account.error && !types.size) types.add('latin-gcse');   // the setting isn't there yet
    return Array.from(types);
  }
  async function init() {
    // Find out who is signed in before anything else: supabase-js reports a
    // restored session as a sign-in, which would otherwise look like a change
    // of user below and reload the page for ever.
    try { const { data } = await sb().auth.getSession(); uid = data && data.session ? data.session.user.id : null; } catch (_e) { uid = null; }
    if (uid) await loadAccount();
    const mine = myCourses(), asked = new URLSearchParams(location.search).get('course');
    if (!mine.length) pickCourses();
    else await setCourse(mine.includes(asked) || (!uid && map.isShipped(asked)) ? asked : map.defaultCourse(mine));
    if (sb().auth.onAuthStateChange) sb().auth.onAuthStateChange((_event, s) => {
      if ((s && s.user ? s.user.id : null) !== uid) location.reload();
    });
  }
  init();
})();
