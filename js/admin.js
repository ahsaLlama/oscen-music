// =====================================================================
// js/admin.js: admin overview: change user roles, see and manage all bookings.
// Security note: this page being hidden from non-admins is only cosmetic.
// What actually protects the data is the database: admin_users() checks the caller
// is an admin, and the RLS policies only let admins read/update everyone's rows.
// =====================================================================
const $ = id => document.getElementById(id);
function say(text, kind) { const m = $('formMessage'); m.textContent = text; m.className = 'msg ' + (kind || ''); }
const cell = (tr, text) => { const td = document.createElement('td'); td.textContent = text; tr.appendChild(td); return td; };
const when = iso => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
let myId = null;

async function load() {
  const role = await requireRole(['admin']);
  if (!role) return;
  myId = (await db.auth.getSession()).data.session.user.id;

  const [u, b] = await Promise.all([
    db.rpc('admin_users'),
    db.from('bookings')
      .select('id, starts_at, mode, status, services(name), student:profiles!student_id(full_name), tutor:profiles!tutor_id(full_name)')
      .order('starts_at', { ascending: false })
  ]);
  if (u.error || b.error) { console.error(u.error || b.error); say('Could not load admin data. Have you run 004_tutor_and_admin.sql?', 'err'); return; }

  // Headline numbers
  const stats = [[u.data.length, 'users'], [u.data.filter(x => x.role === 'tutor').length, 'tutors'],
                 [b.data.length, 'bookings'], [b.data.filter(x => x.status === 'paid').length, 'paid']];
  $('stats').innerHTML = '';
  stats.forEach(([n, label]) => { const d = document.createElement('div'); d.className = 'stat'; const bold = document.createElement('b'); bold.textContent = n; const s = document.createElement('span'); s.textContent = label; d.append(bold, s); $('stats').appendChild(d); });

  // Users table with a role dropdown
  $('users').innerHTML = '';
  u.data.forEach(user => {
    const tr = document.createElement('tr');
    cell(tr, user.full_name || '(no name)'); cell(tr, user.email);
    const td = document.createElement('td'), sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Role for ' + user.email);
    ['student', 'tutor', 'admin'].forEach(r => { const o = document.createElement('option'); o.value = r; o.textContent = r; sel.appendChild(o); });
    sel.value = user.role;
    // You can't change your own role: stops the last admin locking themselves out.
    if (user.id === myId) { sel.disabled = true; sel.title = 'You cannot change your own role'; }
    sel.onchange = async () => {
      const { error } = await db.from('profiles').update({ role: sel.value }).eq('id', user.id);
      if (error) { console.error(error); say('Could not change role.', 'err'); sel.value = user.role; return; }
      say(user.email + ' is now a ' + sel.value + '. They need to log out and back in.', 'ok'); user.role = sel.value;
    };
    td.appendChild(sel); tr.appendChild(td); cell(tr, new Date(user.created_at).toLocaleDateString('en-GB'));
    $('users').appendChild(tr);
  });

  // Bookings table with a status dropdown
  $('bookings').innerHTML = '';
  b.data.forEach(bk => {
    const tr = document.createElement('tr');
    cell(tr, when(bk.starts_at)); cell(tr, bk.services.name);
    cell(tr, bk.student ? bk.student.full_name : '?'); cell(tr, bk.tutor ? bk.tutor.full_name : '?');
    cell(tr, bk.mode === 'online' ? 'Online' : 'At home');
    const td = document.createElement('td'), sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Status for booking on ' + when(bk.starts_at));
    ['pending', 'paid', 'completed', 'cancelled'].forEach(s => { const o = document.createElement('option'); o.value = s; o.textContent = s; sel.appendChild(o); });
    sel.value = bk.status;
    sel.onchange = async () => {
      const { error } = await db.from('bookings').update({ status: sel.value }).eq('id', bk.id);
      if (error) { console.error(error); say('Could not update booking.', 'err'); sel.value = bk.status; return; }
      say('Booking updated.', 'ok'); bk.status = sel.value;
    };
    td.appendChild(sel); tr.appendChild(td); $('bookings').appendChild(tr);
  });
}
load();
