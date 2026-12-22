import React, { useEffect, useState } from 'react';
import { AppSettings } from '../types';
import {
  CloudUser,
  FIREBASE_RULES_SNIPPET,
  isFirebaseConfigured,
  parseFirebaseConfigSnippet,
} from '../services/storage';
import { GeoSearchResult, searchPlaces } from '../services/geocoding';
import { Check, Cloud, Copy, Home, Key, Loader2, LogIn, LogOut, Radio, Save, Search, ShieldCheck, Trash2, X } from 'lucide-react';

interface SettingsModalProps {
  settings: AppSettings;
  cloudUser: CloudUser | null;
  onSave: (next: AppSettings) => void;
  onGoogleLogin: (settingsOverride?: AppSettings, useRedirect?: boolean) => Promise<{ ok: boolean; message: string }>;
  onEmailLogin: (email: string, password: string, register: boolean) => Promise<{ ok: boolean; message: string }>;
  onGoogleLogout: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  cloudUser,
  onSave,
  onGoogleLogin,
  onEmailLogin,
  onGoogleLogout,
  onSyncNow,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [tab, setTab] = useState<'home' | 'cloud' | 'apis' | 'wahoo'>('home');
  const [pasteBox, setPasteBox] = useState('');
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const [authStatus, setAuthStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

  const [homeQuery, setHomeQuery] = useState('');
  const [homeResults, setHomeResults] = useState<GeoSearchResult[]>([]);
  const [homeSearching, setHomeSearching] = useState(false);

  useEffect(() => {
    const q = homeQuery.trim();
    if (q.length < 3) {
      setHomeResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setHomeSearching(true);
      const res = await searchPlaces(q);
      setHomeResults(res);
      setHomeSearching(false);
    }, 320);
    return () => clearTimeout(timer);
  }, [homeQuery]);

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  const handleParsePaste = () => {
    const parsed = parseFirebaseConfigSnippet(pasteBox);
    if (!parsed) {
      setPasteMsg('Kein gültiger firebaseConfig-Block erkannt (apiKey / projectId fehlen).');
      return;
    }
    setDraft((cur) => ({
      ...cur,
      firebaseConfig: {
        ...cur.firebaseConfig,
        ...parsed,
      },
    }));
    setPasteBox('');
    setPasteMsg('firebaseConfig erfolgreich übernommen! Jetzt unten speichern & mit Google anmelden.');
  };

  const handleCopyRules = async () => {
    await navigator.clipboard.writeText(FIREBASE_RULES_SNIPPET);
    setCopiedRules(true);
    setTimeout(() => setCopiedRules(false), 2000);
  };

  const fbReady = isFirebaseConfigured(draft.firebaseConfig);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong style={{ fontSize: 15 }}>Einstellungen, Firebase Cloud &amp; APIs</strong>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-tabs" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          <button className={`sidebar-tab ${tab === 'home' ? 'active' : ''}`} onClick={() => setTab('home')}>
            <Home size={14} /> Heimat
          </button>
          <button className={`sidebar-tab ${tab === 'cloud' ? 'active' : ''}`} onClick={() => setTab('cloud')}>
            <Cloud size={14} /> Firebase
          </button>
          <button className={`sidebar-tab ${tab === 'apis' ? 'active' : ''}`} onClick={() => setTab('apis')}>
            <Key size={14} /> APIs
          </button>
          <button className={`sidebar-tab ${tab === 'wahoo' ? 'active' : ''}`} onClick={() => setTab('wahoo')}>
            <Radio size={14} /> Wahoo
          </button>
        </div>

        <div className="modal-body">
          {tab === 'home' && (
            <>
              <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5 }}>
                Hinterlege hier einmalig deine <strong>Heimatadresse</strong>. Neue Routen starten dann automatisch von zu
                Hause (und bei aktivem Google-Login wird sie auch mit deinem iPhone synchronisiert).
              </div>

