import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AppSettings, DEFAULT_SETTINGS, SavedRoute } from '../types';

const DB_NAME = 'apexroute_db';
const DB_VERSION = 1;
const STORE_ROUTES = 'routes';
const SETTINGS_KEY = 'apexroute_settings_v1';

export const SUPABASE_SCHEMA_SQL = `-- Einmalig im Supabase SQL-Editor ausführen:
create table if not exists public.apexroute_routes (
  id text primary key,
  name text not null,
  notes text default '',
  tags jsonb default '[]'::jsonb,
  favorite boolean default false,
  mode text not null,
  preferences jsonb not null,
  waypoints jsonb not null,
  no_go_zones jsonb default '[]'::jsonb,
  summary jsonb not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

alter table public.apexroute_routes enable row level security;

-- Policy für privaten Einzel-Workspace (Anon-Key im eigenen Repo)
create policy "Allow all for anon key"
  on public.apexroute_routes
  for all
  using (true)
  with check (true);
`;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROUTES)) {
        db.createObjectStore(STORE_ROUTES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllLocalRoutes(): Promise<SavedRoute[]> {
  try {
    const db = await openDB();
    return await new Promise<SavedRoute[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ROUTES, 'readonly');
      const req = tx.objectStore(STORE_ROUTES).getAll();
      req.onsuccess = () => {
        const items = (req.result as SavedRoute[]) || [];
        items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalRoute(route: SavedRoute): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ROUTES, 'readwrite');
    tx.objectStore(STORE_ROUTES).put(route);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteLocalRoute(id: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ROUTES, 'readwrite');
    tx.objectStore(STORE_ROUTES).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function getSupabaseClient(settings: AppSettings): SupabaseClient | null {
  if (!settings.supabaseUrl.trim() || !settings.supabaseAnonKey.trim()) return null;
  return createClient(settings.supabaseUrl.trim(), settings.supabaseAnonKey.trim());
}

function toCloudRow(r: SavedRoute) {
  return {
    id: r.id,
    name: r.name,
    notes: r.notes,
    tags: r.tags,
    favorite: r.favorite,
    mode: r.mode,
    preferences: r.preferences,
    waypoints: r.waypoints,
    no_go_zones: r.noGoZones,
    summary: r.summary,
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  };
}

function fromCloudRow(row: any): SavedRoute {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes || '',
    tags: Array.isArray(row.tags) ? row.tags : [],
    favorite: Boolean(row.favorite),
    mode: row.mode || 'roadbike',
    preferences: row.preferences,
    waypoints: Array.isArray(row.waypoints) ? row.waypoints : [],
    noGoZones: Array.isArray(row.no_go_zones) ? row.no_go_zones : [],
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncedAt: new Date().toISOString(),
  };
}

export async function upsertRouteToCloud(route: SavedRoute, settings: AppSettings): Promise<boolean> {
  const client = getSupabaseClient(settings);
  if (!client) return false;
  const { error } = await client.from('apexroute_routes').upsert(toCloudRow(route), { onConflict: 'id' });
  return !error;
}

export async function deleteRouteFromCloud(id: string, settings: AppSettings): Promise<boolean> {
  const client = getSupabaseClient(settings);
  if (!client) return false;
  const { error } = await client.from('apexroute_routes').delete().eq('id', id);
  return !error;
}

export async function syncRoutesWithCloud(
  settings: AppSettings
): Promise<{ ok: boolean; routes: SavedRoute[]; message: string }> {
  const local = await getAllLocalRoutes();
  const client = getSupabaseClient(settings);
  if (!client) {
    return {
      ok: false,
      routes: local,
      message: 'Supabase URL & Anon Key in den Einstellungen eintragen, um Cloud-Sync zu aktivieren.',
    };
  }

  try {
    const { data, error } = await client.from('apexroute_routes').select('*');
    if (error) {
      return { ok: false, routes: local, message: `Supabase-Fehler: ${error.message}` };
    }

    const cloudMap = new Map<string, SavedRoute>();
    for (const row of data || []) {
      const parsed = fromCloudRow(row);
      cloudMap.set(parsed.id, parsed);
    }

    const localMap = new Map<string, SavedRoute>();
    for (const r of local) localMap.set(r.id, r);

    const allIds = new Set([...localMap.keys(), ...cloudMap.keys()]);
    const merged: SavedRoute[] = [];
    const toUpload: SavedRoute[] = [];
    const nowIso = new Date().toISOString();

    for (const id of allIds) {
      const loc = localMap.get(id);
      const cld = cloudMap.get(id);

      if (loc && !cld) {
        const updated = { ...loc, syncedAt: nowIso };
        toUpload.push(updated);
        merged.push(updated);
        await saveLocalRoute(updated);
      } else if (!loc && cld) {
        const updated = { ...cld, syncedAt: nowIso };
        merged.push(updated);
        await saveLocalRoute(updated);
      } else if (loc && cld) {
        const locTime = new Date(loc.updatedAt).getTime();
        const cldTime = new Date(cld.updatedAt).getTime();
        if (locTime > cldTime) {
          const updated = { ...loc, syncedAt: nowIso };
          toUpload.push(updated);
          merged.push(updated);
          await saveLocalRoute(updated);
        } else {
          const updated = { ...cld, syncedAt: nowIso };
          merged.push(updated);
          await saveLocalRoute(updated);
        }
      }
    }

    if (toUpload.length > 0) {
      await client.from('apexroute_routes').upsert(toUpload.map(toCloudRow), { onConflict: 'id' });
    }

    merged.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return {
      ok: true,
      routes: merged,
      message: `Cloud-Sync erfolgreich (${merged.length} Routen synchronisiert).`,
    };
  } catch (err: any) {
    return { ok: false, routes: local, message: `Sync fehlgeschlagen: ${err?.message || 'Netzwerkfehler'}` };
  }
}
