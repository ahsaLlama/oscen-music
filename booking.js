// =====================================================================
// js/booking.js: the booking page, connected to Supabase.
// Flow: check login -> load lessons + tutors -> student picks lesson, tutor,
// day and hour -> we save a "pending" booking -> send them to pay (Stripe).
// Needs: supabase CDN, supabaseClient.js, nav.js (all loaded before this).
// Also needs 002_booking_slots.sql run in Supabase (taken_slots + no-double-book rule).
// =====================================================================
const $ = id => document.getElementById(id);
const DAYS = 14;   // bookable window: the next 14 days (hours come from each tutor's availability)

let services = [], tutors = [], avail = [], user = null;   // avail = every tutor's weekly hours
let pick = { service: null, mode: 'home', tutorId: null, day: null, hour: null };
let taken = new Set();                               // start times (ms) already booked for the chosen tutor + day

// Prices are stored in pence; show them as pounds.
const money = p => '£' + (p / 100).toFixed(p % 100 ? 2 : 0);
function say(text, kind) { const m = $('formMessage'); m.textContent = text; m.className = 'msg ' + (kind || ''); }

// The date for the nth bookable day (tomorrow = 0), at midnight local time.
function dayDate(i) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i + 1); return d; }
function startsAt() { const d = dayDate(pick.day); d.setHours(pick.hour); return d; }

async function init() {
  // 1. Must be logged in. "next" tells login.html to bring them back here.
  const { data: { session } } = await db.auth.getSession();
  if (!session) { window.location.href = 'login.html?next=booking.html'; return; }
  user = session.user;

  // 2. Load lessons and tutors. RLS lets any logged-in user read both.
  const [s, t, a] = await Promise.all([
    db.from('services').select('*').order('id'),
    db.from('profiles').select('id, full_name').eq('role', 'tutor'),
    db.from('availability').select('tutor_id, weekday, start_hour, end_hour')
  ]);
  if (s.error || t.error || a.error) { say('Could not load lessons. Please refresh the page.', 'err'); return; }
  services = s.data; tutors = t.data; avail = a.data;

  // 3. Pre-fill from the homepage panel (booking.html?lesson=Theory&mode=online).
  const q = new URLSearchParams(window.location.search);
  pick.service = services.find(x => x.name === q.get('lesson')) || services[0];
  if (q.get('mode') === 'online') pick.mode = 'online';
  if (tutors.length) pick.tutorId = tutors[0].id;

  drawLessons(); drawTutors(); drawDays(); refresh();
}

function drawLessons() {
  const sel = $('lesson');
  services.forEach(s => { const o = document.createElement('option'); o.value = s.id; o.textContent = s.name; sel.appendChild(o); });
  sel.value = pick.service.id;
  sel.onchange = () => { pick.service = services.find(x => x.id == sel.value); refresh(); };
  document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = () => { pick.mode = r.value; refresh(); });
}

function drawTutors() {
  const box = $('tutors');
  if (!tutors.length) { box.textContent = 'No tutors are available yet. Please check back soon.'; return; }
  tutors.forEach(t => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tutor';
    const av = document.createElement('div'); av.className = 'av';
    av.textContent = t.full_name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const name = document.createElement('b'); name.textContent = t.full_name;   // textContent: names can't inject HTML
    b.append(av, name);
    b.setAttribute('aria-pressed', t.id === pick.tutorId);
    b.onclick = () => { pick.tutorId = t.id; pick.hour = null; [...box.children].forEach(c => c.setAttribute('aria-pressed', c === b)); loadSlots(); refresh(); };
    box.appendChild(b);
  });
}

function drawDays() {
  for (let i = 0; i < DAYS; i++) {
    const d = dayDate(i), b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.setAttribute('aria-pressed', 'false');
    const wk = document.createElement('b'); wk.textContent = d.toLocaleDateString('en-GB', { weekday: 'short' });
    b.append(wk, d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));
    b.onclick = () => { pick.day = i; pick.hour = null; [...$('days').children].forEach(c => c.setAttribute('aria-pressed', c === b)); loadSlots(); refresh(); };
    $('days').appendChild(b);
  }
}

