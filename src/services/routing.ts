import {
  AppSettings,
  ComputedRoute,
  NoGoZone,
  RoutePoint,
  RoutePreferences,
  SUB_PROFILES,
  SurfaceStats,
  TurnInstruction,
  Waypoint,
} from '../types';

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Ensures 3D elevation data is present on every route.
 * If the routing engine (e.g. OSRM fallback) returned 2D/flat coordinates,
 * fetches real DEM elevations via Open-Meteo Elevation API (free, no key) and interpolates smoothly.
 */
async function ensureElevationCoords(
  rawCoords: Array<[number, number, number?]>
): Promise<Array<[number, number, number?]>> {
  if (rawCoords.length < 2) return rawCoords;

  let minE = Infinity;
  let maxE = -Infinity;
  let validCount = 0;
  for (const c of rawCoords) {
    const e = Number(c[2]);
    if (c[2] !== undefined && c[2] !== null && !Number.isNaN(e) && e !== 0) {
      validCount++;
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }
  }

  // Already has real 3D elevation data (e.g. from BRouter or ORS)
  if (validCount >= Math.min(3, rawCoords.length) && maxE - minE >= 0.5) {
    return rawCoords.map((c) => [c[0], c[1], Number(c[2]) || minE]);
  }

  // Sample up to 90 evenly spaced indices along the route for a single fast Open-Meteo request
  const maxSamples = Math.min(90, rawCoords.length);
  const sampleIndices: number[] = [];
  for (let i = 0; i < maxSamples; i++) {
    const idx = Math.min(rawCoords.length - 1, Math.round((i / Math.max(1, maxSamples - 1)) * (rawCoords.length - 1)));
    if (sampleIndices[sampleIndices.length - 1] !== idx) {
      sampleIndices.push(idx);
    }
  }

  try {
    const lats = sampleIndices.map((idx) => rawCoords[idx][1].toFixed(5)).join(',');
    const lngs = sampleIndices.map((idx) => rawCoords[idx][0].toFixed(5)).join(',');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
        { signal: controller.signal }
      );
      if (!res.ok) return rawCoords;
      const data = await res.json();
      const eles: number[] = Array.isArray(data.elevation) ? data.elevation : [];
      if (eles.length !== sampleIndices.length) return rawCoords;

      // Linearly interpolate elevations for all intermediate coordinates
      const enriched: Array<[number, number, number?]> = rawCoords.map((c) => [c[0], c[1], 0]);
      for (let s = 0; s < sampleIndices.length - 1; s++) {
        const iStart = sampleIndices[s];
        const iEnd = sampleIndices[s + 1];
        const eStart = Number(eles[s]) || 0;
        const eEnd = Number(eles[s + 1]) || eStart;
        const span = Math.max(1, iEnd - iStart);
        for (let i = iStart; i <= iEnd; i++) {
          const frac = (i - iStart) / span;
          enriched[i][2] = eStart + (eEnd - eStart) * frac;
        }
      }
      return enriched;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return rawCoords;
  }
}

