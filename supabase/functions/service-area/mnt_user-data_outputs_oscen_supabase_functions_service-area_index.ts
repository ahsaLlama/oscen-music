// =====================================================================
// service-area: draws the "within N minutes' drive" area for the homepage map.
// It asks OpenRouteService (free, needs an API key) for the real drive-time shape
// and saves it in site_settings. Admin only. Deploy with Verify JWT ON.
// Secret: ORS_API_KEY  (free key from openrouteservice.org)
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ ok: false, error: "Not logged in" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: me } = await db.from("profiles").select("role").eq("id", user.id).single();
    if (me?.role !== "admin") return json({ ok: false, error: "Admins only" }, 403);

    const { lat, lng, minutes } = await req.json();
    // Sanity limits: somewhere in the UK, 5 to 60 minutes.
    if (!(lat > 49 && lat < 61 && lng > -9 && lng < 2 && minutes >= 5 && minutes <= 60)) return json({ ok: false, error: "Check the latitude, longitude and minutes" }, 400);

    const res = await fetch("https://api.openrouteservice.org/v2/isochrones/driving-car", {
      method: "POST",
      headers: { Authorization: Deno.env.get("ORS_API_KEY") ?? "", "Content-Type": "application/json" },
      body: JSON.stringify({ locations: [[lng, lat]], range: [Math.round(minutes * 60)], range_type: "time" }),   // note: longitude first
    });
    if (!res.ok) { console.error("ORS", await res.text()); return json({ ok: false, error: "The routing service refused the request. Check ORS_API_KEY." }, 502); }
    const geojson = await res.json();

    await db.from("site_settings").upsert({ key: "service_area", value: { center: [lng, lat], minutes, geojson }, updated_at: new Date().toISOString() });
    return json({ ok: true });
  } catch (e) { console.error(e); return json({ ok: false, error: "Something went wrong" }, 500); }
});
