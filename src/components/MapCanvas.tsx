import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { ComputedRoute, MapLayerId, NoGoZone, RouteHazard, RoutePoint, VehicleMode, Waypoint } from '../types';

interface MapCanvasProps {
  mapLayer: MapLayerId;
  mode: VehicleMode;
  waypoints: Waypoint[];
  route: ComputedRoute | null;
  hazards: RouteHazard[];
  noGoZones: NoGoZone[];
  hoverPoint: RoutePoint | null;
  colorBySlope: boolean;
  placeNoGoMode: boolean;
  focusTarget: { lat: number; lng: number; zoom?: number; ts: number } | null;
  onMapClick: (lat: number, lng: number) => void;
  onWaypointDrag: (id: string, lat: number, lng: number) => void;
  onAddHazardNoGo: (hazard: RouteHazard) => void;
  onRemoveNoGo: (id: string) => void;
}

const TILE_LAYERS: Record<MapLayerId, { url: string; attribution: string; maxZoom: number }> = {
  cyclosm: {
    url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap · CyclOSM',
    maxZoom: 20,
  },
  osm: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  },
  topo: {
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap · OpenTopoMap',
    maxZoom: 17,
  },
  dark: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '© OpenStreetMap · CARTO',
    maxZoom: 20,
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri World Imagery',
    maxZoom: 19,
  },
};

function modeColor(mode: VehicleMode): string {
  if (mode === 'roadbike') return '#38bdf8';
  if (mode === 'motorcycle') return '#f97316';
  return '#10b981';
}

function slopeColor(grade: number): string {
  if (grade >= 10) return '#ef4444';
  if (grade >= 6) return '#f97316';
  if (grade >= 3) return '#eab308';
  if (grade <= -6) return '#6366f1';
  return '#22c55e';
}

