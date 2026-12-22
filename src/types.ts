export type VehicleMode = 'roadbike' | 'motorcycle' | 'car';

export type SubProfileId =
  // Rennrad
  | 'rb_fast'
  | 'rb_lowtraffic'
  | 'rb_verylowtraffic'
  | 'rb_climbs'
  // Motorrad
  | 'mc_curvy'
  | 'mc_extra_curvy'
  | 'mc_no_highway'
  | 'mc_fast'
  // Auto
  | 'car_fast'
  | 'car_eco'
  | 'car_scenic'
  | 'car_no_highway';

export type MapLayerId = 'osm' | 'cyclosm' | 'topo' | 'dark' | 'satellite';

export interface Waypoint {
  id: string;
  lat: number;
  lng: number;
  label: string;
  type: 'start' | 'via' | 'end';
}

export interface NoGoZone {
  id: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  reason: string;
  source: 'manual' | 'hazard';
}

export interface RoutePreferences {
  mode: VehicleMode;
  subProfile: SubProfileId;
  avoidHighways: boolean;
  avoidTolls: boolean;
  avoidFerries: boolean;
  avoidUnpaved: boolean;
  avoidCobblestone: boolean;
  avoidSteepClimbs: boolean;
  autoAvoidClosures: boolean;
  customAvgSpeedKmh: number | null; // optional override (e.g. 28 km/h Rennrad)
}

export interface RoutePoint {
  lat: number;
  lng: number;
  ele: number; // meters
  distFromStart: number; // meters
  grade: number; // percent
  surface?: string;
}

export interface TurnInstruction {
  index: number;
  lat: number;
  lng: number;
  distFromStart: number;
  text: string;
  type: 'left' | 'right' | 'slight_left' | 'slight_right' | 'sharp_left' | 'sharp_right' | 'straight' | 'roundabout' | 'uturn' | 'destination' | 'start';
}

export type HazardCategory =
  | 'closure'
  | 'construction'
  | 'detour'
  | 'warning'
  | 'surface'
  | 'crossing'
  | 'pass'
  | 'water'
  | 'fuel';

export interface RouteHazard {
  id: string;
  category: HazardCategory;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  lat: number;
  lng: number;
  distanceToRouteMeters: number;
  onRoute: boolean;
  source: 'Autobahn.de' | 'OSM Overpass' | 'TomTom Live';
  roadName?: string;
}

export interface SurfaceStats {
  asphaltPct: number;
  pavedPct: number;
  unpavedPct: number;
  unknownPct: number;
}

export interface ComputedRoute {
  engine: 'BRouter' | 'OpenRouteService' | 'OSRM';
  points: RoutePoint[];
  instructions: TurnInstruction[];
  distanceMeters: number;
  durationSeconds: number;
  elevationGain: number;
  elevationLoss: number;
  minElevation: number;
  maxElevation: number;
  maxGrade: number;
  curvinessScore: number; // deg/km
  surfaceStats: SurfaceStats;
  computedAt: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  notes: string;
  tags: string[];
  favorite: boolean;
  mode: VehicleMode;
  preferences: RoutePreferences;
  waypoints: Waypoint[];
  noGoZones: NoGoZone[];
  summary: {
    distanceMeters: number;
    durationSeconds: number;
    elevationGain: number;
    maxGrade: number;
    curvinessScore: number;
    engine: string;
  };
  createdAt: string;
  updatedAt: string;
  syncedAt?: string;
}

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface HomeLocation {
  label: string;
  lat: number;
  lng: number;
}

export interface AppSettings {
  orsApiKey: string;
  tomtomApiKey: string;
  hereApiKey: string;
  firebaseConfig: FirebaseConfig;
  wahooClientId: string;
  wahooProxyUrl: string;
  wahooAccessToken: string;
  defaultMapLayer: MapLayerId;
  homeLocation: HomeLocation | null;
  autoStartAtHome: boolean;
}

export interface ProfileMeta {
  id: SubProfileId;
  mode: VehicleMode;
  label: string;
  description: string;
  brouterProfile: string;
  defaultSpeedKmh: number;
}

