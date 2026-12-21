// =====================================================================
// js/admin-content.js: admin tools for lesson prices, discount codes and the
// homepage tutor profiles. Loaded AFTER admin.js, which defines $, say and cell.
// Security: the page is only a convenience. The database enforces everything:
// only admins can write to services, discount_codes, tutor_bios or the photo bucket.
// =====================================================================
const toPence = v => Math.round(parseFloat(v) * 100);
const toPounds = p => (p / 100).toFixed(2);
const photoUrl = path => path ? db.storage.from('tutor-photos').getPublicUrl(path).data.publicUrl : null;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };

(async () => {
  if (!(await requireRole(['admin']))) return;
  loadPrices(); loadSpecialisms(); loadCodes();
  mountTutorEditor($('tutorEditor'));        // add / edit / delete tutor profiles (js/tutor-editor.js)
})();

// ------------------------------------------------------------------ LESSON PRICES
async function loadPrices() {
  const { data, error } = await db.from('services').select('*').order('id');
  if (error) { console.error(error); say('Could not load prices.', 'err'); return; }
  const box = $('pricesBox'); box.innerHTML = '';
  const head = el('div', undefined, 'prow head');
  head.append(el('span', 'Lesson'), el('span', 'At home (£ per hour)'), el('span', 'Online (£ per hour)'), el('span', ''));
  box.appendChild(head);

  data.forEach(s => {
    const row = el('div', undefined, 'prow');
    const home = el('input'); home.type = 'number'; home.min = '0.5'; home.step = '0.01'; home.value = toPounds(s.price_in_person_pence); home.setAttribute('aria-label', s.name + ' price at home in pounds');
    const online = el('input'); online.type = 'number'; online.min = '0.5'; online.step = '0.01'; online.placeholder = 'No online'; online.setAttribute('aria-label', s.name + ' online price in pounds');
    if (s.price_online_pence != null) online.value = toPounds(s.price_online_pence);
    const save = el('button', 'Save', 'btn');
    save.onclick = async () => {
      const a = toPence(home.value), b = online.value === '' ? null : toPence(online.value);
      if (!(a >= 50) || (b !== null && !(b >= 50))) return say('Prices must be at least £0.50.', 'err');
      const { error: e } = await db.from('services').update({ price_in_person_pence: a, price_online_pence: b }).eq('id', s.id);
      if (e) { console.error(e); return say('Could not save the price.', 'err'); }
      say(s.name + ' prices saved. New bookings will use them.', 'ok');
    };
    row.append(el('span', s.name), home, online, save); box.appendChild(row);
  });
}

// ------------------------------------------------------------------ DISCOUNT CODES
function describeCode(c) {
  const parts = [c.percent_off ? c.percent_off + '% off' : '£' + toPounds(c.amount_off_pence) + ' off',
    { any: 'any purchase', single: 'single lessons only', pack: 'weekly packs only' }[c.applies_to],
    'used ' + c.uses + (c.max_uses ? ' of ' + c.max_uses : ' times')];
  if (c.valid_until) parts.push('expires ' + new Date(c.valid_until).toLocaleDateString('en-GB'));
  if (c.once_per_student) parts.push('one per student');
  return parts.join(' · ');
}

async function loadCodes() {
  const { data, error } = await db.rpc('admin_discount_codes');
  if (error) { console.error(error); say('Could not load discount codes. Have you run 008_admin_content.sql?', 'err'); return; }
  const box = $('codesBox'); box.innerHTML = '';
  if (!data.length) box.appendChild(el('p', 'No discount codes yet.', 'hint'));
  data.forEach(c => {
    const item = el('div', undefined, 'ritem' + (c.active ? '' : ' off'));
    const info = el('div', undefined, 'info'); info.append(el('b', c.code + (c.active ? '' : ' (disabled)')), el('small', describeCode(c)));
    const btns = el('div', undefined, 'btns');
    const toggle = el('button', c.active ? 'Disable' : 'Enable');
    toggle.onclick = async () => { await db.from('discount_codes').update({ active: !c.active }).eq('id', c.id); loadCodes(); };
    const del = el('button', 'Delete', 'danger');
    del.onclick = async () => { if (confirm('Delete code ' + c.code + '? Bookings that used it keep their price.')) { await db.from('discount_codes').delete().eq('id', c.id); loadCodes(); } };
    btns.append(toggle, del); item.append(info, btns); box.appendChild(item);
  });
}

