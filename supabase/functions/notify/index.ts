// =====================================================================
// notify: sends every Oscen email. One function, several jobs ("actions"):
//   booking_confirmed {booking_id | group_id}  sent right after payment (called by stripe-webhook)
//   reminders {}                               hourly (called by the scheduled job): pack lessons
//                                              within 7 days get an email with the Meet link
//   preview {settings}  and  test {}           used by the Admin page (admin login required)
// Deploy with Verify JWT OFF. It protects itself: server callers must send the secret
// header "x-notify-secret"; the Admin page sends the admin's login instead.
// Secrets: NOTIFY_SECRET, RESEND_API_KEY, EMAIL_FROM  e.g.  Oscen Music Lessons <lessons@yourdomain.co.uk>
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-notify-secret" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- helpers ----------
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));  // anything typed by a person is escaped
const hex = (c: unknown, fallback: string) => (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback);
const textOn = (bg: string) => { const n = parseInt(bg.slice(1), 16); return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? "#16343d" : "#ffffff"; };  // readable text on any colour
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const tpl = (t: string, v: Record<string, string>) => (t || "").replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? "");
const safeEq = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const b64 = (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ""; bytes.forEach((x) => (bin += String.fromCharCode(x))); return btoa(bin); };

const DEFAULTS: Record<string, any> = {
  brand_name: "Oscen Music Lessons", header_text: "Oscen Music Lessons", logo_url: null,
  primary_color: "#397a8f", accent_color: "#fec107", background_color: "#f5f9fa", button_text: "Join your lesson",
  intro_confirm: "Thank you for booking with us. Here are the details of your lesson.",
  intro_reminder: "Your lesson is coming up soon. Here are the details.",
  signoff: "See you soon,\nThe Oscen team", footer_text: "Questions? Just reply to this email.",
  subject_confirm: "Your {{service}} lesson is booked", subject_reminder: "Reminder: your {{service}} lesson on {{date}}", reply_to: null,
};
async function getSettings(override?: Record<string, any>) {
  const { data } = await admin.from("email_settings").select("*").eq("id", 1).maybeSingle();
  return { ...DEFAULTS, ...(data ?? {}), ...(override ?? {}) };
}

// ---------- the email design (the only place the look is defined) ----------
type Content = { heading: string; intro: string; rows: [string, string][]; list?: string[]; buttonUrl?: string; note?: string };
function render(s: Record<string, any>, c: Content) {
  const p = hex(s.primary_color, "#397a8f"), a = hex(s.accent_color, "#fec107"), bg = hex(s.background_color, "#f5f9fa");
  const logo = typeof s.logo_url === "string" && s.logo_url.startsWith("https://")
    ? `<img src="${esc(s.logo_url)}" alt="${esc(s.brand_name)}" height="40" style="display:block;border:0;height:40px;margin:0 0 8px">` : "";
  const rows = c.rows.map(([k, v]) => `<tr><td style="padding:8px 12px 8px 0;color:#5b7480;font-size:14px;width:110px;vertical-align:top">${esc(k)}</td><td style="padding:8px 0;color:#16343d;font-size:15px;font-weight:700">${esc(v)}</td></tr>`).join("");
  const list = c.list?.length ? `<p style="margin:20px 0 6px;font-weight:700;color:#16343d">Your lessons</p><ol style="margin:0;padding-left:20px;color:#16343d;font-size:14px;line-height:1.8">${c.list.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : "";
  const button = c.buttonUrl ? `<table role="presentation" style="margin:24px 0 8px"><tr><td style="background:${a};border-radius:8px"><a href="${esc(c.buttonUrl)}" style="display:inline-block;padding:14px 28px;color:${textOn(a)};font-weight:700;font-size:16px;text-decoration:none">${esc(s.button_text)}</a></td></tr></table><p style="margin:0;font-size:12px;color:#5b7480;word-break:break-all">${esc(c.buttonUrl)}</p>` : "";
  const note = c.note ? `<p style="margin:20px 0 0;font-size:14px;color:#16343d;background:${bg};border-radius:8px;padding:12px 14px">${esc(c.note)}</p>` : "";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:${bg};font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" style="max-width:600px;margin:0 auto;border-collapse:collapse">
<tr><td style="background:${p};padding:22px 28px;border-radius:12px 12px 0 0;color:${textOn(p)}">${logo}<span style="font-size:20px;font-weight:700">${esc(s.header_text)}</span></td></tr>
<tr><td style="background:#ffffff;padding:28px;border-radius:0 0 12px 12px">
<h1 style="margin:0 0 10px;font-size:24px;color:#16343d">${esc(c.heading)}</h1>
<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#16343d">${esc(c.intro)}</p>
<table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #d3e0e4;border-bottom:1px solid #d3e0e4">${rows}</table>
${list}${button}${note}
<p style="margin:26px 0 0;font-size:15px;line-height:1.6;color:#16343d">${esc(s.signoff).replace(/\n/g, "<br>")}</p>
</td></tr>
<tr><td style="padding:16px 8px;text-align:center;font-size:12px;color:#5b7480">${esc(s.footer_text)}</td></tr>
</table></body></html>`;
  const text = [c.heading, "", c.intro, "", ...c.rows.map(([k, v]) => `${k}: ${v}`), ...(c.list?.length ? ["", "Your lessons:", ...c.list.map((x, i) => `${i + 1}. ${x}`)] : []),
    ...(c.buttonUrl ? ["", `${s.button_text}: ${c.buttonUrl}`] : []), ...(c.note ? ["", c.note] : []), "", s.signoff, "", s.footer_text].join("\n");
  return { html, text };
}