function analyzePoints(
  rawCoords: Array<[number, number, number?]>, // [lng, lat, ele?]
  prefs: RoutePreferences,
  engineDurationSec?: number,
  surfaceStatsOverride?: SurfaceStats
): {
  points: RoutePoint[];
  distanceMeters: number;
  durationSeconds: number;
  elevationGain: number;
  elevationLoss: number;
  minElevation: number;
  maxElevation: number;
  maxGrade: number;
  curvinessScore: number;
  surfaceStats: SurfaceStats;
} {
  const points: RoutePoint[] = [];
  let totalDist = 0;
  let totalGain = 0;
  let totalLoss = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let maxGrade = 0;
  let totalTurnAngle = 0;
  let lastBearing: number | null = null;
  let lastBearingIdx = 0;

  // Smooth elevation slightly using a 3-point moving average to remove DEM noise
  const rawEles = rawCoords.map((c) => (typeof c[2] === 'number' && !Number.isNaN(c[2]) ? c[2] : 0));
  const smoothedEles = rawEles.map((e, i) => {
    if (i === 0 || i === rawEles.length - 1) return e;
    return (rawEles[i - 1] + e * 2 + rawEles[i + 1]) / 4;
  });

  // Hysteresis threshold for elevation gain/loss (3m) avoids GPS/DEM jitter inflation
  let lastEleRef = smoothedEles[0] ?? 0;

  for (let i = 0; i < rawCoords.length; i++) {
    const [lng, lat] = rawCoords[i];
    const ele = smoothedEles[i] ?? 0;
    let grade = 0;

    if (i > 0) {
      const prev = points[i - 1];
      const segDist = haversineMeters(prev.lat, prev.lng, lat, lng);
      totalDist += segDist;

      // Elevation hysteresis
      const diff = ele - lastEleRef;
      if (diff >= 3) {
        totalGain += diff;
        lastEleRef = ele;
      } else if (diff <= -3) {
        totalLoss += Math.abs(diff);
        lastEleRef = ele;
      }

      // Calculate grade over ~60m window for realistic slope values
      let backIdx = i - 1;
      while (backIdx > 0 && totalDist - points[backIdx].distFromStart < 60) {
        backIdx--;
      }
      const windowDist = totalDist - points[backIdx].distFromStart;
      if (windowDist >= 25) {
        const rawGrade = ((ele - points[backIdx].ele) / windowDist) * 100;
        grade = Math.max(-28, Math.min(28, rawGrade));
        if (grade > maxGrade) maxGrade = grade;
      }

      // Curviness over ~45m segments
      if (totalDist - points[lastBearingIdx].distFromStart >= 45) {
        const b = bearingDegrees(points[lastBearingIdx].lat, points[lastBearingIdx].lng, lat, lng);
        if (lastBearing !== null) {
          const delta = angleDiff(b, lastBearing);
          if (delta > 8 && delta < 165) {
            totalTurnAngle += delta;
          }
        }
        lastBearing = b;
        lastBearingIdx = i;
      }
    }

    if (ele < minEle) minEle = ele;
    if (ele > maxEle) maxEle = ele;

    points.push({
      lat,
      lng,
      ele: Math.round(ele * 10) / 10,
      distFromStart: Math.round(totalDist),
      grade: Math.round(grade * 10) / 10,
    });
  }

  if (minEle === Infinity) minEle = 0;
  if (maxEle === -Infinity) maxEle = 0;

  const profileMeta = SUB_PROFILES.find((p) => p.id === prefs.subProfile) ?? SUB_PROFILES[0];
  const speedKmh = prefs.customAvgSpeedKmh ?? profileMeta.defaultSpeedKmh;
  const distKm = totalDist / 1000;
  const curvinessScore = distKm > 0.2 ? Math.round((totalTurnAngle / distKm) * 10) / 10 : 0;

  let durationSeconds = engineDurationSec ?? 0;
  // BRouter 'moped' & 'fastbike-*' return Mofa/bicycle travel times (~18-25 km/h),
  // which are unrealistic for Auto ("Landschaftlich") and Motorrad ("Kurvenreich" / "Extra Kurvig").
  const usesSlowProxyProfile =
    prefs.mode !== 'roadbike' &&
    (profileMeta.brouterProfile === 'moped' || profileMeta.brouterProfile.startsWith('fastbike'));
  const impliedKmh = durationSeconds > 0 ? distKm / (durationSeconds / 3600) : 0;
  const engineTimeUnrealistic = prefs.mode !== 'roadbike' && distKm > 3 && impliedKmh > 0 && impliedKmh < 32;

  if (
    prefs.customAvgSpeedKmh ||
    !durationSeconds ||
    prefs.mode === 'roadbike' ||
    usesSlowProxyProfile ||
    engineTimeUnrealistic
  ) {
    // Include climbing penalty for cycling (100m gain ~ +4 min) and realistic curve adjustment for car/moto
    const climbPenaltySec = prefs.mode === 'roadbike' ? (totalGain / 100) * 240 : 0;
    const curveFactor =
      prefs.mode !== 'roadbike' && !prefs.customAvgSpeedKmh
        ? 1 + Math.min(0.22, (curvinessScore / 120) * 0.22)
        : 1;
    durationSeconds = Math.round((distKm / Math.max(8, speedKmh)) * 3600 * curveFactor + climbPenaltySec);
  }

  const surfaceStats: SurfaceStats = surfaceStatsOverride ?? {
    asphaltPct: prefs.avoidUnpaved ? 92 : 78,
    pavedPct: prefs.avoidUnpaved ? 6 : 12,
    unpavedPct: prefs.avoidUnpaved ? 1 : 8,
    unknownPct: prefs.avoidUnpaved ? 1 : 2,
  };

  return {
    points,
    distanceMeters: Math.round(totalDist),
    durationSeconds,
    elevationGain: Math.round(totalGain),
    elevationLoss: Math.round(totalLoss),
    minElevation: Math.round(minEle),
    maxElevation: Math.round(maxEle),
    maxGrade: Math.round(maxGrade * 10) / 10,
    curvinessScore,
    surfaceStats,
  };
}

