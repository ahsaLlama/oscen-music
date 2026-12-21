// =====================================================================
// js/supabaseClient.js: the ONE place the site connects to Supabase.
// Every other script uses the "db" variable created here, so if your keys
// change you edit this file only.
//
// LOAD ORDER matters. On every page, before your own scripts, include:
//   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
//   <script src="js/supabaseClient.js"></script>
// The first line downloads Supabase's library (it creates a global called
// "supabase"); this file then uses it.
// =====================================================================

// Find both values in Supabase > Project Settings > API.
const SUPABASE_URL = "https://bamgrwknikzuaskiqvqa.supabase.co";

// The "anon public" key is SAFE to publish: it only grants what your Row Level
// Security policies allow. NEVER put the "service_role" key or any Stripe
// secret key in a browser file; those would give anyone full access.
const SUPABASE_ANON_KEY = "sb_publishable_YH1HPAy72B8rVu6WM31MuA_Jp3k2Mcj";

// "db" is our shared connection (named db to avoid clashing with the library's global "supabase").
const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
