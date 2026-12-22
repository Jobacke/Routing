import React, { useState } from 'react';
import { AppSettings } from '../types';
import { SUPABASE_SCHEMA_SQL } from '../services/storage';
import { Check, Cloud, Copy, Key, Radio, Save, X } from 'lucide-react';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onSyncNow: () => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onSave, onSyncNow, onClose }) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [tab, setTab] = useState<'cloud' | 'apis' | 'wahoo'>('cloud');
  const [copiedSql, setCopiedSql] = useState(false);

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  const handleCopySql = async () => {
    await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2000);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong style={{ fontSize: 15 }}>Einstellungen, Cloud-Sync &amp; APIs</strong>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-tabs">
          <button className={`sidebar-tab ${tab === 'cloud' ? 'active' : ''}`} onClick={() => setTab('cloud')}>
            <Cloud size={14} /> Supabase Cloud
          </button>
          <button className={`sidebar-tab ${tab === 'apis' ? 'active' : ''}`} onClick={() => setTab('apis')}>
            <Key size={14} /> Routing &amp; Traffic
          </button>
          <button className={`sidebar-tab ${tab === 'wahoo' ? 'active' : ''}`} onClick={() => setTab('wahoo')}>
            <Radio size={14} /> Wahoo ELEMNT
          </button>
        </div>

        <div className="modal-body">
          {tab === 'cloud' && (
            <>
              <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5 }}>
                Alle Routen werden immer sofort lokal im Browser (IndexedDB) gespeichert. Mit einem kostenlosen{' '}
                <strong>Supabase</strong>-Projekt synchronisieren deine Routen automatisch zwischen Rechner, iPhone &amp; iPad.
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ fontSize: 12, color: '#94a3b8' }}>
                  Supabase Project URL
                  <input
                    className="input"
                    style={{ marginTop: 4 }}
                    placeholder="https://xyzcompany.supabase.co"
                    value={draft.supabaseUrl}
                    onChange={(e) => setDraft({ ...draft, supabaseUrl: e.target.value })}
                  />
                </label>
                <label style={{ fontSize: 12, color: '#94a3b8' }}>
                  Supabase Anon / Publishable Key
                  <input
                    className="input"
                    type="password"
                    style={{ marginTop: 4 }}
                    placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
                    value={draft.supabaseAnonKey}
                    onChange={(e) => setDraft({ ...draft, supabaseAnonKey: e.target.value })}
                  />
                </label>
              </div>

              <div className="card">
                <div className="card-header">
                  <div className="card-title">1-Klick SQL-Schema für Supabase</div>
                  <button className="btn btn-sm" onClick={handleCopySql}>
                    {copiedSql ? <Check size={13} color="#22c55e" /> : <Copy size={13} />}
                    {copiedSql ? 'Kopiert' : 'SQL kopieren'}
                  </button>
                </div>
                <pre className="code-block">{SUPABASE_SCHEMA_SQL}</pre>
              </div>
            </>
          )}

          {tab === 'apis' && (
            <>
              <div
                style={{
                  fontSize: 12.5,
                  color: '#86efac',
                  background: 'rgba(34,197,94,0.1)',
                  border: '1px solid rgba(34,197,94,0.28)',
                  padding: '9px 11px',
                  borderRadius: 8,
                  lineHeight: 1.45,
                }}
              >
                <strong>Ohne API-Key bereits aktiv:</strong> BRouter (Rennrad/Motorrad/Auto inkl. 3D-Höhenprofil &amp;
                No-Go-Umleitungen), OSRM Fallback, Autobahn.de Live-Baustellen &amp; Sperrungen (DE), OpenStreetMap Overpass
                Baustellen/Pässe/Wasser/Tankstellen.
              </div>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                OpenRouteService API-Key (optional — für Maut-/Fähren-Vermeidung &amp; Auto-Routing)
                <input
                  className="input"
                  type="password"
                  style={{ marginTop: 4 }}
                  placeholder="Kostenloser Key von openrouteservice.org"
                  value={draft.orsApiKey}
                  onChange={(e) => setDraft({ ...draft, orsApiKey: e.target.value })}
                />
              </label>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                TomTom Traffic API-Key (optional — weltweite Echtzeit-Vollsperrungen, Baustellen &amp; Staus)
                <input
                  className="input"
                  type="password"
                  style={{ marginTop: 4 }}
                  placeholder="Kostenloser Developer Key (2.500 Req/Tag) von developer.tomtom.com"
                  value={draft.tomtomApiKey}
                  onChange={(e) => setDraft({ ...draft, tomtomApiKey: e.target.value })}
                />
              </label>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                HERE API-Key (optional — für zukünftige Erweiterungen)
                <input
                  className="input"
                  type="password"
                  style={{ marginTop: 4 }}
                  placeholder="Optionaler HERE Key"
                  value={draft.hereApiKey}
                  onChange={(e) => setDraft({ ...draft, hereApiKey: e.target.value })}
                />
              </label>
            </>
          )}

          {tab === 'wahoo' && (
            <>
              <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5 }}>
                Für den direkten 1-Klick-Push an deinen <strong>Wahoo ELEMNT</strong> über die Wahoo Cloud API kannst du hier
                deine Developer-Zugangsdaten hinterlegen. Alternativ funktioniert der <strong>QR-Code + FIT/GPX Transfer</strong>{' '}
                jederzeit ohne Einrichtung.
              </div>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                Wahoo Cloud OAuth Client ID
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  placeholder="Aus developers.wahooligan.com"
                  value={draft.wahooClientId}
                  onChange={(e) => setDraft({ ...draft, wahooClientId: e.target.value })}
                />
              </label>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                Wahoo Bearer Access Token
                <input
                  className="input"
                  type="password"
                  style={{ marginTop: 4 }}
                  placeholder="OAuth2 Access Token (scope: routes_write)"
                  value={draft.wahooAccessToken}
                  onChange={(e) => setDraft({ ...draft, wahooAccessToken: e.target.value })}
                />
              </label>

              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                Optionaler CORS-Proxy (z. B. Cloudflare Worker / Supabase Edge Function)
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  placeholder="https://wahoo-proxy.deine-domain.workers.dev"
                  value={draft.wahooProxyUrl}
                  onChange={(e) => setDraft({ ...draft, wahooProxyUrl: e.target.value })}
                />
              </label>
            </>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
            {tab === 'cloud' ? (
              <button
                className="btn"
                onClick={async () => {
                  onSave(draft);
                  await onSyncNow();
                }}
              >
                <Cloud size={14} /> Speichern &amp; Jetzt synchronisieren
              </button>
            ) : (
              <div />
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={onClose}>
                Abbrechen
              </button>
              <button className="btn btn-primary" onClick={handleSave}>
                <Save size={14} /> Speichern
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
