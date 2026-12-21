// =====================================================================
// cancel-lesson: lets a TUTOR (or an admin) cancel one lesson.
// - Paid lesson: refunds THAT lesson's price (its share of a pack, or the full price of
//   a single lesson) through Stripe first, and only then marks it cancelled.
//   A free pack lesson has price 0, so there is nothing to refund.
// - Unpaid lesson: just cancels it (an unpaid pack is cancelled as a whole).
// Deploy in the dashboard as "cancel-lesson" with Verify JWT ON. Uses STRIPE_SECRET_KEY.
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const stripe = (path: string, init: RequestInit = {}) =>
  fetch("https://api.stripe.com/v1" + path, { ...init, headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`, ...(init.headers ?? {}) } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ ok: false, error: "Not logged in" }, 401);

    const { booking_id, reason } = await req.json();
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Load the lesson; a pack lesson takes its Stripe session from the pack row.
    const { data: b } = await admin.from("bookings")
      .select("id, tutor_id, status, stripe_session_id, price_pence, group_id, booking_groups(stripe_session_id)")
      .eq("id", booking_id).single();
    if (!b) return json({ ok: false, error: "Booking not found" }, 404);
    const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
    if (b.tutor_id !== user.id && me?.role !== "admin") return json({ ok: false, error: "Not allowed" }, 403);
    if (!["pending", "paid"].includes(b.status)) return json({ ok: false, error: "This lesson can no longer be cancelled" }, 400);
    const sessionId = b.stripe_session_id ?? (b.booking_groups as any)?.stripe_session_id;

    let refunded = false;
    if (b.status === "paid" && b.price_pence > 0) {
      const s = await (await stripe(`/checkout/sessions/${sessionId}`)).json();
      if (!s.payment_intent) return json({ ok: false, error: "Could not find the payment to refund" }, 502);
      const r = await stripe("/refunds", {
        method: "POST",
        // Idempotency key: clicking twice can never refund the same lesson twice.
        headers: { "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `refund-${b.id}` },
        body: new URLSearchParams({ payment_intent: s.payment_intent, amount: String(b.price_pence), reason: "requested_by_customer", "metadata[booking_id]": b.id }),
      });
      if (!r.ok) { console.error("Refund failed", await r.text()); return json({ ok: false, error: "Refund failed, lesson not cancelled" }, 502); }
      refunded = true;
    } else if (b.status === "pending" && sessionId) {
      await stripe(`/checkout/sessions/${sessionId}/expire`, { method: "POST" });   // close the open payment page; errors ignored
    }

    const patch = { status: "cancelled", cancelled_by: user.id, cancel_reason: (reason || "").toString().slice(0, 300) || null };
    if (b.status === "pending" && b.group_id) {
      // An unpaid pack can't be part-paid, so the whole pack is cancelled together.
      await admin.from("bookings").update(patch).eq("group_id", b.group_id).eq("status", "pending");
      await admin.from("booking_groups").update({ status: "cancelled" }).eq("id", b.group_id);
    } else {
      await admin.from("bookings").update(patch).eq("id", b.id);
    }
    return json({ ok: true, refunded, amount: refunded ? b.price_pence : 0 });
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: "Something went wrong" }, 500);
  }
});
