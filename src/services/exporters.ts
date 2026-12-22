import { ComputedRoute, RouteHazard, RoutePreferences, Waypoint } from '../types';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeFilename(name: string): string {
  return (name || 'ApexRoute')
    .replace(/[^a-zA-Z0-9äöüÄÖÜß_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'ApexRoute';
}

export function isMacFreizeitWebApp(): boolean {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS || !/Macintosh/i.test(ua)) return false;
  // Already in Safari handoff (?dl=...) -> perform real download!
  if (window.location.search.includes('dl=')) return false;
  // Chrome / Edge support showSaveFilePicker and native blob downloads
  if (typeof (window as any).showSaveFilePicker === 'function') return false;
  // Inside Freizeit-Board.app (freizeit.vjbackhaus.de/routing/) or standalone macOS WKWebView,
  // blob: downloads trigger macOS Finder's "no app for blob:" error!
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  const hasWebKitHandlers = Boolean((window as any).webkit?.messageHandlers);
  const inFreizeitSubpath = window.location.pathname.includes('/routing');
  return isStandalone || hasWebKitHandlers || inFreizeitSubpath;
}

export async function triggerFileDownload(blob: Blob, filename: string): Promise<void> {
  // 1. iPhone / iPad: native Share Sheet with real file (allows direct "In ELEMNT öffnen" / "Dateien")
  const isTouchIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isTouchIOS && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }

  // 2. Standard desktop browser download (Chrome, Safari, Firefox, Edge -> saves directly to ~/Downloads)
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * GPX 1.1 with Track (<trk>), Elevation, Waypoints (<wpt>) & Turn Cues
 * Compatible with Wahoo ELEMNT, Garmin, Kurviger, Calimoto, BMW ConnectedRide, Komoot.
 */
export function buildGPX(
  routeName: string,
  route: ComputedRoute,
  waypoints: Waypoint[],
  hazards: RouteHazard[]
): string {
  const now = new Date().toISOString();
  const safeName = escapeXml(routeName || 'ApexRoute Tour');

  const wpts = waypoints
    .map(
      (w, idx) =>
        `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lng.toFixed(6)}">
    <name>${escapeXml(w.label || `Wegpunkt ${idx + 1}`)}</name>
    <type>${w.type}</type>
  </wpt>`
    )
    .join('\n');

  const hazardWpts = hazards
    .filter((h) => h.onRoute && h.severity !== 'info')
    .slice(0, 15)
    .map(
      (h) =>
        `  <wpt lat="${h.lat.toFixed(6)}" lon="${h.lng.toFixed(6)}">
    <name>${escapeXml(`⚠ ${h.title}`)}</name>
    <desc>${escapeXml(h.description)}</desc>
    <sym>Danger Area</sym>
  </wpt>`
    )
    .join('\n');

  const trkpts = route.points
    .map(
      (p) =>
        `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"><ele>${p.ele.toFixed(1)}</ele></trkpt>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="ApexRoute" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${safeName}</name>
    <time>${now}</time>
  </metadata>
${wpts}
${hazardWpts}
  <trk>
    <name>${safeName}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

/**
 * TCX (Training Center XML) with CoursePoints (Turn-by-Turn cues) — ideal for Wahoo ELEMNT & Garmin Edge!
 */
export function buildTCX(routeName: string, route: ComputedRoute): string {
  const safeName = escapeXml((routeName || 'ApexRoute').slice(0, 48));
  const startTime = Date.now();
  const totalDist = route.distanceMeters;
  const totalTime = Math.max(60, route.durationSeconds);

  const trackpoints = route.points
    .map((p) => {
      const frac = totalDist > 0 ? p.distFromStart / totalDist : 0;
      const t = new Date(startTime + frac * totalTime * 1000).toISOString();
      return `        <Trackpoint>
          <Time>${t}</Time>
          <Position>
            <LatitudeDegrees>${p.lat.toFixed(6)}</LatitudeDegrees>
            <LongitudeDegrees>${p.lng.toFixed(6)}</LongitudeDegrees>
          </Position>
          <AltitudeMeters>${p.ele.toFixed(1)}</AltitudeMeters>
          <DistanceMeters>${p.distFromStart.toFixed(1)}</DistanceMeters>
        </Trackpoint>`;
    })
    .join('\n');

  const mapPointType = (type: string): string => {
    if (type.includes('left')) return 'Left';
    if (type.includes('right')) return 'Right';
    if (type === 'straight') return 'Straight';
    return 'Generic';
  };

  const coursePoints = route.instructions
    .slice(1, -1)
    .map((ins) => {
      const frac = totalDist > 0 ? ins.distFromStart / totalDist : 0;
      const t = new Date(startTime + frac * totalTime * 1000).toISOString();
      return `      <CoursePoint>
        <Name>${escapeXml(ins.text.slice(0, 15))}</Name>
        <Time>${t}</Time>
        <Position>
          <LatitudeDegrees>${ins.lat.toFixed(6)}</LatitudeDegrees>
          <LongitudeDegrees>${ins.lng.toFixed(6)}</LongitudeDegrees>
        </Position>
        <PointType>${mapPointType(ins.type)}</PointType>
        <Notes>${escapeXml(ins.text)}</Notes>
      </CoursePoint>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Courses>
    <Course>
      <Name>${safeName}</Name>
      <Lap>
        <TotalTimeSeconds>${totalTime}</TotalTimeSeconds>
        <DistanceMeters>${totalDist.toFixed(1)}</DistanceMeters>
        <Intensity>Active</Intensity>
      </Lap>
      <Track>
${trackpoints}
      </Track>
${coursePoints}
    </Course>
  </Courses>
</TrainingCenterDatabase>
`;
}

/**
 * Binary FIT Course File Encoder (spec-compliant Garmin/Wahoo .fit Course with CRC-16)
 */
function fitCrc16(bytes: Uint8Array, start = 0, end = bytes.length): number {
  const crcTable = [
    0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
    0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
  ];
  let crc = 0;
  for (let i = start; i < end; i++) {
    const byte = bytes[i];
    let tmp = crcTable[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ crcTable[byte & 0xf];
    tmp = crcTable[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ crcTable[(byte >> 4) & 0xf];
  }
  return crc & 0xffff;
}

export function buildFIT(routeName: string, route: ComputedRoute): Uint8Array {
  const FIT_EPOCH_OFFSET = 631065600; // Seconds between 1970-01-01 and 1989-12-31
  const nowFit = Math.floor(Date.now() / 1000) - FIT_EPOCH_OFFSET;
  const totalDist = route.distanceMeters;
  const totalTime = Math.max(60, route.durationSeconds);

  const chunks: number[] = [];
  const pushU8 = (v: number) => chunks.push(v & 0xff);
  const pushU16 = (v: number) => {
    chunks.push(v & 0xff, (v >> 8) & 0xff);
  };
  const pushU32 = (v: number) => {
    chunks.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  };
  const pushS32 = (v: number) => pushU32(v | 0);
  const pushStr = (s: string, len: number) => {
    const enc = new TextEncoder().encode(s);
    for (let i = 0; i < len; i++) {
      chunks.push(i < enc.length && i < len - 1 ? enc[i] : 0);
    }
  };

  // Local msg 0: File ID (global 0)
  // Fields: type(0,enum,1), manufacturer(1,u16,2), product(2,u16,2), time_created(4,u32,4)
  pushU8(0x40); // Definition msg, local 0
  pushU8(0); // reserved
  pushU8(0); // little-endian
  pushU16(0); // global msg 0 (file_id)
  pushU8(4); // 4 fields
  pushU8(0); pushU8(1); pushU8(0x00); // type
  pushU8(1); pushU8(2); pushU8(0x84); // manufacturer
  pushU8(2); pushU8(2); pushU8(0x84); // product
  pushU8(4); pushU8(4); pushU8(0x86); // time_created

  pushU8(0x00); // Data msg, local 0
  pushU8(6); // file type 6 = course
  pushU16(1); // manufacturer = garmin/compatible
  pushU16(65534);
  pushU32(nowFit);

  // Local msg 1: Course (global 31)
  // Fields: name(5,string,24), sport(4,enum,1)
  pushU8(0x41);
  pushU8(0);
  pushU8(0);
  pushU16(31);
  pushU8(2);
  pushU8(5); pushU8(24); pushU8(0x07);
  pushU8(4); pushU8(1); pushU8(0x00);

  pushU8(0x01);
  pushStr(routeName || 'ApexRoute', 24);
  pushU8(2); // cycling / generic course sport

  // Local msg 2: Record (global 20)
  // Fields: timestamp(253,u32,4), pos_lat(0,s32,4), pos_lng(1,s32,4), altitude(2,u16,2), distance(5,u32,4)
  pushU8(0x42);
  pushU8(0);
  pushU8(0);
  pushU16(20);
  pushU8(5);
  pushU8(253); pushU8(4); pushU8(0x86);
  pushU8(0); pushU8(4); pushU8(0x85);
  pushU8(1); pushU8(4); pushU8(0x85);
  pushU8(2); pushU8(2); pushU8(0x84);
  pushU8(5); pushU8(4); pushU8(0x86);

  const degToSemicircles = (deg: number) => Math.round((deg * 2147483648) / 180);

  for (const p of route.points) {
    const frac = totalDist > 0 ? p.distFromStart / totalDist : 0;
    const ts = nowFit + Math.round(frac * totalTime);
    const altRaw = Math.max(0, Math.min(65534, Math.round((p.ele + 500) * 5)));
    const distRaw = Math.round(p.distFromStart * 100); // cm

    pushU8(0x02);
    pushU32(ts);
    pushS32(degToSemicircles(p.lat));
    pushS32(degToSemicircles(p.lng));
    pushU16(altRaw);
    pushU32(distRaw);
  }

  const dataBytes = new Uint8Array(chunks);
  const header = new Uint8Array(14);
  header[0] = 14; // header size
  header[1] = 0x20; // protocol version 2.0
  header[2] = 0x64; header[3] = 0x08; // profile version 2148
  const dataSize = dataBytes.length;
  header[4] = dataSize & 0xff;
  header[5] = (dataSize >> 8) & 0xff;
  header[6] = (dataSize >> 16) & 0xff;
  header[7] = (dataSize >> 24) & 0xff;
  header[8] = 0x2e; // '.'
  header[9] = 0x46; // 'F'
  header[10] = 0x49; // 'I'
  header[11] = 0x54; // 'T'
  const hCrc = fitCrc16(header, 0, 12);
  header[12] = hCrc & 0xff;
  header[13] = (hCrc >> 8) & 0xff;

  const full = new Uint8Array(14 + dataBytes.length + 2);
  full.set(header, 0);
  full.set(dataBytes, 14);
  const fileCrc = fitCrc16(full, 0, 14 + dataBytes.length);
  full[14 + dataBytes.length] = fileCrc & 0xff;
  full[14 + dataBytes.length + 1] = (fileCrc >> 8) & 0xff;

  return full;
}

export function buildKML(routeName: string, route: ComputedRoute): string {
  const safeName = escapeXml(routeName || 'ApexRoute Tour');
  const coords = route.points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)},${p.ele.toFixed(1)}`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${safeName}</name>
    <Placemark>
      <name>${safeName}</name>
      <LineString>
        <altitudeMode>clampToGround</altitudeMode>
        <coordinates>${coords}</coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;
}

export function buildGeoJSON(routeName: string, route: ComputedRoute, waypoints: Waypoint[]): string {
  return JSON.stringify(
    {
      type: 'FeatureCollection',
      name: routeName || 'ApexRoute Tour',
      features: [
        {
          type: 'Feature',
          properties: {
            name: routeName,
            distanceMeters: route.distanceMeters,
            elevationGain: route.elevationGain,
            engine: route.engine,
          },
          geometry: {
            type: 'LineString',
            coordinates: route.points.map((p) => [p.lng, p.lat, p.ele]),
          },
        },
        ...waypoints.map((w) => ({
          type: 'Feature',
          properties: { label: w.label, type: w.type },
          geometry: { type: 'Point', coordinates: [w.lng, w.lat] },
        })),
      ],
    },
    null,
    2
  );
}

/**
 * TomTom Itinerary (.itn) format for TomTom Rider / GO / Plan.TomTom.com
 */
export function buildTomTomITN(waypoints: Waypoint[]): string {
  return (
    waypoints
      .map((w, idx) => {
        const lonInt = Math.round(w.lng * 100000);
        const latInt = Math.round(w.lat * 100000);
        const cleanLabel = (w.label || `Punkt ${idx + 1}`).replace(/\|/g, ' ').replace(/[^\x20-\x7EäöüÄÖÜß]/g, '').trim();
        const type = idx === 0 ? 4 : idx === waypoints.length - 1 ? 2 : 0;
        return `${lonInt}|${latInt}|${cleanLabel || `Punkt ${idx + 1}`}|${type}|`;
      })
      .join('\r\n') + '\r\n'
  );
}

export function downloadRouteFormat(
  format: 'gpx' | 'tcx' | 'fit' | 'itn' | 'kml' | 'geojson',
  routeName: string,
  route: ComputedRoute,
  waypoints: Waypoint[],
  hazards: RouteHazard[],
  prefs?: RoutePreferences
): void {
  // Inside native macOS Freizeit-Board.app WKWebView, blob: downloads fail with a Finder error.
  // Hand off cleanly to https://routing.vjbackhaus.de/?dl=<format>#route=... so macOS opens real Safari
  // (cross-origin guaranteed!) and saves the file directly into ~/Downloads!
  if (isMacFreizeitWebApp() && prefs) {
    const shareUrl = buildShareableRouteUrl(routeName, waypoints, prefs);
    const hashPart = shareUrl.split('#')[1] || '';
    const handoffUrl = `https://routing.vjbackhaus.de/?dl=${format}#${hashPart}`;
    window.open(handoffUrl, '_blank', 'noopener,noreferrer');
    return;
  }

  const base = sanitizeFilename(routeName);
  if (format === 'gpx') {
    const content = buildGPX(routeName, route, waypoints, hazards);
    void triggerFileDownload(new Blob([content], { type: 'application/gpx+xml' }), `${base}.gpx`);
  } else if (format === 'tcx') {
    const content = buildTCX(routeName, route);
    void triggerFileDownload(new Blob([content], { type: 'application/vnd.garmin.tcx+xml' }), `${base}.tcx`);
  } else if (format === 'fit') {
    const bytes = buildFIT(routeName, route);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    void triggerFileDownload(new Blob([buffer], { type: 'application/octet-stream' }), `${base}.fit`);
  } else if (format === 'itn') {
    const content = buildTomTomITN(waypoints);
    void triggerFileDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), `${base}.itn`);
  } else if (format === 'kml') {
    const content = buildKML(routeName, route);
    void triggerFileDownload(new Blob([content], { type: 'application/vnd.google-earth.kml+xml' }), `${base}.kml`);
  } else {
    const content = buildGeoJSON(routeName, route, waypoints);
    void triggerFileDownload(new Blob([content], { type: 'application/geo+json' }), `${base}.geojson`);
  }
}

