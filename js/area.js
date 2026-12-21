// =====================================================================
// js/area.js: the "Where we teach at home" map and the postcode checker.
// Loaded after home.js (which defines $) and after Leaflet (the map library, global "L").
// The shaded area is the real "N minutes' drive" shape the admin generated (stored in
// site_settings). Until then, an approximate 15-mile circle around Wakefield is shown.
// Postcode lookups use the free postcodes.io service: the postcode typed is sent to them.
// =====================================================================
const WAKEFIELD = [53.6833, -1.4977];            // latitude, longitude
const FALLBACK_KM = 24;                          // about 15 miles, used only until a drive-time area exists
let areaCenter = WAKEFIELD, areaPolygons = null, areaMap = null, pcMarker = null;

// Is the point [lng, lat] inside a ring of [lng, lat] points? (standard ray-casting test)
function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Distance in km between two [lat, lng] points.
function kmBetween(a, b) {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function insideArea(lat, lng) {
  if (areaPolygons) return areaPolygons.some(poly => inRing([lng, lat], poly[0]));    // poly[0] is the outer edge
  return kmBetween(areaCenter, [lat, lng]) <= FALLBACK_KM;
}

async function initArea() {
  if (typeof L === 'undefined' || !$('areaMap')) return;
  const { data } = await db.from('site_settings').select('value').eq('key', 'service_area').maybeSingle();
  const setting = data && data.value;
  if (setting && setting.center) areaCenter = [setting.center[1], setting.center[0]];
  if (setting && setting.minutes) $('areaMinutes').textContent = setting.minutes;

  areaMap = L.map('areaMap', { scrollWheelZoom: false }).setView(areaCenter, 10);          // scroll-zoom off so the page can still scroll
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(areaMap);

  const style = { color: '#397a8f', weight: 3, fillColor: '#fec107', fillOpacity: 0.25 };
  if (setting && setting.geojson) {
    const layer = L.geoJSON(setting.geojson, { style }).addTo(areaMap);
    areaMap.fitBounds(layer.getBounds().pad(0.1));
    areaPolygons = [];                                                                       // collect every polygon for the postcode test
    (setting.geojson.features || []).forEach(f => {
      if (f.geometry.type === 'Polygon') areaPolygons.push(f.geometry.coordinates);
      if (f.geometry.type === 'MultiPolygon') f.geometry.coordinates.forEach(p => areaPolygons.push(p));
    });
  } else {
    const circle = L.circle(areaCenter, Object.assign({ radius: FALLBACK_KM * 1000 }, style)).addTo(areaMap);
    areaMap.fitBounds(circle.getBounds().pad(0.1));
  }
  L.circleMarker(areaCenter, { radius: 7, color: '#c4461f', fillColor: '#c4461f', fillOpacity: 1 }).addTo(areaMap).bindTooltip('Wakefield');
}

$('pcForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('pcResult'), pc = $('pcInput').value.trim();
  const show = (t, cls) => { out.textContent = t; out.className = cls || ''; };
  if (!/^[A-Za-z]{1,2}[0-9][A-Za-z0-9]? ?[0-9][A-Za-z]{2}$/.test(pc)) return show('Please enter a full UK postcode, like WF1 1AA.', 'no');
  show('Checking...', '');
  try {
    const res = await fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc));
    if (!res.ok) return show('We could not find that postcode. Please check it.', 'no');
    const { result } = await res.json();
    const yes = insideArea(result.latitude, result.longitude);
    show(yes ? 'Good news: that postcode is inside our home-lesson area.' : 'That postcode looks to be outside our home-lesson area. Online lessons are available anywhere.', yes ? 'yes' : 'no');
    if (areaMap) {
      if (pcMarker) pcMarker.remove();
      pcMarker = L.circleMarker([result.latitude, result.longitude], { radius: 8, color: '#16343d', fillColor: yes ? '#146c2e' : '#c4461f', fillOpacity: 1 }).addTo(areaMap).bindTooltip('Your postcode');
    }
  } catch (err) { console.error(err); show('Sorry, the postcode check is unavailable right now.', 'no'); }
});

initArea();
