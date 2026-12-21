// =====================================================================
// js/tutordashboard.js: a tutor's lessons, notes, and "mark complete".
// The database (RLS + tutor_update_lesson in 004_tutor_and_admin.sql) is what
// limits a tutor to their own lessons; this page just displays them.
// =====================================================================
const $ = id => document.getElementById(id);
const fmt = iso => new Date(iso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
function say(text, kind) { const m = $('formMessage'); m.textContent = text; m.className = 'msg ' + (kind || ''); }

async function load() {
  const role = await requireRole(['tutor', 'admin']);       // anyone else is sent to login
  if (!role) return;
  const { data: { session } } = await db.auth.getSession();

  const { data, error } = await db.from('bookings')
    .select('id, starts_at, mode, status, notes, services(name), student:profiles!student_id(full_name)')
    .eq('tutor_id', session.user.id).order('starts_at');
  if (error) { console.error(error); say('Could not load your lessons. Please refresh.', 'err'); return; }

  const now = Date.now();
  const live = b => ['pending', 'paid'].includes(b.status);
  const upcoming   = data.filter(b => live(b) && new Date(b.starts_at) >= now);
  const toComplete = data.filter(b => b.status === 'paid' && new Date(b.starts_at) < now);   // happened, not yet marked done
  const history    = data.filter(b => !upcoming.includes(b) && !toComplete.includes(b)).reverse();

  $('stats').textContent = upcoming.length + ' upcoming · ' + toComplete.length + ' to complete · ' + data.filter(b => b.status === 'completed').length + ' completed';
  [['upcoming', upcoming], ['toComplete', toComplete], ['history', history]].forEach(([id, list]) => draw($(id), list));
}

function draw(box, list) {
  box.innerHTML = '';
  if (!list.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'Nothing here.'; box.appendChild(p); return; }
  list.forEach(b => {
    const item = document.createElement('div'); item.className = 'item';
    const left = document.createElement('div');
    const title = document.createElement('b'); title.textContent = b.services.name + ' with ' + (b.student ? b.student.full_name : 'a student');   // textContent: names can't inject HTML
    const when = document.createElement('div'); when.className = 'when'; when.textContent = fmt(b.starts_at) + ' · ' + (b.mode === 'online' ? 'Online' : 'At the student\'s home');
    left.append(title, when);
    const badge = document.createElement('span'); badge.className = 'badge ' + b.status;
    badge.textContent = { pending: 'Awaiting payment', paid: 'Paid', cancelled: 'Cancelled', completed: 'Completed' }[b.status];
    item.append(left, badge);

    // Notes and "complete" only make sense once a lesson is paid.
    if (['paid', 'completed'].includes(b.status)) {
      const notes = document.createElement('textarea'); notes.value = b.notes || ''; notes.className = 'full';
      notes.setAttribute('aria-label', 'Lesson notes'); notes.placeholder = 'Lesson notes: what you covered, what to practise';
      const actions = document.createElement('div'); actions.className = 'actions';
      const save = document.createElement('button'); save.className = 'btn'; save.textContent = 'Save notes';
      save.onclick = () => update(b.id, notes.value, false, 'Notes saved.');
      actions.appendChild(save);
      if (b.status === 'paid') {
        const done = document.createElement('button'); done.className = 'btn y'; done.textContent = 'Mark complete';
        done.onclick = () => update(b.id, notes.value, true, 'Lesson marked complete.');
        actions.appendChild(done);
      }
      item.append(notes, actions);
    }
    box.appendChild(item);
  });
}

async function update(id, notes, complete, okText) {
  const { error } = await db.rpc('tutor_update_lesson', { p_id: id, p_notes: notes, p_complete: complete });
  if (error) { console.error(error); say('Could not save. Please try again.', 'err'); return; }
  say(okText, 'ok'); load();
}
load();
