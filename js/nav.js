// =====================================================================
// js/nav.js: makes the navbar react to who is logged in. Runs on every page.
//   1. asks Supabase whether someone is logged in
//   2. looks up their ROLE in the profiles table
//   3. shows the right tabs and turns "Login" into "Logout"
// It also provides requireRole(), which private pages call to bounce out
// people who shouldn't be there.
// REMEMBER: this is convenience only. Real protection is the RLS policies in
// schema.sql; a determined visitor can edit this file in their browser.
// =====================================================================

// Fetch the current user's role, or null if logged out.
async function getCurrentRole() {
  // getSession() reads the saved login from the browser (no network call needed).
  const { data: { session } } = await db.auth.getSession();
  if (!session) return null;

  // .single() = expect exactly one row. RLS guarantees we can only read our own profile.
  const { data: profile, error } = await db
    .from("profiles").select("role").eq("id", session.user.id).single();

  if (error) { console.error("Could not load profile:", error.message); return null; }
  return profile.role; // "student" | "tutor" | "admin"
}

// Show/hide nav items. Element ids come from your existing index.html.
async function updateNav() {
  const role = await getCurrentRole();
  const loggedIn = role !== null;

  const show = (id, visible) => {
    const el = document.getElementById(id);
    if (el) el.style.display = visible ? "" : "none"; // "" restores the CSS default
  };

  show("signupLink", !loggedIn);                                  // only logged-out visitors need Signup
  show("myBookingsTab", role === "student" || role === "admin");
  show("tutorTab", role === "tutor" || role === "admin");

  // Your navbar has no Admin link yet, so we add one on the fly for admins only.
  if (role === "admin" && !document.getElementById("adminTab")) {
    const a = document.createElement("a");
    a.href = "admin.html"; a.id = "adminTab"; a.textContent = "Admin";
    document.querySelector(".navbar").appendChild(a);
  }

  // The same link acts as Login or Logout depending on state.
  const authLink = document.getElementById("authLink");
  if (authLink) {
    if (loggedIn) {
      authLink.textContent = "Logout";
      authLink.href = "#"; // stop it navigating to login.html
      authLink.onclick = async (e) => {
        e.preventDefault();
        await db.auth.signOut();          // clears the saved session
        window.location.href = "index.html";
      };
    } else {
      authLink.textContent = "Login";
      authLink.href = "login.html";
    }
  }
}

// Called at the top of private pages, e.g. requireRole(["tutor","admin"]).
// Sends anyone not on the allowed list to the login page.
async function requireRole(allowedRoles) {
  const role = await getCurrentRole();
  if (!role || !allowedRoles.includes(role)) {
    window.location.href = "login.html";
    return null;
  }
  return role;
}

// Run when the page loads, and again whenever login state changes (e.g. in another tab).
document.addEventListener("DOMContentLoaded", updateNav);
db.auth.onAuthStateChange(() => updateNav());