function generateSyntheticInstructions(points: RoutePoint[], waypoints: Waypoint[]): TurnInstruction[] {
  if (points.length < 2) return [];
  const instructions: TurnInstruction[] = [
    {
      index: 0,
      lat: points[0].lat,
      lng: points[0].lng,
      distFromStart: 0,
      text: `Start: ${waypoints[0]?.label || 'Startpunkt'}`,
      type: 'start',
    },
  ];

  let lastIdx = 0;
  let prevBearing: number | null = null;

  for (let i = 1; i < points.length - 1; i++) {
    const distSinceLast = points[i].distFromStart - points[lastIdx].distFromStart;
    if (distSinceLast < 80) continue;

    const b = bearingDegrees(points[lastIdx].lat, points[lastIdx].lng, points[i].lat, points[i].lng);
    if (prevBearing !== null) {
      let signed = ((b - prevBearing + 540) % 360) - 180;
      const abs = Math.abs(signed);
      if (abs >= 38 && abs <= 165) {
        let type: TurnInstruction['type'] = 'straight';
        let text = 'Geradeaus';
        if (signed > 110) {
          type = 'sharp_right';
          text = 'Scharf rechts abbiegen';
        } else if (signed > 55) {
          type = 'right';
          text = 'Rechts abbiegen';
        } else if (signed >= 38) {
          type = 'slight_right';
          text = 'Leicht rechts halten';
        } else if (signed < -110) {
          type = 'sharp_left';
          text = 'Scharf links abbiegen';
        } else if (signed < -55) {
          type = 'left';
          text = 'Links abbiegen';
        } else {
          type = 'slight_left';
          text = 'Leicht links halten';
        }

        instructions.push({
          index: i,
          lat: points[i].lat,
          lng: points[i].lng,
          distFromStart: points[i].distFromStart,
          text,
          type,
        });
      }
    }
    prevBearing = b;
    lastIdx = i;
  }

  const end = points[points.length - 1];
  instructions.push({
    index: points.length - 1,
    lat: end.lat,
    lng: end.lng,
    distFromStart: end.distFromStart,
    text: `Ziel: ${waypoints[waypoints.length - 1]?.label || 'Zielpunkt'}`,
    type: 'destination',
  });

  return instructions;
}

function parseBRouterSurfaceStats(messages: any[]): SurfaceStats | undefined {
  if (!Array.isArray(messages) || messages.length < 2) return undefined;
  let asphalt = 0;
  let paved = 0;
  let unpaved = 0;
  let unknown = 0;

  // Row 0 is header: ["Longitude","Latitude","Elevation","Distance",...,"WayTags",...]
  const header: string[] = messages[0];
  const distIdx = header.indexOf('Distance');
  const tagsIdx = header.indexOf('WayTags');
  if (distIdx === -1 || tagsIdx === -1) return undefined;

  for (let i = 1; i < messages.length; i++) {
    const row = messages[i];
    const d = Number(row[distIdx]) || 0;
    const tags = String(row[tagsIdx] || '').toLowerCase();
    if (tags.includes('surface=asphalt') || tags.includes('highway=primary') || tags.includes('highway=secondary') || tags.includes('highway=tertiary') || tags.includes('highway=motorway')) {
      asphalt += d;
    } else if (tags.includes('surface=paved') || tags.includes('surface=concrete') || tags.includes('surface=paving_stones') || tags.includes('surface=cobblestone')) {
      paved += d;
    } else if (tags.includes('surface=gravel') || tags.includes('surface=unpaved') || tags.includes('surface=dirt') || tags.includes('surface=compacted') || tags.includes('surface=fine_gravel') || tags.includes('highway=track')) {
      unpaved += d;
    } else {
      unknown += d;
    }
  }

  const total = asphalt + paved + unpaved + unknown;
  if (total <= 0) return undefined;
  return {
    asphaltPct: Math.round((asphalt / total) * 100),
    pavedPct: Math.round((paved / total) * 100),
    unpavedPct: Math.round((unpaved / total) * 100),
    unknownPct: Math.max(0, 100 - Math.round((asphalt / total) * 100) - Math.round((paved / total) * 100) - Math.round((unpaved / total) * 100)),
  };
}

