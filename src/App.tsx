import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bike,
  Bookmark,
  Car,
  Cloud,
  CloudOff,
  Compass,
  Download,
  Gauge,
  Home,
  Layers,
  Loader2,
  MapPin,
  Menu,
  Navigation,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AppSettings,
  ComputedRoute,
  DEFAULT_PREFERENCES,
  MapLayerId,
  NoGoZone,
  RouteHazard,
  RoutePoint,
  RoutePreferences,
  SavedRoute,
  SUB_PROFILES,
  VehicleMode,
  Waypoint,
} from './types';
import { APP_NAME, APP_VERSION } from './version';
import { GeoSearchResult, reverseGeocode, searchPlaces } from './services/geocoding';
import { calculateRoute } from './services/routing';
import { scanRouteHazards } from './services/hazards';
import { downloadRouteFormat, parseShareableRouteHash } from './services/exporters';
import {
  CloudUser,
  deleteLocalRoute,
  deleteRouteFromCloud,
  getAllLocalRoutes,
  isFirebaseConfigured,
  loadSettings,
  saveHomeLocationToCloud,
  saveLocalRoute,
  saveSettings,
  signInWithEmailFirebase,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeFirebaseAuth,
  syncRoutesWithCloud,
  upsertRouteToCloud,
} from './services/storage';
import { MapCanvas } from './components/MapCanvas';
import { ElevationChart } from './components/ElevationChart';
import { ExportModal } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';

interface DemoTemplate {
  name: string;
  mode: VehicleMode;
  subProfile: RoutePreferences['subProfile'];
  waypoints: Array<{ lat: number; lng: number; label: string }>;
}

const DEMO_TEMPLATES: DemoTemplate[] = [
  {
    name: 'Rennrad: München → Tegernsee (Wenig Verkehr)',
    mode: 'roadbike',
    subProfile: 'rb_lowtraffic',
    waypoints: [
      { lat: 48.0956, lng: 11.5462, label: 'München-Solln' },
      { lat: 47.8825, lng: 11.6122, label: 'Dietramszell' },
      { lat: 47.7095, lng: 11.7582, label: 'Tegernsee' },
    ],
  },
  {
    name: 'Motorrad: Schwarzwaldhochstraße (Kurvenreich)',
    mode: 'motorcycle',
    subProfile: 'mc_curvy',
    waypoints: [
      { lat: 48.7606, lng: 8.2397, label: 'Baden-Baden' },
      { lat: 48.6001, lng: 8.2038, label: 'Mummelsee' },
      { lat: 48.4633, lng: 8.4112, label: 'Freudenstadt' },
    ],
  },
  {
    name: 'Auto: Alpen-Panoramatour Kesselberg',
    mode: 'car',
    subProfile: 'car_scenic',
    waypoints: [
      { lat: 47.6584, lng: 11.3679, label: 'Kochel am See' },
      { lat: 47.5944, lng: 11.3511, label: 'Walchensee' },
      { lat: 47.4917, lng: 11.0955, label: 'Garmisch-Partenkirchen' },
    ],
  },
];

