import { AppSettings, RouteHazard, RoutePoint, VehicleMode } from '../types';
import { haversineMeters } from './routing';

interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

function computeRouteBBox(points: RoutePoint[], padDeg = 0.015): BBox {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const p of points) {
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
    if (p.lng < west) west = p.lng;
    if (p.lng > east) east = p.lng;
  }
  return {
    south: south - padDeg,
    west: west - padDeg,
    north: north + padDeg,
    east: east + padDeg,
  };
}

/**
 * Downsample route polyline to ~180 points for fast distance-to-route matching
 */
function samplePolyline(points: RoutePoint[], maxSamples = 180): RoutePoint[] {
  if (points.length <= maxSamples) return points;
  const step = Math.ceil(points.length / maxSamples);
  const out: RoutePoint[] = [];
  for (let i = 0; i < points.length; i += step) out.push(points[i]);
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

function minDistanceToRouteMeters(lat: number, lng: number, sampled: RoutePoint[]): number {
  let minD = Infinity;
  for (const p of sampled) {
    const d = haversineMeters(lat, lng, p.lat, p.lng);
    if (d < minD) minD = d;
  }
  return Math.round(minD);
}

/**
 * Fetch OSM Overpass hazards & route features (constructions, closures, unpaved/cobblestone, passes, water, fuel)
 * Free, no API key required.
 */
async function fetchOverpassHazards(
  bbox: BBox,
  sampled: RoutePoint[],
  mode: VehicleMode
): Promise<RouteHazard[]> {
  // Guard against huge bounding boxes (> 2.5 deg ~ 250km) to keep Overpass fast & respectful
  const latSpan = bbox.north - bbox.south;
  const lngSpan = bbox.east - bbox.west;
  if (latSpan > 2.5 || lngSpan > 2.5) {
    return [];
  }

  const bboxStr = `${bbox.south.toFixed(4)},${bbox.west.toFixed(4)},${bbox.north.toFixed(4)},${bbox.east.toFixed(4)}`;

  const poiPart =
    mode === 'roadbike'
      ? `node["amenity"="drinking_water"](${bboxStr}); node["mountain_pass"="yes"](${bboxStr});`
      : `node["amenity"="fuel"](${bboxStr}); node["mountain_pass"="yes"](${bboxStr});`;

  const surfacePart =
    mode === 'roadbike'
      ? `way["highway"]["surface"~"cobblestone|unpaved|gravel"](${bboxStr});`
      : '';

  const query = `
[out:json][timeout:14];
(
  way["highway"="construction"](${bboxStr});
  way["construction"]["highway"](${bboxStr});
  node["barrier"~"gate|block|bollard|jersey_barrier"]["access"="no"](${bboxStr});
  way["access"="no"]["highway"~"primary|secondary|tertiary|unclassified|residential|cycleway"](${bboxStr});
  node["railway"="level_crossing"](${bboxStr});
  ${surfacePart}
  ${poiPart}
);
out center 120;
`;

  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(query)}`,
  });

  if (!res.ok) return [];
  const data = await res.json();
  const elements = Array.isArray(data.elements) ? data.elements : [];

  const hazards: RouteHazard[] = [];
  const seenKeys = new Set<string>();

  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;

    const dist = minDistanceToRouteMeters(lat, lng, sampled);
    if (dist > 650) continue;

    const tags = el.tags || {};
    const onRoute = dist <= 85;
    let hazard: RouteHazard | null = null;

    if (tags.highway === 'construction' || tags.construction) {
      hazard = {
        id: `osm-const-${el.id}`,
        category: 'construction',
        severity: onRoute ? 'critical' : 'warning',
        title: tags.name ? `Baustelle: ${tags.name}` : 'Aktive Baustelle (OSM)',
        description: tags.note || tags.description || `Straßenbauarbeiten (${tags.construction || 'gesperrt/eingeschränkt'})`,
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
        roadName: tags.name || tags.ref,
      };
    } else if (tags.access === 'no' || tags.barrier) {
      if (!onRoute) continue; // Only show barriers directly on route
      hazard = {
        id: `osm-close-${el.id}`,
        category: 'closure',
        severity: 'critical',
        title: tags.name ? `Sperrung / Barriere: ${tags.name}` : 'Durchfahrtssperre / Barriere',
        description: tags.note || `Zugangsbeschränkung (${tags.barrier || 'access=no'})`,
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
        roadName: tags.name,
      };
    } else if (tags.surface && /cobblestone|unpaved|gravel/.test(tags.surface)) {
      if (!onRoute) continue;
      hazard = {
        id: `osm-surf-${el.id}`,
        category: 'surface',
        severity: 'warning',
        title: `Belag-Hinweis: ${tags.surface === 'cobblestone' ? 'Kopfsteinpflaster' : 'Schotter / Unbefestigt'}`,
        description: tags.name ? `Abschnitt auf ${tags.name} — für Rennrad evtl. unangenehm.` : 'Unbefestigter oder rauer Abschnitt.',
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
        roadName: tags.name,
      };
    } else if (tags.railway === 'level_crossing') {
      if (dist > 50) continue;
      hazard = {
        id: `osm-rail-${el.id}`,
        category: 'crossing',
        severity: 'info',
        title: 'Bahnübergang',
        description: 'Vorsicht bei Schienen (besonders für Rennrad & Motorrad bei Nässe).',
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute: true,
        source: 'OSM Overpass',
      };
    } else if (tags.mountain_pass === 'yes') {
      hazard = {
        id: `osm-pass-${el.id}`,
        category: 'pass',
        severity: 'info',
        title: tags.name ? `Bergpass: ${tags.name}` : 'Bergpass / Passhöhe',
        description: tags.ele ? `Passhöhe: ${tags.ele} m ü. NN` : 'Markanter Höhenpunkt entlang der Route.',
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
      };
    } else if (tags.amenity === 'drinking_water') {
      if (dist > 250) continue;
      hazard = {
        id: `osm-water-${el.id}`,
        category: 'water',
        severity: 'info',
        title: tags.name || 'Trinkwasserstelle',
        description: `${dist} m abseits der Route – ideal zum Flaschen auffüllen.`,
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
      };
    } else if (tags.amenity === 'fuel') {
      if (dist > 350) continue;
      hazard = {
        id: `osm-fuel-${el.id}`,
        category: 'fuel',
        severity: 'info',
        title: tags.brand || tags.name || 'Tankstelle',
        description: `${dist} m von der Route entfernt.`,
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute,
        source: 'OSM Overpass',
      };
    }

    if (hazard) {
      // Deduplicate nearby identical category items within ~150m grid
      const gridKey = `${hazard.category}-${Math.round(lat * 400)}-${Math.round(lng * 400)}`;
      if (!seenKeys.has(gridKey)) {
        seenKeys.add(gridKey);
        hazards.push(hazard);
      }
    }
  }

  return hazards;
}

/**
 * Die Autobahn GmbH Official Live API (Germany, free, no API key!)
 * Checks major German Autobahnen when route is inside Germany and mode is car/motorcycle.
 */
async function fetchAutobahnLiveHazards(
  bbox: BBox,
  sampled: RoutePoint[],
  mode: VehicleMode
): Promise<RouteHazard[]> {
  if (mode === 'roadbike') return [];
  // Germany rough bounds check
  if (bbox.north < 47.2 || bbox.south > 55.1 || bbox.east < 5.8 || bbox.west > 15.1) {
    return [];
  }

  try {
    // Check a curated set of major federal Autobahnen quickly or fetch list
    const listRes = await fetch('https://verkehr.autobahn.de/o/autobahn/');
    if (!listRes.ok) return [];
    const listData = await listRes.json();
    const roads: string[] = Array.isArray(listData.roads) ? listData.roads : [];
    // Sample top core Autobahnen (A1..A9, A81, A95, A96, A99) to avoid spamming 100 endpoints
    const primaryRoads = roads.filter((r) => /^A([1-9]|10|14|24|40|45|61|66|81|92|94|95|96|99)$/.test(r)).slice(0, 12);

    const results: RouteHazard[] = [];
    await Promise.all(
      primaryRoads.map(async (road) => {
        try {
          const [rwRes, clRes] = await Promise.all([
            fetch(`https://verkehr.autobahn.de/o/autobahn/${road}/services/roadworks`),
            fetch(`https://verkehr.autobahn.de/o/autobahn/${road}/services/closure`),
          ]);

          if (rwRes.ok) {
            const rwData = await rwRes.json();
            for (const item of rwData.roadworks || []) {
              const lat = Number(item.coordinate?.lat);
              const lng = Number(item.coordinate?.long);
              if (!lat || !lng) continue;
              if (lat < bbox.south || lat > bbox.north || lng < bbox.west || lng > bbox.east) continue;
              const dist = minDistanceToRouteMeters(lat, lng, sampled);
              if (dist > 700) continue;
              results.push({
                id: `ab-rw-${item.identifier}`,
                category: 'construction',
                severity: dist <= 120 ? 'critical' : 'warning',
                title: `${road}: ${item.title || 'Baustelle'}`,
                description: Array.isArray(item.description) ? item.description.slice(0, 3).join(' · ') : String(item.subtitle || ''),
                lat,
                lng,
                distanceToRouteMeters: dist,
                onRoute: dist <= 120,
                source: 'Autobahn.de',
                roadName: road,
              });
            }
          }

          if (clRes.ok) {
            const clData = await clRes.json();
            for (const item of clData.closure || []) {
              const lat = Number(item.coordinate?.lat);
              const lng = Number(item.coordinate?.long);
              if (!lat || !lng) continue;
              if (lat < bbox.south || lat > bbox.north || lng < bbox.west || lng > bbox.east) continue;
              const dist = minDistanceToRouteMeters(lat, lng, sampled);
              if (dist > 700) continue;
              results.push({
                id: `ab-cl-${item.identifier}`,
                category: 'closure',
                severity: 'critical',
                title: `${road} SPERRUNG: ${item.title || 'Vollsperrung'}`,
                description: Array.isArray(item.description) ? item.description.slice(0, 3).join(' · ') : String(item.subtitle || ''),
                lat,
                lng,
                distanceToRouteMeters: dist,
                onRoute: dist <= 120,
                source: 'Autobahn.de',
                roadName: road,
              });
            }
          }
        } catch {
          // ignore single road errors
        }
      })
    );
    return results;
  } catch {
    return [];
  }
}