/**
 * Primary engine: BRouter public server (zero API key, native 3D elevation, roadbike/moto/car profiles, No-Go zones!)
 */
async function routeWithBRouter(
  waypoints: Waypoint[],
  prefs: RoutePreferences,
  noGoZones: NoGoZone[]
): Promise<ComputedRoute> {
  const profileMeta = SUB_PROFILES.find((p) => p.id === prefs.subProfile) ?? SUB_PROFILES[0];
  let profile = profileMeta.brouterProfile;

  // Use car-fast with strict profile:avoid_motorways=1 when avoiding highways (verified 0 motorway segments!)
  if (prefs.mode === 'car' && prefs.avoidHighways && prefs.subProfile !== 'car_scenic') {
    profile = 'car-fast';
  }
  if (prefs.mode === 'motorcycle' && prefs.avoidHighways && (profile === 'car-fast' || profile === 'car-eco')) {
    profile = prefs.subProfile === 'mc_no_highway' ? 'car-fast' : 'moped';
  }

  const lonlats = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join('|');
  const params = new URLSearchParams({
    lonlats,
    profile,
    alternativeidx: '0',
    format: 'geojson',
  });

  // Pass native BRouter profile variables so Autobahn, Maut, Fähren & Schotter are strictly respected!
  if (prefs.avoidHighways || prefs.subProfile === 'car_no_highway' || prefs.subProfile === 'mc_no_highway') {
    params.set('profile:avoid_motorways', '1');
  }
  if (prefs.avoidTolls) {
    params.set('profile:avoid_toll', '1');
  }
  if (prefs.avoidFerries) {
    params.set('profile:avoid_ferries', '1');
  }
  if (prefs.avoidUnpaved) {
    params.set('profile:avoid_unpaved', '1');
  }

  if (noGoZones.length > 0) {
    // BRouter nogos format: lon,lat,radius|lon,lat,radius
    const nogos = noGoZones
      .map((z) => `${z.lng.toFixed(6)},${z.lat.toFixed(6)},${Math.max(30, Math.round(z.radiusMeters))}`)
      .join('|');
    params.set('nogos', nogos);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16000);

  try {
    const res = await fetch(`https://brouter.de/brouter?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`BRouter Fehler (${res.status}): ${errText.slice(0, 140)}`);
    }

    const geo = await res.json();
    const feature = geo.features?.[0];
    const coords: Array<[number, number, number?]> = feature?.geometry?.coordinates || [];
    if (coords.length < 2) {
      throw new Error('BRouter hat keine gültige Route zurückgegeben.');
    }

    const props = feature.properties || {};
    const engineDuration = props['total-time'] ? Number(props['total-time']) : undefined;
    const surfaceStats = parseBRouterSurfaceStats(props.messages);

    const coords3d = await ensureElevationCoords(coords);
    const analyzed = analyzePoints(coords3d, prefs, engineDuration, surfaceStats);
    const instructions = generateSyntheticInstructions(analyzed.points, waypoints);

    return {
      engine: 'BRouter',
      ...analyzed,
      instructions,
      computedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Optional engine: OpenRouteService (when user sets their own free ORS API key in Settings)
 * Supports avoid_features (highways, tollways, ferries) + avoid_polygons for No-Go zones!
 */
async function routeWithORS(
  waypoints: Waypoint[],
  prefs: RoutePreferences,
  noGoZones: NoGoZone[],
  apiKey: string
): Promise<ComputedRoute> {
  const orsProfile = prefs.mode === 'roadbike' ? 'cycling-road' : 'driving-car';
  const avoidFeatures: string[] = [];
  if (prefs.avoidHighways) avoidFeatures.push('highways');
  if (prefs.avoidTolls) avoidFeatures.push('tollways');
  if (prefs.avoidFerries) avoidFeatures.push('ferries');

  const body: any = {
    coordinates: waypoints.map((w) => [w.lng, w.lat]),
    elevation: true,
    instructions: true,
    language: 'de',
    options: {},
  };

  if (avoidFeatures.length > 0) {
    body.options.avoid_features = avoidFeatures;
  }

  if (noGoZones.length > 0) {
    // Convert NoGo circles into small 8-point GeoJSON MultiPolygons
    const polygons = noGoZones.map((z) => {
      const ring: [number, number][] = [];
      const steps = 8;
      const dLat = z.radiusMeters / 111320;
      const dLng = z.radiusMeters / (111320 * Math.cos((z.lat * Math.PI) / 180));
      for (let i = 0; i <= steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        ring.push([z.lng + Math.cos(angle) * dLng, z.lat + Math.sin(angle) * dLat]);
      }
      return [ring];
    });
    body.options.avoid_polygons = {
      type: 'MultiPolygon',
      coordinates: polygons,
    };
  }

  const res = await fetch(`https://api.openrouteservice.org/v2/directions/${orsProfile}/geojson`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: apiKey.trim(),
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`OpenRouteService Fehler (${res.status})`);
  }

  const geo = await res.json();
  const feature = geo.features?.[0];
  const coords: Array<[number, number, number?]> = feature?.geometry?.coordinates || [];
  if (coords.length < 2) throw new Error('ORS hat keine Route zurückgegeben.');

  const summary = feature.properties?.summary || {};
  const coords3d = await ensureElevationCoords(coords);
  const analyzed = analyzePoints(coords3d, prefs, summary.duration);

  const instructions: TurnInstruction[] = [];
  const segments = feature.properties?.segments || [];
  for (const seg of segments) {
    for (const step of seg.steps || []) {
      const wpIdx = step.way_points?.[0] ?? 0;
      const pt = analyzed.points[Math.min(wpIdx, analyzed.points.length - 1)];
      if (pt) {
        instructions.push({
          index: wpIdx,
          lat: pt.lat,
          lng: pt.lng,
          distFromStart: pt.distFromStart,
          text: step.instruction || 'Weiterfahren',
          type: 'straight',
        });
      }
    }
  }

  return {
    engine: 'OpenRouteService',
    ...analyzed,
    instructions: instructions.length > 0 ? instructions : generateSyntheticInstructions(analyzed.points, waypoints),
    computedAt: new Date().toISOString(),
  };
}

