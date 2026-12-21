// =====================================================================
// js/mybookings.js: the student's list of lessons.
// RLS in schema.sql already limits bookings to the logged-in student, so even
// without the .eq() filter below they could not see anyone else's.
// =====================================================================
const $ = id => document.getElementById(id);
const money = p => '£' + (p / 100).toFixed(p % 100 ? 2 : 0);

async function load() {
  // Only students (and admins) belong here; everyone else goes to login.
  const role = await requireRole(['student', 'admin']);
  if (!role) return;
  const { data: { session } } = await db.auth.getSession();

  // One query pulls the booking plus the lesson name/prices and the tutor's name.
  const { data, error } = await db.from('bookings')
    .select('id, starts_at, mode, status, services(name, price_in_person_pence, price_online_pence), tutor:profiles!tutor_id(full_name)')
    .eq('student_id', session.user.id)
    .order('starts_at');
  if (error) { console.error(error); $('formMessage').textContent = 'Could not load your bookings. Please refresh.'; $('formMessage').className = 'msg err'; return; }

  $('upcoming').innerHTML = ''; $('past').innerHTML = '';
  const now = Date.now();
  const upcoming = data.filter(b => new Date(b.starts_at) >= now && ['pending', 'paid'].includes(b.status));
  const past = data.filter(b => !upcoming.includes(b)).reverse();   // newest first

  draw($('upcoming'), upcoming, true);
  draw($('past'), past, false);
}

function draw(box, list, canCancel) {
  if (!list.length) {
    const p = document.createElement('p'); p.className = 'empty';
    if (canCancel) { p.append('Nothing booked yet. '); const a = document.createElement('a'); a.href = 'booking.html'; a.textContent = 'Book a lesson'; p.append(a); }
    else p.textContent = 'No past lessons yet.';
    box.appendChild(p); return;
  }
  list.forEach(b => {
    const item = document.createElement('div'); item.className = 'item';
    const left = document.createElement('div');
    const title = document.createElement('b'); title.textContent = b.services.name + ' with ' + b.tutor.full_name;  // textContent: no HTML injection
    const when = document.createElement('div'); when.className = 'when';
    when.textContent = new Date(b.starts_at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
      + ' · ' + (b.mode === 'online' ? 'Online' : 'At your home');
    left.append(title, when);

    const right = document.createElement('div'); right.style.textAlign = 'right';
    const price = document.createElement('div'); price.className = 'price';
    price.textContent = money(b.mode === 'online' ? b.services.price_online_pence : b.services.price_in_person_pence);
    // Status is shown as words, never colour alone.
    const badge = document.createElement('span'); badge.className = 'badge ' + b.status;
    badge.textContent = { pending: 'Awaiting payment', paid: 'Paid', cancelled: 'Cancelled', completed: 'Completed' }[b.status];
    right.append(price, badge);
    item.append(left, right);

    // Unpaid bookings can be cancelled here; paid ones need the tutor (refunds go through Stripe).
    if (canCancel) {
      const note = document.createElement('div');
      if (b.status === 'pending') {
        const btn = document.createElement('button'); btn.className = 'link'; btn.textContent = 'Cancel booking';
        btn.onclick = async () => {
          if (!confirm('Cancel this booking?')) return;
          const { error } = await db.rpc('cancel_my_booking', { p_id: b.id });
          if (error) { alert('Could not cancel. Please try again.'); return; }
          load();                                   // redraw the lists
        };
        note.appendChild(btn);
      } else { note.className = 'when'; note.textContent = 'To change or cancel a paid lesson, contact your tutor.'; }
      item.appendChild(note);
    }
    box.appendChild(item);
  });
}
load();
