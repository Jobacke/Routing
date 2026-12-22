export interface GeoSearchResult {
  id: string;
  label: string;
  sublabel: string;
  lat: number;
  lng: number;
}

/**
 * Fast place autocomplete via Komoot Photon API (OpenStreetMap data, no API key required).
 * Falls back to Nominatim if Photon is unavailable.
 */
export async function searchPlaces(query: string, biasLat?: number, biasLng?: number): Promise<GeoSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  // Check if user typed raw coordinates like "48.137, 11.576"
  const coordMatch = trimmed.match(/^(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lng = parseFloat(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return [
        {
          id: `coord-${lat}-${lng}`,
          label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          sublabel: 'GPS-Koordinate',
          lat,
          lng,
        },
      ];
    }
  }

  try {
    const params = new URLSearchParams({
      q: trimmed,
      limit: '6',
      lang: 'de',
    });
    if (biasLat !== undefined && biasLng !== undefined) {
      params.set('lat', biasLat.toFixed(4));
      params.set('lon', biasLng.toFixed(4));
    }

    const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      const features = Array.isArray(data.features) ? data.features : [];
      return features.map((f: any, idx: number) => {
        const props = f.properties || {};
        const [lng, lat] = f.geometry.coordinates;
        const primary =
          props.name ||
          [props.street, props.housenumber].filter(Boolean).join(' ') ||
          props.city ||
          props.county ||
          'Ort';
        const subParts = [
          props.street && props.name !== props.street
            ? [props.street, props.housenumber].filter(Boolean).join(' ')
            : null,
          [props.postcode, props.city || props.town || props.village].filter(Boolean).join(' '),
          props.state,
          props.country,
        ].filter(Boolean);
        return {
          id: `photon-${props.osm_id || idx}-${lat}-${lng}`,
          label: primary,
          sublabel: subParts.join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
        };
      });
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const params = new URLSearchParams({
      q: trimmed,
      format: 'json',
      limit: '6',
      'accept-language': 'de',
    });
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
    if (!res.ok) return [];
    const items = await res.json();
    return items.map((item: any) => {
      const parts = String(item.display_name || '').split(',').map((s: string) => s.trim());
      return {
        id: `nom-${item.place_id}`,
        label: parts[0] || trimmed,
        sublabel: parts.slice(1, 4).join(', '),
        lat: parseFloat(item.lat),
        lng: parseFloat(item.lon),
      };
    });
  } catch {
    return [];
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&lang=de`
    );
    if (res.ok) {
      const data = await res.json();
      const props = data.features?.[0]?.properties;
      if (props) {
        const street = [props.street, props.housenumber].filter(Boolean).join(' ');
        const place = props.name || street || props.city || props.town || props.village;
        const city = props.city || props.town || props.village;
        if (place && city && place !== city) return `${place}, ${city}`;
        if (place) return place;
      }
    }
  } catch {
    // Fallback below
  }
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}