// ---------- calendar file so the lesson drops into the person's calendar ----------
const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (t: string) => t.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
function makeIcs(events: { uid: string; start: string; summary: string; location: string }[]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Oscen//Lessons//EN", "METHOD:PUBLISH"];
  for (const e of events) {
    const end = new Date(new Date(e.start).getTime() + 3600000).toISOString();                 // lessons are one hour
    lines.push("BEGIN:VEVENT", `UID:${e.uid}@oscen`, `DTSTAMP:${icsDate(new Date().toISOString())}`, `DTSTART:${icsDate(e.start)}`, `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsText(e.summary)}`, `LOCATION:${icsText(e.location)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

// ---------- sending (Resend) ----------
async function sendMail(s: Record<string, any>, to: string, subject: string, c: Content, ics?: string) {
  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("EMAIL_FROM");
  if (!key || !from) throw new Error("Email is not set up: add RESEND_API_KEY and EMAIL_FROM in Edge Functions > Secrets");
  if (!to) throw new Error("No email address for this person");
  const { html, text } = render(s, c);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text, reply_to: s.reply_to || undefined,
      attachments: ics ? [{ filename: "lesson.ics", content: b64(ics), content_type: "text/calendar" }] : undefined }),
  });
  if (!res.ok) throw new Error("Resend: " + (await res.text()));
  await sleep(600);                                                                             // the free plan allows 2 emails a second
}

async function person(id: string) {
  const { data: p } = await admin.from("profiles").select("full_name").eq("id", id).single();
  const { data: u } = await admin.auth.admin.getUserById(id);
  return { name: p?.full_name || "there", email: u?.user?.email || "" };
}
async function meetLink(tutorId: string): Promise<string | null> {
  const { data } = await admin.from("tutor_meet_links").select("meet_link").eq("tutor_id", tutorId).maybeSingle();
  return data?.meet_link ?? null;
}

// ---------- single lesson: confirmation to student AND tutor ----------
async function confirmSingle(id: string, s: Record<string, any>) {
  // "Claim" the booking first: if two calls arrive at once, only one gets to send.
  const { data: claimed } = await admin.from("bookings").update({ confirmation_sent_at: new Date().toISOString() })
    .eq("id", id).eq("status", "paid").is("group_id", null).is("confirmation_sent_at", null)
    .select("id, starts_at, mode, tutor_id, student_id, services(name)");
  if (!claimed?.length) return { skipped: true };
  const b = claimed[0] as any;
  try {
    const [stu, tut] = await Promise.all([person(b.student_id), person(b.tutor_id)]);
    const online = b.mode === "online", link = online ? await meetLink(b.tutor_id) : null, service = b.services.name;
    const vars = { service, date: when(b.starts_at), tutor: tut.name, student: stu.name };
    const where = online ? "Online (Google Meet)" : "At the student's home";
    const ics = makeIcs([{ uid: b.id, start: b.starts_at, summary: `${service} lesson`, location: online ? link || "Online (Google Meet)" : "At the student's home" }]);
    const base = (other: [string, string]): [string, string][] => [["Lesson", service], ["When", when(b.starts_at)], ["Where", where], other];
    await sendMail(s, stu.email, tpl(s.subject_confirm, vars), { heading: "Your lesson is booked", intro: s.intro_confirm, rows: base(["Tutor", tut.name]),
      buttonUrl: link ?? undefined, note: online && !link ? "Your tutor will send you the Google Meet link before the lesson." : undefined }, ics);
    await sendMail(s, tut.email, `New booking: ${service} with ${stu.name}`, { heading: "New lesson booked", intro: "A student has booked a lesson with you.", rows: base(["Student", stu.name]),
      buttonUrl: link ?? undefined, note: online && !link ? "You have not added your Google Meet link yet. Add it on your Tutor Dashboard so students receive it." : undefined }, ics);
    return { sent: 2 };
  } catch (e) { await admin.from("bookings").update({ confirmation_sent_at: null }).eq("id", id); throw e; }   // let a retry happen
}

// ---------- weekly pack: one summary email now; each lesson gets its own link a week before ----------
async function confirmPack(gid: string, s: Record<string, any>) {
  const { data: claimed } = await admin.from("booking_groups").update({ confirmation_sent_at: new Date().toISOString() })
    .eq("id", gid).eq("status", "paid").is("confirmation_sent_at", null)
    .select("id, student_id, tutor_id, mode, lessons_paid, lessons_free, services(name)");
  if (!claimed?.length) return { skipped: true };
  const g = claimed[0] as any;
  try {
    const { data: lessons } = await admin.from("bookings").select("id, starts_at, price_pence").eq("group_id", gid).order("starts_at");
    const [stu, tut] = await Promise.all([person(g.student_id), person(g.tutor_id)]);
    const online = g.mode === "online", service = g.services.name, first = lessons![0].starts_at;
    const day = new Date(first).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long" });
    const time = new Date(first).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit" });
    const list = lessons!.map((l: any) => when(l.starts_at) + (l.price_pence === 0 ? " (free lesson)" : ""));
    const ics = makeIcs(lessons!.map((l: any) => ({ uid: l.id, start: l.starts_at, summary: `${service} lesson`, location: online ? "Online (Google Meet): link emailed a week before" : "At the student's home" })));
    const base = (other: [string, string]): [string, string][] => [["Lesson", `${service} weekly pack`],
      ["Lessons", `${g.lessons_paid}${g.lessons_free ? ` + ${g.lessons_free} free` : ""}`], ["Every", `${day} at ${time}`],
      ["Where", online ? "Online (Google Meet)" : "At the student's home"], other];
    const vars = { service, date: when(first), tutor: tut.name, student: stu.name };
    const note = online ? "We will email you the Google Meet link a week before each lesson." : undefined;
    await sendMail(s, stu.email, tpl(s.subject_confirm, vars), { heading: "Your weekly lessons are booked", intro: s.intro_confirm, rows: base(["Tutor", tut.name]), list, note }, ics);
    await sendMail(s, tut.email, `New weekly pack: ${service} with ${stu.name}`, { heading: "New weekly pack booked", intro: "A student has booked a weekly pack with you.", rows: base(["Student", stu.name]), list, note }, ics);
    return { sent: 2 };
  } catch (e) { await admin.from("booking_groups").update({ confirmation_sent_at: null }).eq("id", gid); throw e; }
}

// ---------- reminders: each paid pack lesson, once, when it comes within 7 days ----------
async function sendReminders(s: Record<string, any>) {
  const now = new Date(), horizon = new Date(now.getTime() + 7 * 86400000);
  const { data } = await admin.from("bookings").select("id, starts_at, mode, tutor_id, student_id, services(name)")
    .eq("status", "paid").not("group_id", "is", null).is("reminder_sent_at", null)
    .gt("starts_at", now.toISOString()).lte("starts_at", horizon.toISOString()).order("starts_at").limit(40);
  let sent = 0, failed = 0;
  for (const b of (data ?? []) as any[]) {
    const { data: claim } = await admin.from("bookings").update({ reminder_sent_at: new Date().toISOString() }).eq("id", b.id).is("reminder_sent_at", null).select("id");
    if (!claim?.length) continue;                                                              // another run already took it
    try {
      const [stu, tut] = await Promise.all([person(b.student_id), person(b.tutor_id)]);
      const online = b.mode === "online", link = online ? await meetLink(b.tutor_id) : null, service = b.services.name;
      const vars = { service, date: when(b.starts_at), tutor: tut.name, student: stu.name };
      const rows = (other: [string, string]): [string, string][] => [["Lesson", service], ["When", when(b.starts_at)], ["Where", online ? "Online (Google Meet)" : "At the student's home"], other];
      const note = online && !link ? "The Google Meet link is not available yet. Your tutor will be in touch." : undefined;
      await sendMail(s, stu.email, tpl(s.subject_reminder, vars), { heading: "Your lesson is coming up", intro: s.intro_reminder, rows: rows(["Tutor", tut.name]), buttonUrl: link ?? undefined, note });
      await sendMail(s, tut.email, `Reminder: ${service} with ${stu.name} on ${vars.date}`, { heading: "Lesson reminder", intro: s.intro_reminder, rows: rows(["Student", stu.name]), buttonUrl: link ?? undefined,
        note: online && !link ? "You have not added your Google Meet link yet. Add it on your Tutor Dashboard." : undefined });
      sent++;
    } catch (e) { console.error("Reminder failed", b.id, e); failed++; await admin.from("bookings").update({ reminder_sent_at: null }).eq("id", b.id); }
  }
  return { sent, failed };
}

// ---------- sample used by the Admin page preview and test email ----------
const sample = (s: Record<string, any>): Content => ({ heading: "Your lesson is booked", intro: s.intro_confirm,
  rows: [["Lesson", "Piano"], ["When", "Tuesday 12 January 2027 at 4:00 pm"], ["Where", "Online (Google Meet)"], ["Tutor", "Naomi Lama"]], buttonUrl: "https://meet.google.com/abc-defg-hij" });

// ---------- entry point ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const secret = Deno.env.get("NOTIFY_SECRET") ?? "";
    const internal = secret !== "" && safeEq(req.headers.get("x-notify-secret") ?? "", secret);
    let adminEmail = "";
    if (!internal) {
      // Not a server call: only a logged-in ADMIN may use preview/test.
      const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
      const { data: { user } } = await asUser.auth.getUser();
      if (!user) return json({ error: "Not allowed" }, 401);
      const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
      if (me?.role !== "admin" || !["preview", "test"].includes(body.action)) return json({ error: "Not allowed" }, 403);
      adminEmail = user.email ?? "";
    }
    const s = await getSettings(body.action === "preview" ? body.settings : undefined);
    if (body.action === "booking_confirmed") return json({ ok: true, ...(body.group_id ? await confirmPack(body.group_id, s) : await confirmSingle(body.booking_id, s)) });
    if (body.action === "reminders") return json({ ok: true, ...(await sendReminders(s)) });
    if (body.action === "preview") return json({ ok: true, html: render(s, sample(s)).html });
    if (body.action === "test") { await sendMail(s, adminEmail, "Test: " + tpl(s.subject_confirm, { service: "Piano", date: "", tutor: "", student: "" }), sample(s)); return json({ ok: true }); }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: String((e as Error).message ?? e) }, 500);
  }
});