function retypeWaypoints(wps: Waypoint[]): Waypoint[] {
  return wps.map((w, idx) => ({
    ...w,
    type: idx === 0 ? 'start' : idx === wps.length - 1 ? 'end' : 'via',
  }));
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [mode, setMode] = useState<VehicleMode>('roadbike');
  const [prefs, setPrefs] = useState<RoutePreferences>(DEFAULT_PREFERENCES.roadbike);
  const [mapLayer, setMapLayer] = useState<MapLayerId>(() => loadSettings().defaultMapLayer || 'cyclosm');
  const [routeName, setRouteName] = useState<string>('Neue Route');
  const [routeNotes, setRouteNotes] = useState<string>('');
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);

  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [noGoZones, setNoGoZones] = useState<NoGoZone[]>([]);
  const [computedRoute, setComputedRoute] = useState<ComputedRoute | null>(null);
  const [hazards, setHazards] = useState<RouteHazard[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);

  const [routingBusy, setRoutingBusy] = useState(false);
  const [hazardBusy, setHazardBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [sidebarTab, setSidebarTab] = useState<'plan' | 'hazards' | 'saved'>('plan');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [colorBySlope, setColorBySlope] = useState(false);
  const [placeNoGoMode, setPlaceNoGoMode] = useState(false);
  const [hoverPoint, setHoverPoint] = useState<RoutePoint | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom?: number; ts: number } | null>(null);

  const [showExportModal, setShowExportModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Search autocomplete state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeoSearchResult[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);

  // Saved routes filter
  const [savedFilterMode, setSavedFilterMode] = useState<'all' | VehicleMode>('all');
  const [savedSearch, setSavedSearch] = useState('');
  const [hazardFilter, setHazardFilter] = useState<'all' | 'critical' | 'poi'>('all');
  const [syncBusy, setSyncBusy] = useState(false);
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const routeCalcSeqRef = useRef(0);
  const autoOpenExportFromQrRef = useRef(false);
  const autoDownloadFormatRef = useRef<'gpx' | 'tcx' | 'fit' | 'itn' | 'kml' | 'geojson' | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3400);
  }, []);

  // Update CSS accent variable per mode
  useEffect(() => {
    const accent = mode === 'roadbike' ? '#38bdf8' : mode === 'motorcycle' ? '#f97316' : '#10b981';
    document.documentElement.style.setProperty('--accent', accent);
  }, [mode]);

  // Initial load: local saved routes, optional ?mode= deep-link, shared URL hash, or auto-start at Home
  useEffect(() => {
    getAllLocalRoutes().then((list) => setSavedRoutes(list));

    const urlParams = new URLSearchParams(window.location.search);
    const modeParam = urlParams.get('mode');
    if (modeParam === 'roadbike' || modeParam === 'motorcycle' || modeParam === 'car') {
      setMode(modeParam);
      setPrefs(DEFAULT_PREFERENCES[modeParam]);
      if (modeParam === 'roadbike') setMapLayer('cyclosm');
      else if (modeParam === 'motorcycle') setMapLayer('topo');
      else setMapLayer('osm');
    }

    const dlParam = urlParams.get('dl');
    if (
      dlParam === 'gpx' ||
      dlParam === 'tcx' ||
      dlParam === 'fit' ||
      dlParam === 'itn' ||
      dlParam === 'kml' ||
      dlParam === 'geojson'
    ) {
      autoDownloadFormatRef.current = dlParam;
    }

    const parsed = parseShareableRouteHash(window.location.hash);
    if (parsed) {
      if (!autoDownloadFormatRef.current) {
        autoOpenExportFromQrRef.current = true;
      }
      setSidebarOpen(false);
      setMode(parsed.mode);
      setPrefs({ ...DEFAULT_PREFERENCES[parsed.mode], subProfile: parsed.subProfile });
      setRouteName(parsed.name);
      setWaypoints(parsed.waypoints);
      showToast(
        autoDownloadFormatRef.current
          ? `Datei (.${autoDownloadFormatRef.current}) wird in Downloads gespeichert…`
          : `Route „${parsed.name}“ geladen – Export öffnet automatisch…`
      );
    } else {
      const initialSettings = loadSettings();
      if (initialSettings.homeLocation && initialSettings.autoStartAtHome) {
        const hl = initialSettings.homeLocation;
        const wpId = `wp-home-${Date.now()}`;
        setWaypoints([
          {
            id: wpId,
            lat: hl.lat,
            lng: hl.lng,
            label: `🏠 ${hl.label}`,
            type: 'start',
          },
        ]);
        setFocusTarget({ lat: hl.lat, lng: hl.lng, zoom: 12, ts: Date.now() });

        // If previously saved home address has no city yet (no comma), enrich it once via reverse geocoding
        if (!hl.label.includes(',')) {
          reverseGeocode(hl.lat, hl.lng).then((resolved) => {
            if (resolved && resolved.includes(',')) {
              const cityPart = resolved.split(',').slice(1).join(',').trim();
              if (cityPart && !hl.label.toLowerCase().includes(cityPart.toLowerCase())) {
                const enriched = { ...hl, label: `${hl.label}, ${cityPart}` };
                const updatedSettings = { ...initialSettings, homeLocation: enriched };
                setSettings(updatedSettings);
                saveSettings(updatedSettings);
                setWaypoints((prev) =>
                  prev.map((w) => (w.id === wpId ? { ...w, label: `🏠 ${enriched.label}` } : w))
                );
              }
            }
          });
        }
      }
    }
  }, [showToast]);

  // Subscribe to Firebase Google Auth state when Firebase is configured
  useEffect(() => {
    let unsub: (() => void) | null = null;
    let active = true;
    subscribeFirebaseAuth(settings.firebaseConfig, (user) => {
      if (!active) return;
      setCloudUser(user);
    }).then((fn) => {
      if (!active) fn();
      else unsub = fn;
    });
    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, [settings.firebaseConfig]);

  // Auto-sync with Firebase Firestore once signed in with Google
  useEffect(() => {
    if (cloudUser && isFirebaseConfigured(settings.firebaseConfig)) {
      syncRoutesWithCloud(settings, cloudUser).then((res) => {
        if (res.ok) {
          setSavedRoutes(res.routes);
          if (res.cloudHomeLocation && !settings.homeLocation) {
            const nextSettings = { ...settings, homeLocation: res.cloudHomeLocation };
            setSettings(nextSettings);
            saveSettings(nextSettings);
            if (nextSettings.autoStartAtHome && waypoints.length === 0) {
              const hl = res.cloudHomeLocation;
              setWaypoints([
                {
                  id: `wp-home-${Date.now()}`,
                  lat: hl.lat,
                  lng: hl.lng,
                  label: `🏠 ${hl.label}`,
                  type: 'start',
                },
              ]);
              setFocusTarget({ lat: hl.lat, lng: hl.lng, zoom: 12, ts: Date.now() });
            }
          }
        }
      });
    }
  }, [cloudUser]);

  // Debounced place search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchBusy(true);
      const lastWp = waypoints[waypoints.length - 1];
      const res = await searchPlaces(q, lastWp?.lat, lastWp?.lng);
      setSearchResults(res);
      setSearchBusy(false);
    }, 320);
    return () => clearTimeout(timer);
  }, [searchQuery, waypoints]);

  // Auto-calculate route whenever waypoints, prefs, or noGoZones change
  useEffect(() => {
    if (waypoints.length < 2) {
      setComputedRoute(null);
      setHazards([]);
      setRouteError(null);
      return;
    }

    const seq = ++routeCalcSeqRef.current;
    const timer = setTimeout(async () => {
      setRoutingBusy(true);
      setRouteError(null);
      try {
        const result = await calculateRoute(waypoints, prefs, noGoZones, settings);
        if (seq !== routeCalcSeqRef.current) return;
        setComputedRoute(result);
        setRoutingBusy(false);

        if (autoDownloadFormatRef.current) {
          const fmt = autoDownloadFormatRef.current;
          autoDownloadFormatRef.current = null;
          downloadRouteFormat(fmt, routeName, result, waypoints, []);
          showToast(`✓ ${fmt.toUpperCase()}-Datei in Downloads gespeichert`);
          try {
            window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
          } catch {
            // ignore
          }
        } else if (autoOpenExportFromQrRef.current) {
          autoOpenExportFromQrRef.current = false;
          setSidebarOpen(false);
          setShowExportModal(true);
        }

        // Trigger background hazard / construction / closure scan
        setHazardBusy(true);
        const foundHazards = await scanRouteHazards(result.points, prefs.mode, settings);
        if (seq !== routeCalcSeqRef.current) return;
        setHazards(foundHazards);
        setHazardBusy(false);
      } catch (err: any) {
        if (seq !== routeCalcSeqRef.current) return;
        setRouteError(err?.message || 'Route konnte nicht berechnet werden.');
        setRoutingBusy(false);
        setHazardBusy(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [waypoints, prefs, noGoZones, settings]);

  const handleSwitchMode = (nextMode: VehicleMode) => {
    setMode(nextMode);
    setPrefs(DEFAULT_PREFERENCES[nextMode]);
    if (nextMode === 'roadbike') setMapLayer('cyclosm');
    else if (nextMode === 'motorcycle') setMapLayer('topo');
    else setMapLayer('osm');
  };

  const handleAddSearchResult = (item: GeoSearchResult) => {
    const cityHint = item.sublabel
      ? item.sublabel
          .split(',')
          .map((s) => s.trim())
          .find((s) => s && s.toLowerCase() !== item.label.trim().toLowerCase())
      : '';
    const fullLabel = cityHint ? `${item.label}, ${cityHint}` : item.label;
    setWaypoints((prev) =>
      retypeWaypoints([
        ...prev,
        {
          id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          lat: item.lat,
          lng: item.lng,
          label: fullLabel,
          type: 'end',
        },
      ])
    );
    setSearchQuery('');
    setSearchResults([]);
    setFocusTarget({ lat: item.lat, lng: item.lng, zoom: 13, ts: Date.now() });
  };

  const handleMapClick = useCallback(
    async (lat: number, lng: number) => {
      if (placeNoGoMode) {
        const newZone: NoGoZone = {
          id: `nogo-${Date.now()}`,
          lat,
          lng,
          radiusMeters: 220,
          reason: 'Manuelle Sperrzone / Umleitung',
          source: 'manual',
        };
        setNoGoZones((prev) => [...prev, newZone]);
        setPlaceNoGoMode(false);
        showToast('Sperrzone gesetzt – Route wird neu berechnet');
        return;
      }

      const tempId = `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setWaypoints((prev) =>
        retypeWaypoints([
          ...prev,
          {
            id: tempId,
            lat,
            lng,
            label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
            type: 'end',
          },
        ])
      );

      const label = await reverseGeocode(lat, lng);
      setWaypoints((prev) => prev.map((w) => (w.id === tempId ? { ...w, label } : w)));
    },
    [placeNoGoMode, showToast]
  );

  const handleWaypointDrag = useCallback(async (id: string, lat: number, lng: number) => {
    setWaypoints((prev) => prev.map((w) => (w.id === id ? { ...w, lat, lng } : w)));
    const label = await reverseGeocode(lat, lng);
    setWaypoints((prev) => prev.map((w) => (w.id === id ? { ...w, label } : w)));
  }, []);

  const moveWaypoint = (idx: number, dir: -1 | 1) => {
    setWaypoints((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return retypeWaypoints(copy);
    });
  };

  const removeWaypoint = (id: string) => {
    setWaypoints((prev) => retypeWaypoints(prev.filter((w) => w.id !== id)));
  };

  const reverseRoute = () => {
    setWaypoints((prev) => retypeWaypoints([...prev].reverse()));
  };

  const resetWaypointsWithHome = () => {
    setNoGoZones([]);
    setEditingRouteId(null);
    setRouteName('Neue Route');
    if (settings.homeLocation && settings.autoStartAtHome) {
      const hl = settings.homeLocation;
      setWaypoints([
        {
          id: `wp-home-${Date.now()}`,
          lat: hl.lat,
          lng: hl.lng,
          label: `🏠 ${hl.label}`,
          type: 'start',
        },
      ]);
      setFocusTarget({ lat: hl.lat, lng: hl.lng, zoom: 12, ts: Date.now() });
    } else {
      setWaypoints([]);
    }
  };

  const addHomeAsWaypoint = (position: 'start' | 'end') => {
    if (!settings.homeLocation) {
      setShowSettingsModal(true);
      return;
    }
    const hl = settings.homeLocation;
    const wp: Waypoint = {
      id: `wp-home-${Date.now()}`,
      lat: hl.lat,
      lng: hl.lng,
      label: `🏠 ${hl.label}`,
      type: position,
    };
    setWaypoints((prev) => retypeWaypoints(position === 'start' ? [wp, ...prev] : [...prev, wp]));
    setFocusTarget({ lat: hl.lat, lng: hl.lng, zoom: 12, ts: Date.now() });
  };
  const makeRoundTrip = () => {
    if (waypoints.length < 2) return;
    const start = waypoints[0];
    setWaypoints((prev) =>
      retypeWaypoints([
        ...prev,
        {
          id: `wp-ret-${Date.now()}`,
          lat: start.lat,
          lng: start.lng,
          label: `${start.label} (Rückkehr)`,
          type: 'end',
        },
      ])
    );
  };

  const handleAddHazardNoGo = useCallback(
    (h: RouteHazard) => {
      setNoGoZones((prev) => [
        ...prev,
        {
          id: `nogo-h-${Date.now()}`,
          lat: h.lat,
          lng: h.lng,
          radiusMeters: h.category === 'closure' ? 280 : 180,
          reason: h.title,
          source: 'hazard',
        },
      ]);
      showToast(`Umleitung aktiv: ${h.title}`);
    },
    [showToast]
  );

  const handleRemoveNoGo = useCallback((id: string) => {
    setNoGoZones((prev) => prev.filter((z) => z.id !== id));
  }, []);

  const handleSaveRoute = async () => {
    if (!computedRoute || waypoints.length < 2) return;
    const now = new Date().toISOString();
    const id = editingRouteId || `route-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const existing = savedRoutes.find((r) => r.id === id);

    const record: SavedRoute = {
      id,
      name: routeName.trim() || `${waypoints[0].label} → ${waypoints[waypoints.length - 1].label}`,
      notes: routeNotes.trim(),
      tags: [prefs.mode, prefs.subProfile],
      favorite: existing?.favorite ?? false,
      mode: prefs.mode,
      preferences: prefs,
      waypoints,
      noGoZones,
      summary: {
        distanceMeters: computedRoute.distanceMeters,
        durationSeconds: computedRoute.durationSeconds,
        elevationGain: computedRoute.elevationGain,
        maxGrade: computedRoute.maxGrade,
        curvinessScore: computedRoute.curvinessScore,
        engine: computedRoute.engine,
      },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await saveLocalRoute(record);
    setEditingRouteId(id);

    let cloudSynced = false;
    if (cloudUser && isFirebaseConfigured(settings.firebaseConfig)) {
      cloudSynced = await upsertRouteToCloud(record, settings, cloudUser);
      if (cloudSynced) {
        record.syncedAt = new Date().toISOString();
        await saveLocalRoute(record);
      }
    }

    const updatedList = await getAllLocalRoutes();
    setSavedRoutes(updatedList);
    showToast(cloudSynced ? 'Route lokal & in Firebase Cloud gespeichert' : 'Route lokal gespeichert');
  };

  const handleLoadSavedRoute = (r: SavedRoute) => {
    setMode(r.mode);
    setPrefs(r.preferences);
    setRouteName(r.name);
    setRouteNotes(r.notes || '');
    setWaypoints(r.waypoints);
    setNoGoZones(r.noGoZones || []);
    setEditingRouteId(r.id);
    setSidebarTab('plan');
    showToast(`Route „${r.name}“ geladen`);
  };

  const handleDeleteSavedRoute = async (id: string) => {
    await deleteLocalRoute(id);
    if (cloudUser && isFirebaseConfigured(settings.firebaseConfig)) {
      await deleteRouteFromCloud(id, settings, cloudUser);
    }
    if (editingRouteId === id) setEditingRouteId(null);
    setSavedRoutes(await getAllLocalRoutes());
    showToast('Route gelöscht');
  };

  const handleToggleFavorite = async (r: SavedRoute) => {
    const updated: SavedRoute = { ...r, favorite: !r.favorite, updatedAt: new Date().toISOString() };
    await saveLocalRoute(updated);
    if (cloudUser && isFirebaseConfigured(settings.firebaseConfig)) {
      await upsertRouteToCloud(updated, settings, cloudUser);
    }
    setSavedRoutes(await getAllLocalRoutes());
  };

  const handleLoadDemo = (tpl: DemoTemplate) => {
    setMode(tpl.mode);
    setPrefs({ ...DEFAULT_PREFERENCES[tpl.mode], subProfile: tpl.subProfile });
    setRouteName(tpl.name);
    setRouteNotes('');
    setEditingRouteId(null);
    setNoGoZones([]);
    setWaypoints(
      retypeWaypoints(
        tpl.waypoints.map((w, idx) => ({
          id: `demo-${idx}-${Date.now()}`,
          lat: w.lat,
          lng: w.lng,
          label: w.label,
          type: 'via',
        }))
      )
    );
    setSidebarTab('plan');
  };

  const handleGoogleLogin = async (
    overrideSettings?: AppSettings,
    useRedirect = false
  ): Promise<{ ok: boolean; message: string }> => {
    const target = overrideSettings || settings;
    const res = await signInWithGoogleFirebase(target.firebaseConfig, useRedirect);
    showToast(res.message);
    if (res.ok && res.user) {
      setCloudUser(res.user);
      const synced = await syncRoutesWithCloud(target, res.user);
      setSavedRoutes(synced.routes);
    }
    return { ok: res.ok, message: res.message };
  };

  const handleEmailLogin = async (
    email: string,
    password: string,
    register: boolean
  ): Promise<{ ok: boolean; message: string }> => {
    const res = await signInWithEmailFirebase(settings.firebaseConfig, email, password, register);
    showToast(res.message);
    if (res.ok && res.user) {
      setCloudUser(res.user);
      const synced = await syncRoutesWithCloud(settings, res.user);
      setSavedRoutes(synced.routes);
    }
    return { ok: res.ok, message: res.message };
  };

  const handleGoogleLogout = async () => {
    await signOutFirebase(settings.firebaseConfig);
    setCloudUser(null);
    showToast('Abgemeldet');
  };

  const handleCheckForUpdate = async () => {
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) {
        showToast(`Version ${APP_VERSION} (Update-Prüfung nicht erreichbar)`);
        return;
      }
      const data = await res.json();
      const latest = String(data.version || '').startsWith('v') ? String(data.version) : `v${data.version}`;
      if (latest && latest !== APP_VERSION) {
        showToast(`Neue Version ${latest} gefunden – wird geladen…`);
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.update().catch(() => {})));
        }
        setTimeout(() => {
          window.location.reload();
        }, 450);
      } else {
        showToast(`ApexRoute ${APP_VERSION} ist bereits aktuell`);
      }
    } catch {
      showToast(`Version ${APP_VERSION} (offline)`);
    }
  };

  const handleSyncCloud = async () => {
    setSyncBusy(true);
    const res = await syncRoutesWithCloud(settings, cloudUser);
    setSavedRoutes(res.routes);
    setSyncBusy(false);
    showToast(res.message);
  };

  const handleExportBackupJson = () => {
    const blob = new Blob([JSON.stringify(savedRoutes, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apexroute-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handleImportBackupJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (r.id && r.waypoints) await saveLocalRoute(r);
        }
        setSavedRoutes(await getAllLocalRoutes());
        showToast(`${parsed.length} Routen importiert`);
      }
    } catch {
      showToast('Ungültige Backup-Datei');
    } finally {
      e.target.value = '';
    }
  };

  const criticalHazardCount = useMemo(
    () => hazards.filter((h) => h.onRoute && (h.severity === 'critical' || h.severity === 'warning')).length,
    [hazards]
  );

  const filteredHazards = useMemo(() => {
    if (hazardFilter === 'critical') return hazards.filter((h) => h.severity !== 'info');
    if (hazardFilter === 'poi') return hazards.filter((h) => h.severity === 'info');
    return hazards;
  }, [hazards, hazardFilter]);

  const filteredSavedRoutes = useMemo(() => {
    return savedRoutes.filter((r) => {
      if (savedFilterMode !== 'all' && r.mode !== savedFilterMode) return false;
      if (savedSearch.trim() && !r.name.toLowerCase().includes(savedSearch.toLowerCase())) return false;
      return true;
    });
  }, [savedRoutes, savedFilterMode, savedSearch]);

  const currentSubProfiles = useMemo(() => SUB_PROFILES.filter((p) => p.mode === mode), [mode]);
  const cloudConfigured = isFirebaseConfigured(settings.firebaseConfig);
  const isNearHome = (wp?: Waypoint) =>
    Boolean(
      wp &&
        settings.homeLocation &&
        Math.abs(wp.lat - settings.homeLocation.lat) < 0.0006 &&
        Math.abs(wp.lng - settings.homeLocation.lng) < 0.0006
    );
  const homeIsStart = isNearHome(waypoints[0]);
  const homeIsEnd = isNearHome(waypoints[waypoints.length - 1]);

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand">
          {window.location.pathname.includes('/routing') && (
            <a
              href="../"
              className="btn btn-sm"
              style={{ textDecoration: 'none', padding: '5px 8px' }}
              title="Zurück zum Freizeit-Board"
            >
              ←<span className="back-board-label"> Freizeit-Board</span>
            </a>
          )}
          <button className="btn btn-icon mobile-menu-btn" onClick={() => setSidebarOpen((o) => !o)} aria-label="Menü">
            <Menu size={16} />
          </button>
          <div className="brand-logo" style={{ padding: 0, overflow: 'hidden', background: '#181c22' }}>
            <img src="./icons/icon-192.png?v=2" alt="ApexRoute" style={{ width: 30, height: 30, display: 'block' }} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="brand-title">{APP_NAME}</span>
              <button
                type="button"
                className="version-pill"
                style={{ cursor: 'pointer' }}
                onClick={handleCheckForUpdate}
                title="Klicken zum Prüfen & Laden neuer Versionen"
              >
                {APP_VERSION}
              </button>
            </div>
          </div>
        </div>

        {/* 3-Mode Switcher */}
        <div className="mode-switcher" role="tablist" aria-label="Fahrzeugprofil">
          <button
            className={`mode-btn ${mode === 'roadbike' ? 'active-roadbike' : ''}`}
            onClick={() => handleSwitchMode('roadbike')}
          >
            <Bike size={15} /> <span>Rennrad</span>
          </button>
          <button
            className={`mode-btn ${mode === 'motorcycle' ? 'active-motorcycle' : ''}`}
            onClick={() => handleSwitchMode('motorcycle')}
          >
            <Gauge size={15} /> <span>Motorrad</span>
          </button>
          <button
            className={`mode-btn ${mode === 'car' ? 'active-car' : ''}`}
            onClick={() => handleSwitchMode('car')}
          >
            <Car size={15} /> <span>Auto</span>
          </button>
        </div>

        {/* Actions */}
        <div className="topbar-actions">
          <button
            className="btn"
            onClick={
              cloudUser
                ? handleSyncCloud
                : cloudConfigured
                  ? () => handleGoogleLogin()
                  : () => setShowSettingsModal(true)
            }
            title={
              cloudUser
                ? `Angemeldet als ${cloudUser.displayName || cloudUser.email} – klicken zum Synchronisieren`
                : cloudConfigured
                  ? 'Mit Google anmelden (Firebase Cloud-Sync)'
                  : 'Firebase & Google-Login einrichten'
            }
          >
            {syncBusy ? (
              <Loader2 size={14} className="spin" />
            ) : cloudUser ? (
              <Cloud size={14} color="#34d399" />
            ) : (
              <CloudOff size={14} color={cloudConfigured ? '#fb923c' : '#94a3b8'} />
            )}
            <span className="brand-subtitle">
              {cloudUser ? 'Firebase Sync' : cloudConfigured ? 'Google Login' : 'Lokal'}
            </span>
          </button>

          <button
            className="btn btn-primary"
            disabled={!computedRoute}
            onClick={() => setShowExportModal(true)}
            title="GPX, FIT, TCX & Wahoo ELEMNT Export"
          >
            <Download size={14} /> <span>Export</span>
          </button>

          <button className="btn btn-icon" onClick={() => setShowSettingsModal(true)} title="Einstellungen & APIs">
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="workspace">
        {/* Left Sidebar */}
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="mobile-only-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 13 }}>{APP_NAME}</strong>
              <button
                type="button"
                className="version-pill"
                style={{ cursor: 'pointer' }}
                onClick={handleCheckForUpdate}
                title="Klicken zum Prüfen & Laden neuer Versionen"
              >
                {APP_VERSION}
              </button>
            </div>
            <button className="btn btn-sm" onClick={() => setSidebarOpen(false)}>
              🗺️ Karte
            </button>
          </div>
          <div className="sidebar-tabs">
            <button
              className={`sidebar-tab ${sidebarTab === 'plan' ? 'active' : ''}`}
              onClick={() => setSidebarTab('plan')}
            >
              <Route size={14} /> Planer
            </button>
            <button
              className={`sidebar-tab ${sidebarTab === 'hazards' ? 'active' : ''}`}
              onClick={() => setSidebarTab('hazards')}
            >
              <ShieldAlert size={14} /> Check
              {criticalHazardCount > 0 && <span className="tab-badge critical">{criticalHazardCount}</span>}
            </button>
            <button
              className={`sidebar-tab ${sidebarTab === 'saved' ? 'active' : ''}`}
              onClick={() => setSidebarTab('saved')}
            >
              <Bookmark size={14} /> Routen
              <span className="tab-badge">{savedRoutes.length}</span>
            </button>
          </div>

          <div className="sidebar-scroll">
            {/* TAB 1: PLANER */}
            {sidebarTab === 'plan' && (
              <>
                {/* Route Name & Save */}
                <div className="card">
                  <div className="card-header">
                    <div className="card-title">Routenname &amp; Wegpunkte</div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => setShowExportModal(true)}
                        disabled={!computedRoute}
                        title="Export / Wahoo ELEMNT"
                      >
                        <Download size={12} /> Export
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={handleSaveRoute}
                        disabled={!computedRoute}
                        title="Route speichern"
                      >
                        <Save size={12} /> Speichern
                      </button>
                    </div>
                  </div>

                  <input
                    className="input"
                    value={routeName}
                    onChange={(e) => setRouteName(e.target.value)}
                    placeholder="Name der Tour (z. B. Alpenpass-Runde)"
                  />

                  {/* Address / Place Search */}
                  <div style={{ position: 'relative' }}>
                    <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
                      <Search
                        size={14}
                        style={{ position: 'absolute', left: 10, color: '#64748b', pointerEvents: 'none' }}
                      />
                      <input
                        className="input"
                        style={{ paddingLeft: 32 }}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Ort, Pass, Adresse oder Koordinate hinzufügen…"
                      />
                      {searchBusy && (
                        <Loader2 size={14} style={{ position: 'absolute', right: 10, color: '#38bdf8' }} />
                      )}
                    </div>

                    {searchResults.length > 0 && (
                      <div className="search-dropdown">
                        {searchResults.map((item) => (
                          <button
                            key={item.id}
                            className="search-item"
                            onClick={() => handleAddSearchResult(item)}
                          >
                            <span className="search-item-title">{item.label}</span>
                            <span className="search-item-sub">{item.sublabel}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Waypoint list */}
                  {waypoints.length === 0 ? (
                    <div
                      style={{
                        fontSize: 12,
                        color: '#94a3b8',
                        padding: '10px',
                        borderRadius: 8,
                        border: '1px dashed rgba(148,163,184,0.25)',
                        lineHeight: 1.45,
                      }}
                    >
                      Klicke auf die Karte oder suche oben nach Orten, um Start, Zwischenziele &amp; Ziel zu setzen — oder
                      starte mit einer Beispieltour:
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8 }}>
                        <button
                          className="btn btn-sm btn-primary"
                          style={{ justifyContent: 'flex-start' }}
                          onClick={() => (settings.homeLocation ? addHomeAsWaypoint('start') : setShowSettingsModal(true))}
                        >
                          <Home size={12} />{' '}
                          {settings.homeLocation
                            ? `Start an Heimatadresse (${settings.homeLocation.label})`
                            : 'Heimatadresse einmalig festlegen (Standard-Start)'}
                        </button>
                        {DEMO_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.name}
                            className="btn btn-sm"
                            style={{ justifyContent: 'flex-start' }}
                            onClick={() => handleLoadDemo(tpl)}
                          >
                            <Plus size={12} /> {tpl.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {waypoints.map((wp, idx) => (
                        <div key={wp.id} className="waypoint-row">
                          <div className={`wp-dot ${wp.type}`}>
                            {wp.type === 'start' ? 'S' : wp.type === 'end' ? 'Z' : idx}
                          </div>
                          <span
                            className="wp-label"
                            title={wp.label}
                            style={{ cursor: 'pointer' }}
                            onClick={() => setFocusTarget({ lat: wp.lat, lng: wp.lng, zoom: 14, ts: Date.now() })}
                          >
                            {wp.label}
                          </span>
                          <div className="wp-actions">
                            <button className="icon-btn" onClick={() => moveWaypoint(idx, -1)} disabled={idx === 0}>
                              <ArrowUp size={13} />
                            </button>
                            <button
                              className="icon-btn"
                              onClick={() => moveWaypoint(idx, 1)}
                              disabled={idx === waypoints.length - 1}
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button className="icon-btn" onClick={() => removeWaypoint(wp.id)}>
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      ))}

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                        {!settings.homeLocation && (
                          <button className="btn btn-sm" onClick={() => setShowSettingsModal(true)}>
                            <Home size={12} /> Heimatadresse festlegen
                          </button>
                        )}
                        {settings.homeLocation && !homeIsStart && (
                          <button className="btn btn-sm" onClick={() => addHomeAsWaypoint('start')} title="Heimatadresse als Start setzen">
                            <Home size={12} /> Ab Zuhause
                          </button>
                        )}
                        {settings.homeLocation && !homeIsStart && !homeIsEnd && waypoints.length >= 1 && (
                          <button className="btn btn-sm" onClick={() => addHomeAsWaypoint('end')} title="Route nach Hause führen">
                            <Home size={12} /> Nach Hause
                          </button>
                        )}
                        {waypoints.length >= 2 && (
                          <>
                            <button className="btn btn-sm" onClick={reverseRoute}>
                              <ArrowUpDown size={12} /> Umkehren
                            </button>
                            {!isNearHome(waypoints[waypoints.length - 1]) || !homeIsStart ? (
                              <button className="btn btn-sm" onClick={makeRoundTrip}>
                                <RotateCcw size={12} /> Rundtour
                              </button>
                            ) : null}
                          </>
                        )}
                        <button className="btn btn-sm btn-danger" onClick={resetWaypointsWithHome}>
                          <Trash2 size={12} /> Leeren
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sub-Profile Selector */}
                <div className="card">
                  <div className="card-title">Routen-Charakter ({mode === 'roadbike' ? 'Rennrad' : mode === 'motorcycle' ? 'Motorrad' : 'Auto'})</div>
                  <div className="profile-grid">
                    {currentSubProfiles.map((p) => (
                      <button
                        key={p.id}
                        className={`profile-card ${prefs.subProfile === p.id ? 'active' : ''}`}
                        onClick={() =>
                          setPrefs((cur) => ({
                            ...cur,
                            subProfile: p.id,
                            avoidHighways:
                              p.id === 'car_fast' || p.id === 'mc_fast'
                                ? false
                                : p.id === 'car_no_highway' ||
                                    p.id === 'car_scenic' ||
                                    p.id === 'mc_no_highway' ||
                                    p.id === 'mc_curvy' ||
                                    p.id === 'mc_extra_curvy'
                                  ? true
                                  : cur.avoidHighways,
                          }))
                        }
                      >
                        <div className="profile-card-name">{p.label}</div>
                        <div className="profile-card-desc">{p.description}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Exact Routing Criteria */}
                <div className="card">
                  <div className="card-title">Exakte Vorgaben &amp; Vermeidungen</div>
                  <div className="toggle-grid">
                    {mode !== 'roadbike' && (
                      <button
                        className={`toggle-chip ${prefs.avoidHighways ? 'on' : ''}`}
                        onClick={() => setPrefs((p) => ({ ...p, avoidHighways: !p.avoidHighways }))}
                      >
                        <span>Ohne Autobahn</span>
                        <span className="toggle-dot" />
                      </button>
                    )}
                    {mode !== 'roadbike' && (
                      <button
                        className={`toggle-chip ${prefs.avoidTolls ? 'on' : ''}`}
                        onClick={() => setPrefs((p) => ({ ...p, avoidTolls: !p.avoidTolls }))}
                      >
                        <span>Maut meiden</span>
                        <span className="toggle-dot" />
                      </button>
                    )}
                    <button
                      className={`toggle-chip ${prefs.avoidFerries ? 'on' : ''}`}
                      onClick={() => setPrefs((p) => ({ ...p, avoidFerries: !p.avoidFerries }))}
                    >
                      <span>Fähren meiden</span>
                      <span className="toggle-dot" />
                    </button>
                    <button
                      className={`toggle-chip ${prefs.avoidUnpaved ? 'on' : ''}`}
                      onClick={() => setPrefs((p) => ({ ...p, avoidUnpaved: !p.avoidUnpaved }))}
                    >
                      <span>Schotter meiden</span>
                      <span className="toggle-dot" />
                    </button>
                    {mode === 'roadbike' && (
                      <button
                        className={`toggle-chip ${prefs.avoidCobblestone ? 'on' : ''}`}
                        onClick={() => setPrefs((p) => ({ ...p, avoidCobblestone: !p.avoidCobblestone }))}
                      >
                        <span>Kopfstein meiden</span>
                        <span className="toggle-dot" />
                      </button>
                    )}
                    <button
                      className={`toggle-chip ${prefs.autoAvoidClosures ? 'on' : ''}`}
                      onClick={() => setPrefs((p) => ({ ...p, autoAvoidClosures: !p.autoAvoidClosures }))}
                    >
                      <span>Baustellen-Check</span>
                      <span className="toggle-dot" />
                    </button>
                  </div>

                  {/* Custom Average Speed */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>Ø-Geschwindigkeit (km/h):</span>
                    <input
                      type="number"
                      min={10}
                      max={140}
                      className="input mono"
                      style={{ width: 84, padding: '5px 8px', textAlign: 'right' }}
                      placeholder="Auto"
                      value={prefs.customAvgSpeedKmh ?? ''}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          customAvgSpeedKmh: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                    />
                  </div>
                </div>

                {/* Active No-Go Zones */}
                {noGoZones.length > 0 && (
                  <div className="card">
                    <div className="card-header">
                      <div className="card-title">⛔ Aktive Sperrzonen ({noGoZones.length})</div>
                      <button className="btn btn-sm btn-danger" onClick={() => setNoGoZones([])}>
                        Alle entfernen
                      </button>
                    </div>
                    {noGoZones.map((z) => (
                      <div key={z.id} className="waypoint-row">
                        <span className="wp-label" style={{ fontSize: 12 }}>
                          ⛔ {z.reason} ({z.radiusMeters} m)
                        </span>
                        <button className="icon-btn" onClick={() => handleRemoveNoGo(z.id)}>
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Route Notes */}
                <div className="card">
                  <div className="card-title">Notizen zur Tour</div>
                  <textarea
                    className="input"
                    rows={2}
                    placeholder="Kaffeestopp, Parkplatz, Treffpunkt, Besonderheiten…"
                    value={routeNotes}
                    onChange={(e) => setRouteNotes(e.target.value)}
                    style={{ resize: 'vertical' }}
                  />
                </div>
              </>
            )}

            {/* TAB 2: BAUSTELLEN, SPERRUNGEN & BESONDERHEITEN */}
            {sidebarTab === 'hazards' && (
              <>
                <div className="card">
                  <div className="card-header">
                    <div className="card-title">
                      <AlertTriangle size={14} color="#f59e0b" /> Strecken-Check
                    </div>
                    {hazardBusy && <Loader2 size={14} color="#38bdf8" />}
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.45 }}>
                    Prüft deine Route automatisch auf <strong>Baustellen, Straßensperrungen, Belag-Warnungen</strong>{' '}
                    (Autobahn.de + OSM Overpass{settings.tomtomApiKey ? ' + TomTom Live' : ''}) sowie Pässe &amp;{' '}
                    {mode === 'roadbike' ? 'Trinkwasserstellen' : 'Tankstellen'}.
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className={`btn btn-sm ${hazardFilter === 'all' ? 'btn-primary' : ''}`}
                      onClick={() => setHazardFilter('all')}
                    >
                      Alle ({hazards.length})
                    </button>
                    <button
                      className={`btn btn-sm ${hazardFilter === 'critical' ? 'btn-primary' : ''}`}
                      onClick={() => setHazardFilter('critical')}
                    >
                      Warnungen ({hazards.filter((h) => h.severity !== 'info').length})
                    </button>
                    <button
                      className={`btn btn-sm ${hazardFilter === 'poi' ? 'btn-primary' : ''}`}
                      onClick={() => setHazardFilter('poi')}
                    >
                      POIs ({hazards.filter((h) => h.severity === 'info').length})
                    </button>
                  </div>
                </div>

                {!computedRoute ? (
                  <div className="card" style={{ fontSize: 12.5, color: '#94a3b8' }}>
                    Plane zuerst eine Route (mind. 2 Wegpunkte), um Baustellen, Sperrungen und Besonderheiten zu prüfen.
                  </div>
                ) : filteredHazards.length === 0 ? (
                  <div
                    className="card"
                    style={{
                      fontSize: 12.5,
                      color: '#86efac',
                      borderColor: 'rgba(34,197,94,0.35)',
                      background: 'rgba(34,197,94,0.06)',
                    }}
                  >
                    Keine Meldungen in dieser Kategorie entlang deiner Route gefunden. Freie Fahrt!
                  </div>
                ) : (
                  filteredHazards.map((h) => (
                    <div key={h.id} className={`hazard-item ${h.severity}`}>
                      <div className="hazard-title">
                        <span>{h.title}</span>
                      </div>
                      <div className="hazard-desc">{h.description}</div>
                      <div className="hazard-meta">
                        <span>
                          {h.source} · {h.onRoute ? 'Direkt auf Route' : `${h.distanceToRouteMeters} m entfernt`}
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => setFocusTarget({ lat: h.lat, lng: h.lng, zoom: 15, ts: Date.now() })}
                          >
                            <MapPin size={11} /> Zeigen
                          </button>
                          {h.severity !== 'info' && (
                            <button className="btn btn-sm btn-primary" onClick={() => handleAddHazardNoGo(h)}>
                              ↪ Umleiten
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* TAB 3: GESPEICHERTE ROUTEN */}
            {sidebarTab === 'saved' && (
              <>
                <div className="card">
                  <div className="card-header">
                    <div className="card-title">Routen-Bibliothek</div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button className="btn btn-sm" onClick={handleExportBackupJson} title="JSON Backup exportieren">
                        <Download size={12} /> Backup
                      </button>
                      <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()} title="JSON importieren">
                        <Upload size={12} /> Import
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json"
                        style={{ display: 'none' }}
                        onChange={handleImportBackupJson}
                      />
                    </div>
                  </div>

                  <input
                    className="input"
                    placeholder="Gespeicherte Routen durchsuchen…"
                    value={savedSearch}
                    onChange={(e) => setSavedSearch(e.target.value)}
                  />

                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {(['all', 'roadbike', 'motorcycle', 'car'] as const).map((m) => (
                      <button
                        key={m}
                        className={`btn btn-sm ${savedFilterMode === m ? 'btn-primary' : ''}`}
                        onClick={() => setSavedFilterMode(m)}
                      >
                        {m === 'all' ? 'Alle' : m === 'roadbike' ? 'Rennrad' : m === 'motorcycle' ? 'Motorrad' : 'Auto'}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredSavedRoutes.length === 0 ? (
                  <div className="card" style={{ fontSize: 12.5, color: '#94a3b8' }}>
                    Noch keine gespeicherten Routen gefunden. Plane eine Route und klicke oben auf „Speichern“!
                  </div>
                ) : (
                  filteredSavedRoutes.map((r) => (
                    <div key={r.id} className="card" style={{ gap: 7 }}>
                      <div className="card-header">
                        <strong style={{ fontSize: 13 }}>{r.name}</strong>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button className="icon-btn" onClick={() => handleToggleFavorite(r)} title="Favorit">
                            <Star size={14} color={r.favorite ? '#eab308' : '#64748b'} fill={r.favorite ? '#eab308' : 'none'} />
                          </button>
                          <button className="icon-btn" onClick={() => handleDeleteSavedRoute(r.id)} title="Löschen">
                            <Trash2 size={14} color="#f87171" />
                          </button>
                        </div>
                      </div>

                      <div className="mono" style={{ fontSize: 11.5, color: '#94a3b8' }}>
                        {(r.summary.distanceMeters / 1000).toFixed(1)} km · ↑ {r.summary.elevationGain} m ·{' '}
                        {r.mode === 'roadbike' ? 'Rennrad' : r.mode === 'motorcycle' ? 'Motorrad' : 'Auto'}
                        {r.syncedAt && ' · ☁️ Sync'}
                      </div>

                      {r.notes && <div style={{ fontSize: 11.5, color: '#cbd5e1' }}>{r.notes}</div>}

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                        <span style={{ fontSize: 10.5, color: '#64748b' }}>
                          {new Date(r.updatedAt).toLocaleDateString('de-DE')}
                        </span>
                        <button className="btn btn-sm btn-primary" onClick={() => handleLoadSavedRoute(r)}>
                          <Navigation size={12} /> Laden
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}
          </div>
        </aside>

        {/* Map & Elevation Stage */}
        <main className="map-stage">
          <div className="map-container-wrap">
            <MapCanvas
              mapLayer={mapLayer}
              mode={mode}
              waypoints={waypoints}
              route={computedRoute}
              hazards={hazards}
              noGoZones={noGoZones}
              hoverPoint={hoverPoint}
              colorBySlope={colorBySlope}
              placeNoGoMode={placeNoGoMode}
              focusTarget={focusTarget}
              onMapClick={handleMapClick}
              onWaypointDrag={handleWaypointDrag}
              onAddHazardNoGo={handleAddHazardNoGo}
              onRemoveNoGo={handleRemoveNoGo}
            />

            {/* Floating Mobile Button to reopen Planer over Map */}
            {!sidebarOpen && (
              <button className="btn btn-primary mobile-fab-planer" onClick={() => setSidebarOpen(true)}>
                <Menu size={15} /> Planer &amp; Routen
              </button>
            )}

            {/* Status / Toast Banner */}
            {(routingBusy || routeError || toast || placeNoGoMode) && (
              <div className="map-status-banner">
                {placeNoGoMode ? (
                  <span style={{ color: '#fca5a5' }}>⛔ Klicke auf die Karte, um eine Sperrzone / Umleitung zu setzen</span>
                ) : routingBusy ? (
                  <>
                    <Loader2 size={14} color="#38bdf8" /> Route wird berechnet…
                  </>
                ) : routeError ? (
                  <span style={{ color: '#fca5a5' }}>⚠ {routeError}</span>
                ) : (
                  <span style={{ color: '#86efac' }}>{toast}</span>
                )}
              </div>
            )}

            {/* Top-Right Map HUD */}
            <div className="map-hud-top-right">
              <div className="map-hud-group" title="Kartenstil wechseln">
                <Layers size={14} style={{ margin: 'auto 4px auto 6px', color: '#94a3b8' }} />
                {(
                  [
                    ['cyclosm', 'CyclOSM'],
                    ['osm', 'Standard'],
                    ['topo', 'Topo'],
                    ['dark', 'Dark'],
                    ['satellite', 'Satellit'],
                  ] as Array<[MapLayerId, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={`hud-btn ${mapLayer === id ? 'active' : ''}`}
                    onClick={() => setMapLayer(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="map-hud-group">
                <button
                  className={`hud-btn ${colorBySlope ? 'active' : ''}`}
                  onClick={() => setColorBySlope((s) => !s)}
                  title="Route nach Steigung einfärben"
                >
                  Steigung %
                </button>
                <button
                  className={`hud-btn ${placeNoGoMode ? 'danger-active' : ''}`}
                  onClick={() => setPlaceNoGoMode((m) => !m)}
                  title="Manuelle Sperrzone auf der Karte setzen"
                >
                  ⛔ {placeNoGoMode ? 'Abbrechen' : 'Sperrzone'}
                </button>
                {computedRoute && (
                  <button
                    className="hud-btn"
                    onClick={async () => {
                      setHazardBusy(true);
                      const fresh = await scanRouteHazards(computedRoute.points, prefs.mode, settings);
                      setHazards(fresh);
                      setHazardBusy(false);
                      showToast(`${fresh.length} Meldungen & POIs aktualisiert`);
                    }}
                    title="Baustellen & Sperrungen neu scannen"
                  >
                    <RefreshCw size={13} /> Baustellen
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Elevation Profile Drawer */}
          {computedRoute && (
            <ElevationChart route={computedRoute} mode={mode} onHoverPoint={setHoverPoint} />
          )}
        </main>
      </div>

      {/* Footer with visible version number */}
      <footer className="app-footer">
        <div>
          <strong>{APP_NAME}</strong> <span className="mono">{APP_VERSION}</span>
          <span className="footer-verbose">
            {' '}· Routing: {computedRoute ? computedRoute.engine : 'BRouter / ORS / OSRM'} · Baustellen: Autobahn.de + OSM Overpass
            {settings.tomtomApiKey ? ' + TomTom Live' : ''}
          </span>
        </div>
        <div className="mono">
          {cloudUser
            ? `🔒 Firebase (${cloudUser.displayName || cloudUser.email})`
            : cloudConfigured
              ? '🔒 Firebase bereit'
              : '💾 Lokal'}
          <span className="footer-verbose"> · GPX · TCX · FIT · Wahoo ELEMNT</span>
        </div>
      </footer>

      {/* Export / Wahoo Modal */}
      {showExportModal && computedRoute && (
        <ExportModal
          routeName={routeName}
          route={computedRoute}
          waypoints={waypoints}
          hazards={hazards}
          prefs={prefs}
          settings={settings}
          onClose={() => setShowExportModal(false)}
          onOpenSettings={() => {
            setShowExportModal(false);
            setShowSettingsModal(true);
          }}
        />
      )}

      {/* Settings / Firebase / APIs Modal */}
      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          cloudUser={cloudUser}
          onSave={(next) => {
            const homeChanged = JSON.stringify(next.homeLocation) !== JSON.stringify(settings.homeLocation);
            setSettings(next);
            saveSettings(next);
            if (homeChanged && cloudUser) {
              saveHomeLocationToCloud(next.homeLocation, next, cloudUser);
            }
            if (next.homeLocation && next.autoStartAtHome && waypoints.length === 0) {
              const hl = next.homeLocation;
              setWaypoints([
                {
                  id: `wp-home-${Date.now()}`,
                  lat: hl.lat,
                  lng: hl.lng,
                  label: `🏠 ${hl.label}`,
                  type: 'start',
                },
              ]);
              setFocusTarget({ lat: hl.lat, lng: hl.lng, zoom: 12, ts: Date.now() });
            }
            showToast(homeChanged && next.homeLocation ? 'Heimatadresse gespeichert' : 'Einstellungen gespeichert');
          }}
          onGoogleLogin={handleGoogleLogin}
          onEmailLogin={handleEmailLogin}
          onGoogleLogout={handleGoogleLogout}
          onSyncNow={handleSyncCloud}
          onClose={() => setShowSettingsModal(false)}
        />
      )}
    </div>
  );
};

export default App;
