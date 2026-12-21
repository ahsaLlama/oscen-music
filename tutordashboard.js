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
  loadHours(session.user.id);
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

// ---------------- WEEKLY HOURS ----------------
// One window per weekday. Students can only book inside these (the database enforces it too).
// Weekday numbers follow JavaScript: 0 = Sunday ... 6 = Saturday. Hours are UK time.
const WEEK = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
const hourSelect = (from, to, label, value) => {
  const sel = document.createElement('select'); sel.setAttribute('aria-label', label);
  if (from === 6) { const off = document.createElement('option'); off.value = 'off'; off.textContent = 'Not working'; sel.appendChild(off); }
  for (let h = from; h <= to; h++) { const o = document.createElement('option'); o.value = h; o.textContent = String(h).padStart(2, '0') + ':00'; sel.appendChild(o); }
  sel.value = value; return sel;
};

async function loadHours(tutorId) {
  const { data, error } = await db.from('availability').select('weekday, start_hour, end_hour').eq('tutor_id', tutorId);
  if (error) { console.error(error); say('Could not load your hours. Have you run 005_payments_availability.sql?', 'err'); return; }
  const box = $('hours'); box.innerHTML = '';
  const rows = [];
  WEEK.forEach(([day, name]) => {
    const w = data.find(x => x.weekday === day);
    const row = document.createElement('div'); row.className = 'hrow';
    const lbl = document.createElement('span'); lbl.textContent = name;
    const start = hourSelect(6, 21, name + ' start', w ? w.start_hour : 'off');
    const end = hourSelect(7, 22, name + ' end', w ? w.end_hour : 17);
    row.append(lbl, start, end); box.appendChild(row); rows.push({ day, name, start, end });
  });
  const save = document.createElement('button'); save.className = 'btn'; save.style.width = 'auto'; save.textContent = 'Save my hours';
  save.onclick = async () => {
    const on = [], off = [];
    for (const r of rows) {
      if (r.start.value === 'off') { off.push(r.day); continue; }
      if (Number(r.end.value) <= Number(r.start.value)) { say(r.name + ': the end time must be after the start time.', 'err'); return; }
      on.push({ tutor_id: tutorId, weekday: r.day, start_hour: Number(r.start.value), end_hour: Number(r.end.value) });
    }
    // Upsert the working days, delete the days switched off.
    let e1 = null, e2 = null;
    if (on.length)  e1 = (await db.from('availability').upsert(on, { onConflict: 'tutor_id,weekday' })).error;
    if (off.length) e2 = (await db.from('availability').delete().eq('tutor_id', tutorId).in('weekday', off)).error;
    if (e1 || e2) { console.error(e1 || e2); say('Could not save your hours.', 'err'); return; }
    say('Hours saved. Students can now book you within them.', 'ok');
  };
  box.appendChild(save);
}
