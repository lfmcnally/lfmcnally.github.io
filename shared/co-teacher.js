// Adds a co-teacher to a class by email, for the class pages.
//
// The database function checks the caller owns the class and
// finds the teacher. Where the database doesn't have it yet, this
// falls back to the older lookup from the page.
(function () {
  'use strict';
  const MESSAGES = {
    not_found: 'No teacher account uses that email.',
    not_your_class: 'Only the class owner can add co-teachers.',
    self: 'You already own this class.',
    already: 'They already co-teach this class.'
  };
  const fail = message => ({ ok: false, message });

  // table: 'v2_class_teachers' or 'class_teachers', used by the fallback only.
  async function add(sb, classId, email, table) {
    const { data, error } = await sb.rpc('add_co_teacher_by_email', { p_class_id: classId, p_email: email });
    if (!error) return data && data.ok ? { ok: true, name: data.name } : fail(MESSAGES[data && data.reason] || 'Could not add them.');
    if (error.code !== 'PGRST202') return fail('Could not add them: ' + error.message);

    const { data: t, error: lookup } = await sb.from('users').select('id, full_name, role').eq('email', email).maybeSingle();
    if (lookup) return fail('Could not look that email up: ' + lookup.message);
    if (!t || t.role !== 'teacher') return fail(MESSAGES.not_found);
    const { data: { user } } = await sb.auth.getUser();
    if (user && t.id === user.id) return fail(MESSAGES.self);
    const { error: ins } = await sb.from(table).insert({ class_id: classId, teacher_id: t.id });
    if (ins) return fail(ins.code === '23505' ? MESSAGES.already : 'Could not add them: ' + ins.message);
    return { ok: true, name: t.full_name };
  }

  window.ClassicaliaCoTeacher = { add };
})();
