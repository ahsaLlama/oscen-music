// =====================================================================
// js/auth.js: signup, login and password-reset logic.
// Loaded on both signup.html and login.html; each block below only runs if
// its form exists on the current page.
// Needs: supabase CDN script + supabaseClient.js loaded first.
// =====================================================================

// Show a message under the form. textContent (not innerHTML) is deliberate: it
// treats text as plain text, so a message can't inject HTML/scripts into the page.
function showMessage(text, isError) {
  const box = document.getElementById("formMessage");
  box.textContent = text;
  box.className = isError ? "msg err" : "msg ok";
}

// ---------------- SIGNUP ----------------
const signupForm = document.getElementById("signupForm");
if (signupForm) {
  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault(); // stop the browser reloading the page
    const fullName = document.getElementById("fullName").value.trim();
    const email    = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    const button   = signupForm.querySelector("button[type=submit]");

    // Catch the most common setup mistake first: keys still set to the placeholders.
    if (SUPABASE_URL.includes("YOUR-PROJECT-ID") || SUPABASE_ANON_KEY.includes("YOUR-")) {
      return showMessage("Setup needed: add your Supabase URL and key to js/supabaseClient.js.", true);
    }
    if (!fullName || !email) return showMessage("Please enter your name and email.", true);
    if (password.length < 8) return showMessage("Password must be at least 8 characters.", true);

    button.disabled = true; showMessage("Creating your account...", false);
    try {
      const { data, error } = await db.auth.signUp({
        email, password,
        options: {
          data: { full_name: fullName },                    // the trigger in schema.sql copies this into profiles
          emailRedirectTo: window.location.origin + "/login.html"  // where the confirmation link sends them
        }
      });
      if (error) {
        console.error("Signup error:", error);              // full detail in the browser console (F12)
        return showMessage(error.message, true);            // shows Supabase's real reason, e.g. "email rate limit exceeded"
      }
      // If email confirmation is OFF, Supabase logs them in straight away and returns a session.
      if (data.session) { window.location.href = "mybookings.html"; return; }
      // If it is ON, they must click the emailed link first.
      showMessage("Account created. Check your email (and spam) to confirm it, then log in.", false);
      signupForm.reset();
    } catch (err) {
      console.error("Signup crashed:", err);
      showMessage("Could not reach Supabase. Check your URL and key in js/supabaseClient.js.", true);
    } finally {
      button.disabled = false;
    }
  });
}

// ---------------- LOGIN ----------------
const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email    = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    const { data, error } = await db.auth.signInWithPassword({ email, password });
    // Vague on purpose: never reveal whether the email or the password was wrong.
    if (error) return showMessage("Email or password is incorrect.", true);

    // Send people to the page that suits their role.
    const { data: profile } = await db.from("profiles").select("role").eq("id", data.user.id).single();
    const destination = { admin: "admin.html", tutor: "tutordashboard.html", student: "mybookings.html" };
    const next = new URLSearchParams(window.location.search).get("next");
    // Only allow simple local page names like "booking.html" so nobody can send users to another site.
    const safeNext = next && /^[a-z]+\.html$/.test(next) ? next : null;
    window.location.href = safeNext || destination[profile?.role] || "index.html";
  });
}

// ---------------- FORGOT PASSWORD ----------------
const forgotLink = document.getElementById("forgotLink");
if (forgotLink) {
  forgotLink.addEventListener("click", async (e) => {
    e.preventDefault();
    const email = document.getElementById("email").value.trim();
    if (!email) return showMessage("Enter your email above first.", true);
    // Supabase emails a link to reset-password.html (add that URL under Auth > URL Configuration).
    await db.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + "/reset-password.html" });
    // Same message whether or not the email exists, so nobody can probe for accounts.
    showMessage("If that email has an account, a reset link is on its way.", false);
  });
}

// ---------------- SHOW / HIDE PASSWORD ----------------
const showPw = document.getElementById("showPw");
if (showPw) {
  showPw.addEventListener("click", () => {
    const field = document.getElementById("password");
    const hidden = field.type === "password";
    field.type = hidden ? "text" : "password";      // swap between dots and plain text
    showPw.textContent = hidden ? "Hide" : "Show";
    showPw.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
  });
}
