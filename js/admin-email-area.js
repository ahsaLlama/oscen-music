// =====================================================================
// js/admin-email-area.js: Admin page tools for (1) the look of booking emails and
// (2) the home-lesson map area. Loaded AFTER admin.js and admin-content.js, which define
// $, say, el and toPounds. Both tools are protected by the database and server functions.
// =====================================================================
const EM_FIELDS = {   // form box id -> column in the email_settings table
  emBrand: 'brand_name', emHeader: 'header_text', emPrimary: 'primary_color', emAccent: 'accent_color', emBg: 'background_color',
  emButton: 'button_text', emReply: 'reply_to', emIntroC: 'intro_confirm', emIntroR: 'intro_reminder',
  emSignoff: 'signoff', emFooter: 'footer_text', emSubjC: 'subject_confirm', emSubjR: 'subject_reminder'
};
let emLogoUrl = null;

(async () => {
  if (!(await requireRole(['admin']))) return;
  loadEmailSettings(); loadAreaInfo();
})();

// ------------------------------------------------------------------ BOOKING EMAILS
async function loadEmailSettings() {
  const { data, error } = await db.from('email_settings').select('*').eq('id', 1).maybeSingle();
  if (error || !data) { console.error(error); say('Could not load the email design. Have you run 010_emails_and_area.sql?', 'err'); return; }
  Object.entries(EM_FIELDS).forEach(([id, col]) => { $(id).value = data[col] || ''; });
  emLogoUrl = data.logo_url; $('emLogoNote').textContent = emLogoUrl ? 'A logo is set. Choose a new file to replace it.' : 'No logo yet.';
}

function collectEmail() {
  const s = { logo_url: emLogoUrl };
  Object.entries(EM_FIELDS).forEach(([id, col]) => { s[col] = $(id).value.trim() || null; });
  ['brand_name', 'header_text', 'button_text', 'intro_confirm', 'intro_reminder', 'signoff', 'footer_text', 'subject_confirm', 'subject_reminder']
    .forEach(c => { if (s[c] === null) delete s[c]; });         // blank means "use the default"
  return s;
}

// Upload a logo if one was chosen, and remember its public address.
async function uploadLogo() {
  const file = $('emLogo').files[0];
  if (!file) return true;
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png' }[file.type];
  if (!ext) { say('The logo must be a JPG or PNG.', 'err'); return false; }
  if (file.size > 1024 * 1024) { say('The logo must be under 1 MB.', 'err'); return false; }
  const path = crypto.randomUUID() + '.' + ext;
  const up = await db.storage.from('email-assets').upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) { console.error(up.error); say('Could not upload the logo. Run 010b_email_logo_storage.sql first.', 'err'); return false; }
  emLogoUrl = db.storage.from('email-assets').getPublicUrl(path).data.publicUrl;
  $('emLogo').value = ''; $('emLogoNote').textContent = 'Logo uploaded.';
  return true;
}

$('emSave').onclick = async () => {
  if (!(await uploadLogo())) return;
  const { error } = await db.from('email_settings').update(collectEmail()).eq('id', 1);
  if (error) { console.error(error); return say('Could not save. Colours must be valid, and you must be an admin.', 'err'); }
  say('Email design saved. New emails will use it.', 'ok');
};

$('emPreview').onclick = async () => {
  if (!(await uploadLogo())) return;
  const { data, error } = await db.functions.invoke('notify', { body: { action: 'preview', settings: collectEmail() } });
  if (error || !data || !data.html) { console.error(error || data); return say('Could not build the preview. Is the notify function deployed?', 'err'); }
  const frame = $('emailPreview'); frame.hidden = false; frame.srcdoc = data.html;   // sandboxed: the preview cannot run scripts
  frame.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};

$('emTest').onclick = async () => {
  say('Sending a test email to your admin address...', '');
  const { data, error } = await db.functions.invoke('notify', { body: { action: 'test' } });
  if (error || !data || !data.ok) { console.error(error || data); return say('The test email failed: ' + ((data && data.error) || 'check RESEND_API_KEY and EMAIL_FROM, and the function logs.'), 'err'); }
  say('Test email sent. Check your inbox (and spam).', 'ok');
};

// ------------------------------------------------------------------ HOME-LESSON AREA
async function loadAreaInfo() {
  const { data } = await db.from('site_settings').select('value, updated_at').eq('key', 'service_area').maybeSingle();
  if (data && data.value) {
    $('areaNote').textContent = 'Current area: within ' + data.value.minutes + ' minutes\' drive, generated ' + new Date(data.updated_at).toLocaleDateString('en-GB') + '. Generate again to change it.';
    $('arMinutes').value = data.value.minutes;
  } else {
    $('areaNote').textContent = 'No drive-time area generated yet, so the homepage shows an approximate 15-mile circle around Wakefield. Click Generate area for the exact drive-time shape.';
  }
}

$('genArea').onclick = async () => {
  const body = { minutes: Number($('arMinutes').value), lat: Number($('arLat').value), lng: Number($('arLng').value) };
  say('Working out the drive-time area...', '');
  const { data, error } = await db.functions.invoke('service-area', { body });
  if (error || !data || !data.ok) { console.error(error || data); return say('Could not generate the area: ' + ((data && data.error) || 'is the service-area function deployed, and ORS_API_KEY set?'), 'err'); }
  say('Done. The homepage map now shows the ' + body.minutes + '-minute drive area.', 'ok'); loadAreaInfo();
};