              {draft.homeLocation ? (
                <div
                  className="card"
                  style={{
                    borderColor: 'rgba(34,197,94,0.4)',
                    background: 'rgba(34,197,94,0.08)',
                  }}
                >
                  <div className="card-header">
                    <div className="card-title" style={{ color: '#86efac' }}>
                      <Home size={14} /> Gespeicherte Heimatadresse
                    </div>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => setDraft({ ...draft, homeLocation: null })}
                    >
                      <Trash2 size={12} /> Entfernen
                    </button>
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{draft.homeLocation.label}</div>
                  <div className="mono" style={{ fontSize: 11.5, color: '#94a3b8' }}>
                    {draft.homeLocation.lat.toFixed(5)}, {draft.homeLocation.lng.toFixed(5)}
                  </div>
                </div>
              ) : (
                <div className="card" style={{ fontSize: 12, color: '#94a3b8' }}>
                  Noch keine Heimatadresse hinterlegt. Suche unten nach deiner Straße, Hausnummer und deinem Ort.
                </div>
              )}

              <div className="card">
                <div className="card-title">Heimatadresse suchen &amp; festlegen</div>
                <div style={{ position: 'relative' }}>
                  <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
                    <Search
                      size={14}
                      style={{ position: 'absolute', left: 10, color: '#64748b', pointerEvents: 'none' }}
                    />
                    <input
                      className="input"
                      style={{ paddingLeft: 32 }}
                      placeholder="z. B. Musterstraße 12, 85579 Neubiberg"
                      value={homeQuery}
                      onChange={(e) => setHomeQuery(e.target.value)}
                    />
                    {homeSearching && (
                      <Loader2 size={14} style={{ position: 'absolute', right: 10, color: '#38bdf8' }} />
                    )}
                  </div>

                  {homeResults.length > 0 && (
                    <div className="search-dropdown">
                      {homeResults.map((item) => (
                        <button
                          key={item.id}
                          className="search-item"
                          onClick={() => {
                            const subFirst = item.sublabel
                              ? item.sublabel
                                  .split(',')
                                  .map((s) => s.trim())
                                  .find((s) => s && s.toLowerCase() !== item.label.trim().toLowerCase())
                              : '';
                            const fullLabel = subFirst ? `${item.label}, ${subFirst}` : item.label;
                            setDraft({
                              ...draft,
                              homeLocation: {
                                label: fullLabel,
                                lat: item.lat,
                                lng: item.lng,
                              },
                            });
                            setHomeQuery('');
                            setHomeResults([]);
                          }}
                        >
                          <span className="search-item-title">{item.label}</span>
                          <span className="search-item-sub">{item.sublabel}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                className={`toggle-chip ${draft.autoStartAtHome ? 'on' : ''}`}
                style={{ width: '100%' }}
                onClick={() => setDraft({ ...draft, autoStartAtHome: !draft.autoStartAtHome })}
              >
                <span>Neue Routen automatisch an der Heimatadresse starten</span>
                <span className="toggle-dot" />
              </button>
            </>
          )}

          {tab === 'cloud' && (
            <>
              {/* Google Auth Status Banner */}
              <div
                className="card"
                style={{
                  borderColor: cloudUser ? 'rgba(34,197,94,0.4)' : 'rgba(249,115,22,0.35)',
                  background: cloudUser ? 'rgba(34,197,94,0.08)' : 'rgba(249,115,22,0.06)',
                }}
              >
                <div className="card-header">
                  <div className="card-title" style={{ color: cloudUser ? '#86efac' : '#fdba74' }}>
                    <ShieldCheck size={14} />
                    {cloudUser
                      ? `Geschützt angemeldet: ${cloudUser.displayName || cloudUser.email}`
                      : 'Google-Login Schutz (Firestore)'}
                  </div>
                  {cloudUser ? (
                    <button className="btn btn-sm btn-danger" onClick={onGoogleLogout}>
                      <LogOut size={12} /> Abmelden
                    </button>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={!fbReady || authBusy}
                        onClick={async () => {
                          setAuthBusy(true);
                          setAuthStatus(null);
                          if (JSON.stringify(draft) !== JSON.stringify(settings)) {
                            onSave(draft);
                          }
                          const res = await onGoogleLogin(draft, false);
                          setAuthStatus({ ok: res.ok, text: res.message });
                          setAuthBusy(false);
                        }}
                      >
                        <LogIn size={12} /> {authBusy ? 'Anmeldung…' : 'Mit Google anmelden'}
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={!fbReady || authBusy}
                        title="Alternative für Safari / iPhone Web-App falls Popup nicht klappt"
                        onClick={async () => {
                          setAuthBusy(true);
                          setAuthStatus(null);
                          if (JSON.stringify(draft) !== JSON.stringify(settings)) {
                            onSave(draft);
                          }
                          const res = await onGoogleLogin(draft, true);
                          setAuthStatus({ ok: res.ok, text: res.message });
                          setAuthBusy(false);
                        }}
                      >
                        Weiterleitung
                      </button>
                    </div>
                  )}
                </div>
                {authStatus && (
                  <div
                    style={{
                      fontSize: 12,
                      padding: '8px 10px',
                      borderRadius: 8,
                      lineHeight: 1.45,
                      background: authStatus.ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.16)',
                      border: `1px solid ${authStatus.ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.45)'}`,
                      color: authStatus.ok ? '#86efac' : '#fca5a5',
                    }}
                  >
                    {authStatus.text}
                  </div>
                )}
                <div style={{ fontSize: 12, color: '#cbd5e1', lineHeight: 1.45 }}>
                  Aktuelle Domain: <code>{window.location.hostname}</code> · Geschützt unter{' '}
                  <code>users/&#123;uid&#125;/routes</code>.
                  {isStandalone && (
                    <div style={{ color: '#fdba74', marginTop: 4 }}>
                      <strong>Hinweis (Dock-App / iPhone-PWA):</strong> Apple trennt Google-Login-Popups in ein externes
                      Safari-Fenster. Nutze hier am besten den <strong>E-Mail/Passwort-Login</strong> direkt darunter (funktioniert
                      100 % ohne Popup!).
                    </div>
                  )}
                </div>

                {!cloudUser && fbReady && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                      marginTop: 4,
                      paddingTop: 10,
                      borderTop: '1px solid rgba(148,163,184,0.18)',
                    }}
                  >
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: '#e2e8f0' }}>
                      Direkt-Login mit E-Mail &amp; Passwort (ohne Popup – ideal für Freizeit-Board App &amp; iPhone)
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <input
                        className="input"
                        type="email"
                        placeholder="E-Mail-Adresse"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                      />
                      <input
                        className="input"
                        type="password"
                        placeholder="Passwort (mind. 6 Zeichen)"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={authBusy}
                        onClick={async () => {
                          setAuthBusy(true);
                          setAuthStatus(null);
                          const res = await onEmailLogin(loginEmail, loginPassword, false);
                          setAuthStatus({ ok: res.ok, text: res.message });
                          setAuthBusy(false);
                        }}
                      >
                        Anmelden
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={authBusy}
                        onClick={async () => {
                          setAuthBusy(true);
                          setAuthStatus(null);
                          const res = await onEmailLogin(loginEmail, loginPassword, true);
                          setAuthStatus({ ok: res.ok, text: res.message });
                          setAuthBusy(false);
                        }}
                      >
                        Neu registrieren
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Paste Box */}
              <div className="card">
                <div className="card-title">Schnell-Import: firebaseConfig einfügen</div>
                <textarea
                  className="input mono"
                  rows={3}
                  style={{ fontSize: 11.5 }}
                  placeholder='Einfach den kompletten Block const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "..." }; aus der Firebase Console hier einfügen…'
                  value={pasteBox}
                  onChange={(e) => setPasteBox(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11.5, color: pasteMsg?.includes('erfolgreich') ? '#86efac' : '#fca5a5' }}>
                    {pasteMsg || 'Automatische Erkennung aller 6 Firebase-Felder'}
                  </span>
                  <button className="btn btn-sm" onClick={handleParsePaste} disabled={!pasteBox.trim()}>
                    Übernehmen
                  </button>
                </div>
              </div>

              {/* Individual Fields */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  API Key *
                  <input
                    className="input"
                    type="password"
                    style={{ marginTop: 3 }}
                    placeholder="AIzaSy..."
                    value={draft.firebaseConfig.apiKey}
                    onChange={(e) =>
                      setDraft({ ...draft, firebaseConfig: { ...draft.firebaseConfig, apiKey: e.target.value } })
                    }
                  />
                </label>
                <label style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  Auth Domain *
                  <input
                    className="input"
                    style={{ marginTop: 3 }}
                    placeholder="dein-projekt.firebaseapp.com"
                    value={draft.firebaseConfig.authDomain}
                    onChange={(e) =>
                      setDraft({ ...draft, firebaseConfig: { ...draft.firebaseConfig, authDomain: e.target.value } })
                    }
                  />
                </label>
                <label style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  Project ID *
                  <input
                    className="input"
                    style={{ marginTop: 3 }}
                    placeholder="dein-projekt-id"
                    value={draft.firebaseConfig.projectId}
                    onChange={(e) =>
                      setDraft({ ...draft, firebaseConfig: { ...draft.firebaseConfig, projectId: e.target.value } })
                    }
                  />
                </label>
                <label style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  App ID
                  <input
                    className="input"
                    style={{ marginTop: 3 }}
                    placeholder="1:123456:web:abcdef"
                    value={draft.firebaseConfig.appId}
                    onChange={(e) =>
                      setDraft({ ...draft, firebaseConfig: { ...draft.firebaseConfig, appId: e.target.value } })
                    }
                  />
                </label>
              </div>

              {/* Firestore Security Rules */}
              <div className="card">
                <div className="card-header">
                  <div className="card-title">Firestore Security Rules (nur dein Google-Konto)</div>
                  <button className="btn btn-sm" onClick={handleCopyRules}>
                    {copiedRules ? <Check size={13} color="#22c55e" /> : <Copy size={13} />}
                    {copiedRules ? 'Kopiert' : 'Rules kopieren'}
                  </button>
                </div>
                <pre className="code-block">{FIREBASE_RULES_SNIPPET}</pre>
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
                Optionaler CORS-Proxy (z. B. Cloudflare Worker / Firebase Function)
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
            {tab === 'cloud' && cloudUser ? (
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