/**
 * Direct deep-links to external navigation apps
 */
export function buildGoogleMapsUrl(waypoints: Waypoint[], mode: RoutePreferences['mode']): string {
  if (waypoints.length < 2) return 'https://www.google.com/maps';
  const origin = `${waypoints[0].lat.toFixed(6)},${waypoints[0].lng.toFixed(6)}`;
  const dest = `${waypoints[waypoints.length - 1].lat.toFixed(6)},${waypoints[waypoints.length - 1].lng.toFixed(6)}`;
  const mid = waypoints
    .slice(1, -1)
    .slice(0, 8)
    .map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
    .join('|');
  const travelmode = mode === 'roadbike' ? 'bicycling' : 'driving';
  const params = new URLSearchParams({
    api: '1',
    origin,
    destination: dest,
    travelmode,
  });
  if (mid) params.set('waypoints', mid);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildAppleMapsUrl(waypoints: Waypoint[], mode: RoutePreferences['mode']): string {
  if (waypoints.length < 2) return 'https://maps.apple.com/';
  const saddr = `${waypoints[0].lat.toFixed(6)},${waypoints[0].lng.toFixed(6)}`;
  const stops = waypoints
    .slice(1)
    .map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
    .join('+to:');
  const dirflg = mode === 'roadbike' ? 'b' : 'd';
  return `https://maps.apple.com/?saddr=${saddr}&daddr=${stops}&dirflg=${dirflg}`;
}

export function buildTomTomPlanUrl(waypoints: Waypoint[]): string {
  if (waypoints.length === 0) return 'https://plan.tomtom.com/de';
  const focus = waypoints[Math.floor(waypoints.length / 2)];
  return `https://plan.tomtom.com/de?p=${focus.lat.toFixed(5)},${focus.lng.toFixed(5)},11z`;
}

/**
 * Compact URL hash for QR-Code / iPhone instant transfer (opens exact route on iPhone -> 1-tap Wahoo ELEMNT / GPX)
 */
export function buildShareableRouteUrl(
  routeName: string,
  waypoints: Waypoint[],
  prefs: RoutePreferences
): string {
  const payload = {
    n: routeName.slice(0, 60),
    m: prefs.mode,
    s: prefs.subProfile,
    w: waypoints.map((w) => [
      Math.round(w.lat * 100000) / 100000,
      Math.round(w.lng * 100000) / 100000,
      w.label.slice(0, 28),
    ]),
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#route=${encoded}`;
}

export function parseShareableRouteHash(hash: string): {
  name: string;
  mode: RoutePreferences['mode'];
  subProfile: RoutePreferences['subProfile'];
  waypoints: Waypoint[];
} | null {
  if (!hash.startsWith('#route=')) return null;
  try {
    const raw = hash.slice(7);
    const json = decodeURIComponent(escape(atob(raw)));
    const payload = JSON.parse(json);
    if (!Array.isArray(payload.w) || payload.w.length < 2) return null;
    const waypoints: Waypoint[] = payload.w.map((item: [number, number, string], idx: number, arr: any[]) => ({
      id: `shared-${idx}-${Date.now()}`,
      lat: item[0],
      lng: item[1],
      label: item[2] || `Punkt ${idx + 1}`,
      type: idx === 0 ? 'start' : idx === arr.length - 1 ? 'end' : 'via',
    }));
    return {
      name: payload.n || 'Geteilte Route',
      mode: payload.m || 'roadbike',
      subProfile: payload.s || 'rb_lowtraffic',
      waypoints,
    };
  } catch {
    return null;
  }
}

/**
 * Wahoo Cloud API OAuth2 + Direct Route Push Helper
 */
export function buildWahooOAuthUrl(clientId: string): string {
  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'routes_write user_read',
  });
  return `https://api.wahooligan.com/oauth/authorize?${params.toString()}`;
}