function hazardEmoji(cat: RouteHazard['category']): string {
  switch (cat) {
    case 'closure':
      return '⛔';
    case 'construction':
      return '🚧';
    case 'detour':
      return '↪️';
    case 'surface':
      return '🪨';
    case 'crossing':
      return '🚆';
    case 'pass':
      return '⛰️';
    case 'water':
      return '💧';
    case 'fuel':
      return '⛽';
    default:
      return '⚠️';
  }
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  mapLayer,
  mode,
  waypoints,
  route,
  hazards,
  noGoZones,
  hoverPoint,
  colorBySlope,
  placeNoGoMode,
  focusTarget,
  onMapClick,
  onWaypointDrag,
  onAddHazardNoGo,
  onRemoveNoGo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const waypointLayerRef = useRef<L.LayerGroup | null>(null);
  const hazardLayerRef = useRef<L.LayerGroup | null>(null);
  const noGoLayerRef = useRef<L.LayerGroup | null>(null);
  const hoverMarkerRef = useRef<L.CircleMarker | null>(null);

  const clickCbRef = useRef(onMapClick);
  clickCbRef.current = onMapClick;
  const dragCbRef = useRef(onWaypointDrag);
  dragCbRef.current = onWaypointDrag;
  const addHazardNoGoRef = useRef(onAddHazardNoGo);
  addHazardNoGoRef.current = onAddHazardNoGo;
  const removeNoGoRef = useRef(onRemoveNoGo);
  removeNoGoRef.current = onRemoveNoGo;

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [48.137, 11.576], // Munich / Alpine foothills default
      zoom: 10,
      zoomControl: true,
    });

    routeLayerRef.current = L.layerGroup().addTo(map);
    noGoLayerRef.current = L.layerGroup().addTo(map);
    hazardLayerRef.current = L.layerGroup().addTo(map);
    waypointLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      clickCbRef.current(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update cursor style for No-Go placement mode
  useEffect(() => {
    if (!containerRef.current) return;
    containerRef.current.style.cursor = placeNoGoMode ? 'crosshair' : '';
  }, [placeNoGoMode]);

  // Switch Tile Layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[mapLayer] || TILE_LAYERS.cyclosm;
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }, [mapLayer]);

  // Render Route Polyline
  useEffect(() => {
    const group = routeLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (!route || route.points.length < 2) return;

    const latlngs = route.points.map((p) => [p.lat, p.lng] as [number, number]);

    // Dark outer casing for high contrast on all map styles
    L.polyline(latlngs, {
      color: '#06090f',
      weight: 8,
      opacity: 0.78,
      lineJoin: 'round',
    }).addTo(group);

    if (colorBySlope) {
      // Group consecutive segments of similar slope color for smooth performance
      let segStart = 0;
      let curColor = slopeColor(route.points[0].grade);
      for (let i = 1; i < route.points.length; i++) {
        const c = slopeColor(route.points[i].grade);
        if (c !== curColor || i === route.points.length - 1) {
          const slice = route.points.slice(segStart, i + 1).map((p) => [p.lat, p.lng] as [number, number]);
          L.polyline(slice, { color: curColor, weight: 5, opacity: 0.96 }).addTo(group);
          segStart = i;
          curColor = c;
        }
      }
    } else {
      L.polyline(latlngs, {
        color: modeColor(mode),
        weight: 5,
        opacity: 0.96,
        lineJoin: 'round',
      }).addTo(group);
    }

    const bounds = L.latLngBounds(latlngs);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
    }
  }, [route, mode, colorBySlope]);

  // Render Waypoints
  useEffect(() => {
    const group = waypointLayerRef.current;
    if (!group) return;
    group.clearLayers();

    waypoints.forEach((wp, idx) => {
      const bg = wp.type === 'start' ? '#22c55e' : wp.type === 'end' ? '#f97316' : '#38bdf8';
      const labelText = wp.type === 'start' ? 'S' : wp.type === 'end' ? 'Z' : String(idx);

      const icon = L.divIcon({
        className: 'apex-wp-icon',
        html: `<div style="width:28px;height:28px;border-radius:50%;background:${bg};color:#06101c;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;border:2.5px solid #0b0f17;box-shadow:0 3px 10px rgba(0,0,0,0.55);cursor:grab;">${labelText}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker([wp.lat, wp.lng], { icon, draggable: true }).addTo(group);
      marker.bindTooltip(`${labelText}: ${wp.label}`, { direction: 'top', offset: [0, -14] });
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        dragCbRef.current(wp.id, pos.lat, pos.lng);
      });
    });
  }, [waypoints]);

  // Render No-Go Zones
  useEffect(() => {
    const group = noGoLayerRef.current;
    if (!group) return;
    group.clearLayers();

    noGoZones.forEach((z) => {
      const circle = L.circle([z.lat, z.lng], {
        radius: z.radiusMeters,
        color: '#ef4444',
        fillColor: '#ef4444',
        fillOpacity: 0.22,
        weight: 2,
        dashArray: '6 5',
      }).addTo(group);

      const popupEl = document.createElement('div');
      popupEl.style.fontSize = '12px';
      popupEl.innerHTML = `<div style="font-weight:700;color:#fca5a5;margin-bottom:4px;">⛔ Sperrzone (${z.radiusMeters} m)</div>
        <div style="color:#cbd5e1;margin-bottom:8px;">${z.reason}</div>`;
      const btn = document.createElement('button');
      btn.textContent = 'Sperrzone entfernen';
      btn.style.cssText =
        'background:#ef4444;color:white;border:none;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:600;cursor:pointer;';
      btn.onclick = () => {
        removeNoGoRef.current(z.id);
        circle.closePopup();
      };
      popupEl.appendChild(btn);
      circle.bindPopup(popupEl);
    });
  }, [noGoZones]);

  // Render Hazards & POIs
  useEffect(() => {
    const group = hazardLayerRef.current;
    if (!group) return;
    group.clearLayers();

    hazards.forEach((h) => {
      const border = h.severity === 'critical' ? '#ef4444' : h.severity === 'warning' ? '#f59e0b' : '#38bdf8';
      const icon = L.divIcon({
        className: 'apex-hazard-icon',
        html: `<div style="width:26px;height:26px;border-radius:8px;background:#0f172a;border:2px solid ${border};display:flex;align-items:center;justify-content:center;font-size:13px;box-shadow:0 3px 10px rgba(0,0,0,0.5);">${hazardEmoji(h.category)}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      const marker = L.marker([h.lat, h.lng], { icon }).addTo(group);
      const popupEl = document.createElement('div');
      popupEl.style.maxWidth = '230px';
      popupEl.style.fontSize = '12px';
      popupEl.innerHTML = `<div style="font-weight:700;margin-bottom:4px;">${hazardEmoji(h.category)} ${h.title}</div>
        <div style="color:#94a3b8;margin-bottom:6px;line-height:1.35;">${h.description}</div>
        <div style="font-size:11px;color:#64748b;margin-bottom:8px;">Quelle: ${h.source} · ${h.distanceToRouteMeters} m zur Route</div>`;

      if (h.severity !== 'info') {
        const btn = document.createElement('button');
        btn.textContent = '↪ Umleiten (Sperrzone setzen)';
        btn.style.cssText =
          'background:#f97316;color:#0b0f17;border:none;border-radius:6px;padding:5px 9px;font-size:11.5px;font-weight:700;cursor:pointer;width:100%;';
        btn.onclick = () => {
          addHazardNoGoRef.current(h);
          marker.closePopup();
        };
        popupEl.appendChild(btn);
      }

      marker.bindPopup(popupEl);
    });
  }, [hazards]);

  // Sync Hover Marker from Elevation Chart
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!hoverPoint) {
      if (hoverMarkerRef.current) {
        map.removeLayer(hoverMarkerRef.current);
        hoverMarkerRef.current = null;
      }
      return;
    }

    if (!hoverMarkerRef.current) {
      hoverMarkerRef.current = L.circleMarker([hoverPoint.lat, hoverPoint.lng], {
        radius: 7,
        color: '#ffffff',
        fillColor: '#38bdf8',
        fillOpacity: 1,
        weight: 2.5,
      }).addTo(map);
    } else {
      hoverMarkerRef.current.setLatLng([hoverPoint.lat, hoverPoint.lng]);
    }
  }, [hoverPoint]);

  // Pan/Zoom to focused hazard or waypoint
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom ?? 15, { animate: true });
  }, [focusTarget]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
};
