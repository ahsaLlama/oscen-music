// =====================================================================
// js/reset.js: the page the "forgot password" email link lands on.
// Supabase puts a temporary recovery session in the link. The library detects it
// and fires a "PASSWORD_RECOVERY" event; only then do we show the form.
// =====================================================================
const $ = id => document.getElementById(id);
function say(text, kind) { const m = $('formMessage'); m.textContent = text; m.className = 'msg ' + (kind || ''); }
let recovered = false;

db.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { recovered = true; $('waiting').hidden = true; $('resetForm').hidden = false; }
});
// If the event never arrives, the link was invalid, already used, or expired.
setTimeout(() => { if (!recovered) $('waiting').textContent = 'This reset link is invalid or has expired. Go to the login page and choose "Forgot your password?" to get a new one.'; }, 3000);

$('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('password').value;
  if (pw.length < 8) return say('Password must be at least 8 characters.', 'err');
  if (pw !== $('confirm').value) return say('The two passwords do not match.', 'err');
  const { error } = await db.auth.updateUser({ password: pw });
  if (error) { console.error(error); return say(error.message, 'err'); }
  say('Password updated. Taking you to your account...', 'ok');
  setTimeout(() => window.location.href = 'index.html', 1500);
});
