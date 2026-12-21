// =====================================================================
// js/tutor-editor.js: add, edit, hide and delete the tutor profiles shown on the homepage.
// One editor, used in TWO places: the Admin page, and the "Edit tutor profiles" panel
// that admins see on the homepage itself.
//   mountTutorEditor(containerElement, { onChange: function })   onChange runs after every save/delete
// Needs: supabaseClient.js (for db) and css/editor.css.
// Security: the page is a convenience only. The database allows nobody but an admin to write
// to tutor_bios or to the tutor-photos bucket, so a non-admin who runs this just gets errors.
// =====================================================================
function mountTutorEditor(root, opts) {
  const onChange = (opts && opts.onChange) || (() => {});
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const photoUrl = path => db.storage.from('tutor-photos').getPublicUrl(path).data.publicUrl;
  let editing = null;                                       // the profile being edited, or null when adding a new one

  root.innerHTML = ''; root.classList.add('te');
  const msg = el('p', '', 'te-msg'); msg.setAttribute('aria-live', 'polite');
  const say = (t, kind) => { msg.textContent = t; msg.className = 'te-msg ' + (kind || ''); };

  // ---- the form ----
  const field = (label, input, wide) => { const d = el('div', undefined, wide ? 'wide' : ''); const l = el('label', label); l.htmlFor = input.id; d.append(l, input); return d; };
  const name = el('input'); name.id = 'te-name'; name.type = 'text'; name.maxLength = 80;
  const skills = el('input'); skills.id = 'te-skills'; skills.type = 'text'; skills.placeholder = 'Piano Grade 8, Music theory, Bass';
  const desc = el('textarea'); desc.id = 'te-desc'; desc.rows = 5; desc.maxLength = 1200;
  const photo = el('input'); photo.id = 'te-photo'; photo.type = 'file'; photo.accept = 'image/jpeg,image/png,image/webp';
  const photoNote = el('p', '', 'te-hint');
  const order = el('input'); order.id = 'te-order'; order.type = 'number'; order.value = 0; order.step = 1;
  // Linking a profile to a tutor's login lets the booking page show this photo and these skills on their card.
  const account = el('select'); account.id = 'te-account'; const none = el('option', 'None'); none.value = ''; account.appendChild(none);
  db.rpc('admin_users').then(({ data }) => (data || []).filter(u => u.role === 'tutor').forEach(u => {
    const o = el('option', (u.full_name || u.email) + ' (' + u.email + ')'); o.value = u.id; account.appendChild(o);
  }));
  const active = el('input'); active.id = 'te-active'; active.type = 'checkbox'; active.checked = true;
  const activeLabel = el('label', undefined, 'te-check'); activeLabel.append(active, ' Show on the homepage');
  const save = el('button', 'Add tutor', 'te-btn'); save.type = 'button';
  const cancel = el('button', 'Cancel editing', 'te-btn te-ghost'); cancel.type = 'button'; cancel.hidden = true;

  const form = el('div', undefined, 'te-form');
  const photoField = field('Photo (JPG, PNG or WebP, under 2 MB)', photo); photoField.appendChild(photoNote);
  form.append(field('Name', name), field('Skills (separate with commas)', skills), field('Description', desc, true),
    photoField, field('Linked tutor login (shows this photo on the booking page)', account), field('Display order (lowest first)', order));
  const row = el('div', undefined, 'wide'); row.append(activeLabel); form.appendChild(row);
  const btns = el('div', undefined, 'wide te-btns'); btns.append(save, cancel); form.appendChild(btns);

  const list = el('div', undefined, 'te-list');
  root.append(msg, form, list);

  function reset() {
    editing = null; name.value = ''; skills.value = ''; desc.value = ''; photo.value = ''; photoNote.textContent = '';
    order.value = 0; account.value = ''; active.checked = true; save.textContent = 'Add tutor'; cancel.hidden = true;
  }
  cancel.onclick = reset;

  // ---- the list of existing profiles ----
  async function refresh() {
    const { data, error } = await db.from('tutor_bios').select('*').order('sort_order').order('created_at');
    list.innerHTML = '';
    if (error) { console.error(error); say('Could not load tutor profiles. Run 009_repair_tutor_profiles.sql in Supabase, and check you are logged in as an admin.', 'err'); return; }
    if (!data.length) list.appendChild(el('p', 'No tutor profiles yet. The homepage shows a default tutor section until you add one.', 'te-hint'));
    data.forEach(b => {
      const item = el('div', undefined, 'te-item' + (b.active ? '' : ' te-off'));
      const img = el('img', undefined, 'te-thumb'); img.alt = ''; if (b.photo_path) img.src = photoUrl(b.photo_path);
      const info = el('div', undefined, 'te-info');
      info.append(el('b', b.name + (b.active ? '' : ' (hidden)')), el('small', b.skills.join(', ') || 'No skills listed'));
      const actions = el('div', undefined, 'te-actions');

      const edit = el('button', 'Edit'); edit.type = 'button';
      edit.onclick = () => {
        editing = b; name.value = b.name; skills.value = b.skills.join(', '); desc.value = b.description; photo.value = '';
        order.value = b.sort_order; account.value = b.profile_id || ''; active.checked = b.active; photoNote.textContent = b.photo_path ? 'Leave empty to keep the current photo.' : '';
        save.textContent = 'Save changes'; cancel.hidden = false; say('Editing ' + b.name + '.', ''); name.scrollIntoView({ behavior: 'smooth', block: 'center' }); name.focus();
      };
      const vis = el('button', b.active ? 'Hide' : 'Show'); vis.type = 'button';
      vis.onclick = async () => { const { error: e } = await db.from('tutor_bios').update({ active: !b.active }).eq('id', b.id); if (e) return fail(e); await refresh(); onChange(); };
      const del = el('button', 'Delete', 'te-danger'); del.type = 'button';
      del.onclick = async () => {
        if (!confirm('Delete ' + b.name + '\'s profile? This cannot be undone.')) return;
        const { error: e } = await db.from('tutor_bios').delete().eq('id', b.id); if (e) return fail(e);
        if (b.photo_path) await db.storage.from('tutor-photos').remove([b.photo_path]);        // tidy up the image file too
        if (editing && editing.id === b.id) reset();
        say(b.name + ' deleted.', 'ok'); await refresh(); onChange();
      };
      actions.append(edit, vis, del); item.append(img, info, actions); list.appendChild(item);
    });
  }
  function fail(e) { console.error(e); say(e.code === '42501' || /row-level security/i.test(e.message || '') ? 'Only an admin can change tutor profiles. Log in with your admin account.' : 'Something went wrong: ' + (e.message || 'please try again.'), 'err'); }

  // ---- save (add or update) ----
  save.onclick = async () => {
    const n = name.value.trim();
    if (!n) return say('Enter the tutor\'s name.', 'err');
    const sk = skills.value.split(',').map(s => s.trim()).filter(Boolean);
    if (sk.length > 12 || sk.some(s => s.length > 40)) return say('Use up to 12 skills, each under 40 characters.', 'err');

    save.disabled = true; say('Saving...', '');
    let photo_path = editing ? editing.photo_path : null;
    const file = photo.files[0];
    if (file) {
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
      if (!ext) { save.disabled = false; return say('The photo must be a JPG, PNG or WebP image.', 'err'); }
      if (file.size > 2 * 1024 * 1024) { save.disabled = false; return say('The photo must be under 2 MB.', 'err'); }
      const path = crypto.randomUUID() + '.' + ext;                                         // random names mean files never overwrite each other
      const up = await db.storage.from('tutor-photos').upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) { console.error(up.error); save.disabled = false; return say('Could not upload the photo. Run 009b_tutor_photo_storage.sql (or create the tutor-photos bucket) and try again.', 'err'); }
      if (editing && editing.photo_path) await db.storage.from('tutor-photos').remove([editing.photo_path]);
      photo_path = path;
    }
    const row = { name: n, description: desc.value.trim(), skills: sk, photo_path, sort_order: parseInt(order.value, 10) || 0, profile_id: account.value || null, active: active.checked };
    const { error } = editing ? await db.from('tutor_bios').update(row).eq('id', editing.id) : await db.from('tutor_bios').insert(row);
    save.disabled = false;
    if (error) return fail(error);
    say(editing ? 'Profile updated.' : n + ' added. They now appear on the homepage.', 'ok');
    reset(); await refresh(); onChange();
  };

  refresh();
}