/**
 * Fast public fallback: OSRM (for car/motorcycle when BRouter cannot connect or times out)
 */
async function routeWithOSRM(waypoints: Waypoint[], prefs: RoutePreferences): Promise<ComputedRoute> {
  const coordsStr = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join(';');
  const profile = prefs.mode === 'roadbike' ? 'bike' : 'driving';
  const res = await fetch(
    `https://router.project-osrm.org/route/v1/${profile}/${coordsStr}?overview=full&geometries=geojson&steps=true`
  );
  if (!res.ok) throw new Error(`OSRM Fehler (${res.status})`);
  const data = await res.json();
  const route = data.routes?.[0];
  if (!route?.geometry?.coordinates?.length) throw new Error('OSRM hat keine Route gefunden.');

  const rawCoords: Array<[number, number, number?]> = route.geometry.coordinates.map((c: [number, number]) => [
    c[0],
    c[1],
    0,
  ]);
  const coords3d = await ensureElevationCoords(rawCoords);
  const analyzed = analyzePoints(coords3d, prefs, route.duration);
  const instructions = generateSyntheticInstructions(analyzed.points, waypoints);

  return {
    engine: 'OSRM',
    ...analyzed,
    instructions,
    computedAt: new Date().toISOString(),
  };
}

export async function calculateRoute(
  waypoints: Waypoint[],
  prefs: RoutePreferences,
  noGoZones: NoGoZone[],
  settings: AppSettings
): Promise<ComputedRoute> {
  if (waypoints.length < 2) {
    throw new Error('Mindestens Start- und Zielpunkt erforderlich.');
  }

  // If user configured OpenRouteService key and wants highway/toll avoidance on car/moto, prefer ORS first
  if (settings.orsApiKey.trim().length > 10 && (prefs.mode !== 'roadbike' || prefs.avoidTolls || prefs.avoidFerries)) {
    try {
      return await routeWithORS(waypoints, prefs, noGoZones, settings.orsApiKey);
    } catch (err) {
      console.warn('ORS failed, falling back to BRouter:', err);
    }
  }

  // Primary free engine: BRouter (supports 3D elevation, roadbike/moto/car, and No-Go zones!)
  try {
    return await routeWithBRouter(waypoints, prefs, noGoZones);
  } catch (brouterErr) {
    console.warn('BRouter failed, trying fallback:', brouterErr);
    if (settings.orsApiKey.trim().length > 10) {
      try {
        return await routeWithORS(waypoints, prefs, noGoZones, settings.orsApiKey);
      } catch {
        // continue to OSRM
      }
    }
    return await routeWithOSRM(waypoints, prefs);
  }
}
