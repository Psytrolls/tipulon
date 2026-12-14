// Garage (מוסך) geofences. A bus whose live GPS falls inside any zone is treated
// as "in garage" — it's in for service, the technician doesn't go there, so it's
// excluded from the "free to treat" list and flagged במוסך.
//
// Fill in the real coordinates. Two shapes are supported per zone:
//   Circle:  { name: 'מוסך דן', lat: 31.2500, lon: 34.7900, radiusM: 300 }
//   Polygon: { name: 'מוסך דן', polygon: [[lat, lon], [lat, lon], ...] }  // ≥3 points
export const GARAGE_ZONES = [
  // מוסך דן — 31°13'20.5"N 34°48'31.0"E, radius 150 m.
  { name: 'מוסך דן', lat: 31.222361, lon: 34.808611, radiusM: 150 },
];

// Electric-bus charging zones. A bus parked here is charging — stationary and a
// good opportunity to treat — so it's shown as available, flagged בטעינה.
export const CHARGING_ZONES = [
  // עמדת טעינה — 31°13'14.3"N 34°49'09.6"E, radius 150 m.
  { name: 'עמדת טעינה', lat: 31.220639, lon: 34.819333, radiusM: 150 },
];

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Ray-casting point-in-polygon; poly is [[lat, lon], ...].
function pointInPolygon(lat, lon, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i][0], xi = poly[i][1];
    const yj = poly[j][0], xj = poly[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) &&
      (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function isInZones(lat, lon, zones) {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  for (const z of zones) {
    if (Array.isArray(z.polygon) && z.polygon.length >= 3) {
      if (pointInPolygon(lat, lon, z.polygon)) return true;
    } else if (z.lat != null && z.lon != null) {
      if (haversineM(lat, lon, z.lat, z.lon) <= (z.radiusM || 300)) return true;
    }
  }
  return false;
}

export function isInGarageZone(lat, lon) {
  return isInZones(lat, lon, GARAGE_ZONES);
}

export function isInChargingZone(lat, lon) {
  return isInZones(lat, lon, CHARGING_ZONES);
}

// Text fallback: some dispatch records name the garage even without GPS.
export function looksLikeGarage(d) {
  if (!d) return false;
  const hay = `${d.targetStation || ''} ${d.location || ''} ${d.lineDescription || ''} ${d.statusLabel || ''}`;
  return /מוסך/.test(hay);
}