$('addCode').onclick = async () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return say('A code needs 3 to 30 letters, numbers, - or _.', 'err');
  const val = parseFloat($('codeValue').value), percent = $('codeType').value === 'percent';
  if (!(val > 0)) return say('Enter a discount value.', 'err');
  if (percent && (val > 100 || !Number.isInteger(val))) return say('A percentage must be a whole number from 1 to 100.', 'err');
  const row = {
    code, applies_to: $('codeApplies').value, once_per_student: $('codeOnce').checked,
    max_uses: $('codeMax').value ? parseInt($('codeMax').value, 10) : null,
    valid_until: $('codeUntil').value ? new Date($('codeUntil').value + 'T23:59:59').toISOString() : null,
    percent_off: percent ? val : null, amount_off_pence: percent ? null : toPence(val)
  };
  const { error } = await db.from('discount_codes').insert(row);
  if (error) { console.error(error); return say(error.code === '23505' ? 'That code already exists.' : 'Could not create the code.', 'err'); }
  say('Code ' + code + ' created.', 'ok');
  ['codeInput', 'codeValue', 'codeUntil', 'codeMax'].forEach(id => $(id).value = ''); $('codeOnce').checked = false;
  loadCodes();
};


// ------------------------------------------------------------------ TUTOR SPECIALISMS
// Which lessons each tutor teaches. The booking page and the database both use this.
async function loadSpecialisms() {
  const [sv, us, ts] = await Promise.all([
    db.from('services').select('id, name').order('id'), db.rpc('admin_users'), db.from('tutor_services').select('tutor_id, service_id')
  ]);
  const box = $('specBox'); box.innerHTML = '';
  if (sv.error || us.error || ts.error) {
    console.error(sv.error || us.error || ts.error);
    // Show the problem right here (not only at the top of the page) so it can't be missed.
    const why = us.error ? 'The user list failed to load. Run 004_tutor_and_admin.sql.' : ts.error ? 'The specialisms table is missing. Run 011_tutor_specialisms.sql.' : 'The lessons failed to load.';
    box.appendChild(el('p', 'Could not load tutor specialisms. ' + why, 'hint err')); return;
  }
  const tutorsList = us.data.filter(u => u.role === 'tutor');
  if (!tutorsList.length) { box.appendChild(el('p', 'No tutor accounts yet. Make someone a tutor in Users and roles below, then tick their lessons here.', 'hint')); return; }

  tutorsList.forEach(t => {
    const row = el('div', undefined, 'ritem');
    const info = el('div', undefined, 'info'); info.append(el('b', t.full_name || t.email), el('small', t.email));
    const checks = el('div', undefined, 'specs'), boxes = [];
    sv.data.forEach(s => {
      const label = el('label', undefined, 'spec'), cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = ts.data.some(x => x.tutor_id === t.id && x.service_id === s.id);
      label.append(cb, ' ' + s.name); checks.appendChild(label); boxes.push([s.id, cb]);
    });
    const save = el('button', 'Save', 'btn'); save.style.width = 'auto';
    save.onclick = async () => {
      const on = boxes.filter(([, cb]) => cb.checked).map(([id]) => id), off = boxes.filter(([, cb]) => !cb.checked).map(([id]) => id);
      // Add the ticked lessons first, then remove the un-ticked ones, so a failure never leaves a tutor with nothing.
      if (on.length) { const r = await db.from('tutor_services').upsert(on.map(id => ({ tutor_id: t.id, service_id: id })), { onConflict: 'tutor_id,service_id' }); if (r.error) { console.error(r.error); return say('Could not save.', 'err'); } }
      if (off.length) { const r = await db.from('tutor_services').delete().eq('tutor_id', t.id).in('service_id', off); if (r.error) { console.error(r.error); return say('Could not save.', 'err'); } }
      say((t.full_name || t.email) + ' now teaches ' + (on.length ? 'the lessons you ticked.' : 'no lessons, so they will not appear for booking.'), 'ok');
    };
    row.append(info, checks, save); box.appendChild(row);
  });
}