// Ask the database which hours are taken for this tutor on this day, then draw the buttons.
async function loadSlots() {
  $('slots').innerHTML = '';
  if (pick.day === null || !pick.tutorId) return;
  const from = dayDate(pick.day), to = new Date(from); to.setDate(to.getDate() + 1);
  const { data, error } = await db.rpc('taken_slots', { p_tutor: pick.tutorId, p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) { say('Could not check availability. Please try again.', 'err'); return; }
  taken = new Set(data.map(iso => new Date(iso).getTime()));
  // Use the tutor's own hours for this weekday (set on their dashboard), not a fixed window.
  const win = avail.find(a => a.tutor_id === pick.tutorId && a.weekday === from.getDay());
  if (!win) { $('slots').textContent = 'This tutor is not available on this day. Please choose another day.'; return; }
  for (let h = win.start_hour; h < win.end_hour; h++) {
    const slot = new Date(from); slot.setHours(h);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'slot'; b.textContent = h + ':00';
    b.disabled = taken.has(slot.getTime());       // greyed out and struck through if already booked
    b.setAttribute('aria-pressed', 'false');
    b.onclick = () => { pick.hour = h; [...$('slots').children].forEach(c => c.setAttribute('aria-pressed', c === b)); refresh(); };
    $('slots').appendChild(b);
  }
}

// Update the mode buttons, price and summary card to match the current choices.
function refresh() {
  if (!pick.service) return;
  const s = pick.service, noOnline = s.price_online_pence == null;
  document.querySelector('#onl input').disabled = noOnline;            // no online price = no online option
  if (noOnline && pick.mode === 'online') { pick.mode = 'home'; document.querySelector('input[value=home]').checked = true; }
  $('modeNote').textContent = noOnline ? s.name + ' lessons are currently at-home only.' : '';
  const price = pick.mode === 'online' ? s.price_online_pence : s.price_in_person_pence;
  const tutor = tutors.find(t => t.id === pick.tutorId);
  const ready = pick.day !== null && pick.hour !== null && tutor;

  $('sL').textContent = s.name;
  $('sM').textContent = pick.mode === 'online' ? 'Online video call' : 'At my home';
  $('sT').textContent = tutor ? tutor.full_name : 'No tutor available';
  $('sP').textContent = money(price);
  $('sW').textContent = ready ? startsAt().toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : 'Choose a time';
  $('pay').disabled = !ready;
  $('pay').textContent = ready ? 'Pay ' + money(price) + ' and confirm' : 'Pay and confirm';
  $('payNote').textContent = ready ? '' : 'Choose a time to continue.';
}

// Save the booking as "pending", then hand over to payment.
$('pay').onclick = async () => {
  $('pay').disabled = true; say('Holding your slot...');
  const { data, error } = await db.from('bookings').insert({
    student_id: user.id, tutor_id: pick.tutorId, service_id: pick.service.id,
    starts_at: startsAt().toISOString(), mode: pick.mode === 'online' ? 'online' : 'in_person', status: 'pending'
  }).select('id').single();

  if (error) {
    // 23505 = the unique rule from 002_booking_slots.sql: someone got there first.
    say(error.code === '23505' ? 'Sorry, that time was just taken. Please choose another.' : error.code === 'P0001' ? 'That time is no longer available. Please choose another.' : 'Could not save your booking. Please try again.', 'err');
    pick.hour = null; await loadSlots(); refresh(); return;
  }

  // Ask the server for a Stripe Checkout link. This edge function is the next piece to build.
  const pay = await db.functions.invoke('create-checkout', { body: { booking_id: data.id } });
  if (pay.data && pay.data.url) { window.location.href = pay.data.url; return; }
  console.error(pay.error || pay.data);
  say('Your slot is held for 30 minutes, but we could not start payment. Please try again.', 'err');
  $('pay').disabled = false;
};

init();
