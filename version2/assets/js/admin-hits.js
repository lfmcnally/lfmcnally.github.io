// The page hits panel at the top of the admin pages.
// Totals come from admin_top_pages (migration 087), which re-checks is_admin()
// on the server. Admins' own views and bots are never counted.
(function () {
  'use strict';
  var MAX = 730;   // the longest period admin_top_pages will add up
  var num = function (v) { return v == null ? '—' : Number(v).toLocaleString('en-GB'); };
  var day = function (d) { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };

  function views(days) {
    return window.supabase.rpc('admin_top_pages', { p_days: days }).then(function (r) {
      if (r.error) throw r.error;
      return r.data || {};
    });
  }
  // The old homepage kept its own count of visits. It measures something else, so it is shown apart.
  function oldCounter() {
    return window.supabase.from('site_stats').select('count').eq('key', 'visits').maybeSingle()
      .then(function (r) { return r.data ? Number(r.data.count) || 0 : 0; }).catch(function () { return 0; });
  }

  function show(el, link) {
    el.innerHTML =
      '<div class="hits-main"><h2>Total page hits</h2><div class="hits-n" data-h="all">…</div><p data-h="since">Counting…</p></div>' +
      '<dl class="hits-parts">' +
        '<div><dt>Today</dt><dd data-h="1">…</dd></div>' +
        '<div><dt>Last 7 days</dt><dd data-h="7">…</dd></div>' +
        '<div><dt>Last 30 days</dt><dd data-h="30">…</dd></div>' +
      '</dl>' +
      '<p class="hits-foot"><span><span data-h="who"></span> <span data-h="old"></span></span>' + (link ? '<a href="/version2/admin/pages.html">See hits for every page</a>' : '') + '</p>';
    var set = function (k, v) { el.querySelector('[data-h="' + k + '"]').textContent = v; };

    [1, 7, 30].forEach(function (d) {
      views(d).then(function (r) { set(d, num(r.total_views)); }, function () { set(d, '—'); });
    });
    views(MAX).then(function (r) {
      var total = Number(r.total_views) || 0, out = Number(r.total_anon) || 0, since = r.tracking_since;
      var whole = !since || (Date.now() - new Date(since + 'T00:00:00Z')) / 86400000 < MAX;
      set('all', num(total));
      if (total) set('who', num(total - out) + ' of them came from people signed in and ' + num(out) + ' from people who weren’t.');
      set('since', !since ? 'No page hits have been counted yet.'
        : whole ? 'Since counting began on ' + day(since) + '. Your own visits are left out.'
        : 'In the last two years. Your own visits are left out.');
    }, function (e) {
      set('all', '—');
      set('since', /does not exist|schema cache|Could not find the function/i.test(e.message || '')
        ? 'Page counting isn’t switched on yet. Run migration 087_site_control.sql in Supabase, then reload.'
        : 'Could not load the page hits: ' + (e.message || 'unknown error'));
    });
    oldCounter().then(function (n) { if (n) set('old', 'The old homepage’s own counter, kept separately, stands at ' + num(n) + ' visits.'); });
  }
  window.AdminHits = { show: show };
})();