export async function pushRouteToWahooCloud(
  routeName: string,
  route: ComputedRoute,
  accessToken: string,
  proxyUrl?: string
): Promise<{ ok: boolean; message: string }> {
  const fitBytes = buildFIT(routeName, route);
  let binary = '';
  for (let i = 0; i < fitBytes.length; i++) binary += String.fromCharCode(fitBytes[i]);
  const base64Fit = `data:application/octet-stream;base64,${btoa(binary)}`;

  const endpoint = proxyUrl?.trim()
    ? `${proxyUrl.replace(/\/$/, '')}/v1/routes`
    : 'https://api.wahooligan.com/v1/routes';

  const body = new URLSearchParams({
    'route[file]': base64Fit,
    'route[filename]': `${sanitizeFilename(routeName)}.fit`,
    'route[external_id]': `apexroute-${Date.now()}`,
    'route[provider_updated_at]': new Date().toISOString(),
    'route[name]': routeName || 'ApexRoute Tour',
    'route[workout_type_family_id]': '0', // Cycling
    'route[start_lat]': route.points[0].lat.toFixed(6),
    'route[start_lng]': route.points[0].lng.toFixed(6),
    'route[distance]': String(Math.round(route.distanceMeters)),
    'route[ascent]': String(Math.round(route.elevationGain)),
    'route[descent]': String(Math.round(route.elevationLoss)),
  });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken.trim()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return {
      ok: false,
      message: `Wahoo API Fehler (${res.status}): ${txt.slice(0, 140) || 'Token oder CORS-Proxy prüfen.'}`,
    };
  }

  return {
    ok: true,
    message: 'Route erfolgreich an Wahoo ELEMNT Cloud gesendet! Sie erscheint automatisch auf deinem Wahoo.',
  };
}
