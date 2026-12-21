// =====================================================================
// stripe-webhook: Stripe calls THIS (not the browser) when a payment happens.
// That is why bookings are marked paid here: a student can't fake it.
// Deploy with:  supabase functions deploy stripe-webhook --no-verify-jwt
// (--no-verify-jwt because Stripe has no Supabase login; we verify Stripe's signature instead.)
// Secrets needed: STRIPE_WEBHOOK_SECRET (starts whsec_)
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Stripe signs every message. We recompute the signature and compare, so only
// real Stripe messages are accepted. Header format: "t=timestamp,v1=signature".
async function validSignature(body: string, header: string, secret: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;     // reject messages older than 5 minutes (replay protection)
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${body}`));
  const expected = [...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, "0")).join("");
  if (expected.length !== parts.v1.length) return false;
  let diff = 0; for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);   // constant-time compare
  return diff === 0;
}

// Tell the "notify" function to send the confirmation emails. A failure here must never
// make Stripe retry the payment message, so errors are only logged.
async function notify(payload: Record<string, string>) {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-notify-secret": Deno.env.get("NOTIFY_SECRET") ?? "" },
      body: JSON.stringify(payload),
    });
  } catch (e) { console.error("notify failed", e); }
}

Deno.serve(async (req) => {
  const body = await req.text();                                             // must be the raw text for the signature to match
  if (!(await validSignature(body, req.headers.get("stripe-signature") ?? "", Deno.env.get("STRIPE_WEBHOOK_SECRET")!))) {
    return new Response("Bad signature", { status: 400 });
  }
  const event = JSON.parse(body);
  const session = event.data.object;
  const bookingId = session.metadata?.booking_id;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  if (bookingId && event.type === "checkout.session.completed" && session.payment_status === "paid") {
    // Only flips a still-pending booking, so replays of the same event do nothing.
    const { data } = await admin.from("bookings").update({ status: "paid" }).eq("id", bookingId).eq("status", "pending").select("id");
    if (!data?.length) console.error("Paid but booking was not pending (already cancelled?). Refund may be needed:", bookingId);
    else await notify({ action: "booking_confirmed", booking_id: bookingId });
  }
  if (bookingId && event.type === "checkout.session.expired") {
    // The student never paid: free the slot straight away.
    await admin.from("bookings").update({ status: "cancelled" }).eq("id", bookingId).eq("status", "pending");
  }
  // Weekly packs: one payment covers every lesson in the pack.
  const groupId = session.metadata?.group_id;
  if (groupId && event.type === "checkout.session.completed" && session.payment_status === "paid") {
    await admin.from("booking_groups").update({ status: "paid" }).eq("id", groupId).eq("status", "pending");
    const { data } = await admin.from("bookings").update({ status: "paid" }).eq("group_id", groupId).eq("status", "pending").select("id");
    if (!data?.length) console.error("Pack paid but its lessons were not pending (already cancelled?). Refund may be needed:", groupId);
    else await notify({ action: "booking_confirmed", group_id: groupId });
  }
  if (groupId && event.type === "checkout.session.expired") {
    await admin.from("bookings").update({ status: "cancelled" }).eq("group_id", groupId).eq("status", "pending");
    await admin.from("booking_groups").update({ status: "cancelled" }).eq("id", groupId).eq("status", "pending");
  }
  return new Response("ok", { status: 200 });                                // always answer 200 so Stripe stops retrying
});