export const SUB_PROFILES: ProfileMeta[] = [
  // Rennrad
  {
    id: 'rb_fast',
    mode: 'roadbike',
    label: 'Schnell & Asphalt',
    description: 'Glatte Straßen, direkte Linienführung, perfekt für Tempo & Intervalle',
    brouterProfile: 'fastbike',
    defaultSpeedKmh: 29,
  },
  {
    id: 'rb_lowtraffic',
    mode: 'roadbike',
    label: 'Wenig Verkehr',
    description: 'Bevorzugt ruhige Nebenstraßen und gut asphaltierte Wirtschaftswege',
    brouterProfile: 'fastbike-lowtraffic',
    defaultSpeedKmh: 27,
  },
  {
    id: 'rb_verylowtraffic',
    mode: 'roadbike',
    label: 'Ultra-Ruhig & Radwege',
    description: 'Meidet Bundes- und Hauptstraßen konsequent, maximale Ruhe',
    brouterProfile: 'fastbike-verylowtraffic',
    defaultSpeedKmh: 25,
  },
  {
    id: 'rb_climbs',
    mode: 'roadbike',
    label: 'Bergetappe & Pässe',
    description: 'Asphaltierte Anstiege, Höhenmeter und Panoramastraßen',
    brouterProfile: 'fastbike-lowtraffic',
    defaultSpeedKmh: 23,
  },
  // Motorrad
  {
    id: 'mc_curvy',
    mode: 'motorcycle',
    label: 'Kurvenreich & Genuss',
    description: 'Landstraßen & Nebenstrecken ohne Autobahn, ideal für Tagestouren',
    brouterProfile: 'moped',
    defaultSpeedKmh: 62,
  },
  {
    id: 'mc_extra_curvy',
    mode: 'motorcycle',
    label: 'Extra Kurvig & Pässe',
    description: 'Maximale Nebenstraßen, Serpentinen und Bergpässe abseits der Hauptachsen',
    brouterProfile: 'fastbike-lowtraffic',
    defaultSpeedKmh: 54,
  },
  {
    id: 'mc_no_highway',
    mode: 'motorcycle',
    label: 'Landstraße direkt',
    description: 'Zügige Bundes- und Landstraßen, konsequent ohne Autobahn',
    brouterProfile: 'car-eco',
    defaultSpeedKmh: 70,
  },
  {
    id: 'mc_fast',
    mode: 'motorcycle',
    label: 'Schnelle Anreise',
    description: 'Schnellste Verbindung inkl. Autobahn für lange Überführungen',
    brouterProfile: 'car-fast',
    defaultSpeedKmh: 95,
  },
  // Auto
  {
    id: 'car_fast',
    mode: 'car',
    label: 'Schnellste Route',
    description: 'Optimiert auf kürzeste Fahrzeit inkl. Autobahnen & Schnellstraßen',
    brouterProfile: 'car-fast',
    defaultSpeedKmh: 92,
  },
  {
    id: 'car_eco',
    mode: 'car',
    label: 'Öko & Entspannt',
    description: 'Verbrauchsarme, gleichmäßige Streckenführung ohne unnötige Umwege',
    brouterProfile: 'car-eco',
    defaultSpeedKmh: 76,
  },
  {
    id: 'car_scenic',
    mode: 'car',
    label: 'Landschaftlich',
    description: 'Schöne Land- und Nebenstraßen abseits großer Autobahnen',
    brouterProfile: 'moped',
    defaultSpeedKmh: 62,
  },
  {
    id: 'car_no_highway',
    mode: 'car',
    label: 'Ohne Autobahn',
    description: 'Direkte Verbindung über Bundes- und Landstraßen',
    brouterProfile: 'car-eco',
    defaultSpeedKmh: 68,
  },
];

export const DEFAULT_PREFERENCES: Record<VehicleMode, RoutePreferences> = {
  roadbike: {
    mode: 'roadbike',
    subProfile: 'rb_lowtraffic',
    avoidHighways: true,
    avoidTolls: true,
    avoidFerries: false,
    avoidUnpaved: true,
    avoidCobblestone: true,
    avoidSteepClimbs: false,
    autoAvoidClosures: true,
    customAvgSpeedKmh: 28,
  },
  motorcycle: {
    mode: 'motorcycle',
    subProfile: 'mc_curvy',
    avoidHighways: true,
    avoidTolls: false,
    avoidFerries: false,
    avoidUnpaved: true,
    avoidCobblestone: true,
    avoidSteepClimbs: false,
    autoAvoidClosures: true,
    customAvgSpeedKmh: null,
  },
  car: {
    mode: 'car',
    subProfile: 'car_fast',
    avoidHighways: false,
    avoidTolls: false,
    avoidFerries: false,
    avoidUnpaved: true,
    avoidCobblestone: false,
    avoidSteepClimbs: false,
    autoAvoidClosures: true,
    customAvgSpeedKmh: null,
  },
};

export const DEFAULT_SETTINGS: AppSettings = {
  orsApiKey: '',
  tomtomApiKey: '',
  hereApiKey: '',
  firebaseConfig: {
    apiKey: 'AIzaSyD8of58iwCfGg2e1z2L7jR0DRq5jsx9qo4',
    authDomain: 'apexroute-b7626.firebaseapp.com',
    projectId: 'apexroute-b7626',
    storageBucket: 'apexroute-b7626.firebasestorage.app',
    messagingSenderId: '781646755877',
    appId: '1:781646755877:web:a857597b4fd8e6a54ba7cc',
  },
  wahooClientId: '',
  wahooProxyUrl: '',
  wahooAccessToken: '',
  defaultMapLayer: 'cyclosm',
  homeLocation: null,
  autoStartAtHome: true,
};
