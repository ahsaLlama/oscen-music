// =====================================================================
// create-checkout: runs on Supabase's servers (Deno), NOT in the browser.
// The browser sends only a booking id. WE work out the price from the database,
// so a student can never pay less by editing the page.
// Secrets needed (supabase secrets set ...): STRIPE_SECRET_KEY, SITE_URL
// (SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically.)
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// CORS headers let your website (a different address) call this function.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });   // browser's pre-flight check
  try {
    // 1. Who is calling? Check the login token the browser sent.
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Not logged in" }, 401);

    // 2. Load the booking with the all-access key, then check it belongs to this user.
    const { booking_id } = await req.json();
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: b } = await admin.from("bookings")
      .select("id, student_id, starts_at, mode, status, services(name, price_in_person_pence, price_online_pence)")
      .eq("id", booking_id).single();
    if (!b || b.student_id !== user.id) return json({ error: "Booking not found" }, 404);
    if (b.status !== "pending") return json({ error: "This booking is not awaiting payment" }, 400);

    // 3. The price comes from the database, never from the browser.
    const svc = b.services as any;
    const amount = b.mode === "online" ? svc.price_online_pence : svc.price_in_person_pence;
    if (!amount) return json({ error: "No price for this lesson" }, 400);

    // 4. Ask Stripe for a Checkout page. (Plain fetch: no library needed.)
    const site = Deno.env.get("SITE_URL")!;                                  // e.g. https://oscenmusic.co.uk
    const when = new Date(b.starts_at).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "full", timeStyle: "short" });
    const form = new URLSearchParams({
      mode: "payment",
      success_url: `${site}/success.html`,
      cancel_url: `${site}/cancel.html`,
      customer_email: user.email ?? "",
      client_reference_id: b.id,
      "metadata[booking_id]": b.id,                                          // the webhook reads this to know WHICH booking was paid
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "gbp",
      "line_items[0][price_data][unit_amount]": String(amount),
      "line_items[0][price_data][product_data][name]": `${svc.name} lesson (${b.mode === "online" ? "online" : "at home"})`,
      "line_items[0][price_data][product_data][description]": when,
      expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),           // Stripe's minimum is 30 minutes
    });
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const session = await res.json();
    if (!res.ok) { console.error("Stripe error", session); return json({ error: "Could not start payment" }, 502); }

    await admin.from("bookings").update({ stripe_session_id: session.id }).eq("id", b.id);
    return json({ url: session.url });                                       // the browser redirects here
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong" }, 500);
  }
});