/**
 * Optional TomTom Live Traffic Incidents v5 (worldwide real-time closures, roadworks & detours)
 */
async function fetchTomTomHazards(
  bbox: BBox,
  sampled: RoutePoint[],
  apiKey: string
): Promise<RouteHazard[]> {
  if (!apiKey.trim()) return [];
  const bboxParam = `${bbox.west.toFixed(4)},${bbox.south.toFixed(4)},${bbox.east.toFixed(4)},${bbox.north.toFixed(4)}`;
  const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(
    apiKey.trim()
  )}&bbox=${bboxParam}&fields={incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,roadNumbers}}}&language=de-DE`;

  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    const out: RouteHazard[] = [];

    for (const inc of data.incidents || []) {
      const coords = inc.geometry?.coordinates;
      let lng: number | undefined;
      let lat: number | undefined;
      if (inc.geometry?.type === 'Point' && Array.isArray(coords)) {
        [lng, lat] = coords;
      } else if (inc.geometry?.type === 'LineString' && Array.isArray(coords?.[0])) {
        [lng, lat] = coords[0];
      }
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;

      const dist = minDistanceToRouteMeters(lat, lng, sampled);
      if (dist > 400) continue;

      const props = inc.properties || {};
      const iconCat = Number(props.iconCategory);
      const isClosure = iconCat === 8;
      const isRoadworks = iconCat === 9;
      const desc = (props.events || []).map((e: any) => e.description).filter(Boolean).join(' · ');
      const road = Array.isArray(props.roadNumbers) ? props.roadNumbers.join(', ') : '';

      out.push({
        id: `tt-${props.id || `${lat}-${lng}`}`,
        category: isClosure ? 'closure' : isRoadworks ? 'construction' : 'warning',
        severity: isClosure || dist <= 90 ? 'critical' : 'warning',
        title: `${road ? `${road}: ` : ''}${isClosure ? 'Straßensperrung' : isRoadworks ? 'Baustelle' : 'Verkehrsmeldung'}`,
        description: [desc, props.from && props.to ? `${props.from} → ${props.to}` : ''].filter(Boolean).join(' — '),
        lat,
        lng,
        distanceToRouteMeters: dist,
        onRoute: dist <= 90,
        source: 'TomTom Live',
        roadName: road,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function scanRouteHazards(
  points: RoutePoint[],
  mode: VehicleMode,
  settings: AppSettings
): Promise<RouteHazard[]> {
  if (points.length < 2) return [];
  const bbox = computeRouteBBox(points);
  const sampled = samplePolyline(points);

  const [osm, autobahn, tomtom] = await Promise.all([
    fetchOverpassHazards(bbox, sampled, mode).catch(() => []),
    fetchAutobahnLiveHazards(bbox, sampled, mode).catch(() => []),
    fetchTomTomHazards(bbox, sampled, settings.tomtomApiKey).catch(() => []),
  ]);

  const all = [...tomtom, ...autobahn, ...osm];
  const severityWeight = { critical: 0, warning: 1, info: 2 };
  all.sort((a, b) => {
    if (a.onRoute !== b.onRoute) return a.onRoute ? -1 : 1;
    if (severityWeight[a.severity] !== severityWeight[b.severity]) {
      return severityWeight[a.severity] - severityWeight[b.severity];
    }
    return a.distanceToRouteMeters - b.distanceToRouteMeters;
  });

  return all.slice(0, 60);
}
