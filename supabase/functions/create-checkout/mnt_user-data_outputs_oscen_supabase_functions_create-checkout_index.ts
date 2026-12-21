// =====================================================================
// create-checkout: runs on Supabase's servers, NOT in the browser.
// Handles TWO cases: a single lesson (booking_id) or a weekly pack (group_id).
// The browser sends only an id; WE read the price from the database, so nobody can pay less.
// Secrets: STRIPE_SECRET_KEY, SITE_URL (the Supabase keys are provided automatically).
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // 1. Who is calling?
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Not logged in" }, 401);

    const { booking_id, group_id } = await req.json();
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "full", timeStyle: "short" });

    // 2. Work out WHAT is being bought, its price, and a description. Price always comes from the database.
    let amount = 0, name = "", description = "", metaKey = "", metaVal = "";
    if (group_id) {
      const { data: g } = await admin.from("booking_groups").select("id, student_id, status, mode, lessons_paid, lessons_free, total_pence, services(name)").eq("id", group_id).single();
      if (!g || g.student_id !== user.id) return json({ error: "Pack not found" }, 404);
      if (g.status !== "pending") return json({ error: "This pack is not awaiting payment" }, 400);
      const { data: first } = await admin.from("bookings").select("starts_at").eq("group_id", g.id).order("starts_at").limit(1).single();
      amount = g.total_pence;
      name = `${g.lessons_paid} weekly ${(g.services as any).name} lessons` + (g.lessons_free ? ` + ${g.lessons_free} free` : "") + ` (${g.mode === "online" ? "online" : "at home"})`;
      description = `Weekly from ${fmt(first!.starts_at)}`;
      metaKey = "metadata[group_id]"; metaVal = g.id;
    } else {
      const { data: b } = await admin.from("bookings").select("id, student_id, starts_at, mode, status, price_pence, services(name)").eq("id", booking_id).single();
      if (!b || b.student_id !== user.id) return json({ error: "Booking not found" }, 404);
      if (b.status !== "pending") return json({ error: "This booking is not awaiting payment" }, 400);
      amount = b.price_pence;
      name = `${(b.services as any).name} lesson (${b.mode === "online" ? "online" : "at home"})`;
      description = fmt(b.starts_at);
      metaKey = "metadata[booking_id]"; metaVal = b.id;
    }
    if (amount == null || amount < 0) return json({ error: "No price for this lesson" }, 400);
    if (amount === 0) {
      // A 100% discount: there is nothing to charge, so skip Stripe and confirm straight away.
      if (group_id) {
        await admin.from("booking_groups").update({ status: "paid" }).eq("id", group_id);
        await admin.from("bookings").update({ status: "paid" }).eq("group_id", group_id).eq("status", "pending");
      } else {
        await admin.from("bookings").update({ status: "paid" }).eq("id", booking_id);
      }
      // Send the confirmation emails (errors are only logged; the booking is already confirmed).
      try {
        await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-notify-secret": Deno.env.get("NOTIFY_SECRET") ?? "" },
          body: JSON.stringify(group_id ? { action: "booking_confirmed", group_id } : { action: "booking_confirmed", booking_id }),
        });
      } catch (e) { console.error("notify failed", e); }
      return json({ url: `${Deno.env.get("SITE_URL")}/success.html` });
    }

    // 3. Ask Stripe for a Checkout page.
    const site = Deno.env.get("SITE_URL")!;
    const form = new URLSearchParams({
      mode: "payment",
      success_url: `${site}/success.html`,
      cancel_url: `${site}/cancel.html`,
      customer_email: user.email ?? "",
      client_reference_id: metaVal,
      [metaKey]: metaVal,                                                    // the webhook reads this to know WHAT was paid
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "gbp",
      "line_items[0][price_data][unit_amount]": String(amount),
      "line_items[0][price_data][product_data][name]": name,
      "line_items[0][price_data][product_data][description]": description,
      expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
    });
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const session = await res.json();
    if (!res.ok) { console.error("Stripe error", session); return json({ error: "Could not start payment" }, 502); }

    // 4. Remember the session so refunds and cancellations can find the payment later.
    if (group_id) await admin.from("booking_groups").update({ stripe_session_id: session.id }).eq("id", group_id);
    else await admin.from("bookings").update({ stripe_session_id: session.id }).eq("id", booking_id);
    return json({ url: session.url });
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong" }, 500);
  }
});
