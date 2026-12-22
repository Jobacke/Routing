import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AppSettings,
  ComputedRoute,
  RouteHazard,
  RoutePreferences,
  Waypoint,
} from '../types';
import {
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  buildShareableRouteUrl,
  buildTomTomPlanUrl,
  buildWahooOAuthUrl,
  buildWazeUrl,
  downloadRouteFormat,
  pushRouteToWahooCloud,
} from '../services/exporters';
import { Check, Copy, Download, ExternalLink, QrCode, Send, Share2, X } from 'lucide-react';

interface ExportModalProps {
  routeName: string;
  route: ComputedRoute;
  waypoints: Waypoint[];
  hazards: RouteHazard[];
  prefs: RoutePreferences;
  settings: AppSettings;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  routeName,
  route,
  waypoints,
  hazards,
  prefs,
  settings,
  onClose,
  onOpenSettings,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [wahooBusy, setWahooBusy] = useState(false);
  const [wahooMsg, setWahooMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const shareUrl = buildShareableRouteUrl(routeName, waypoints, prefs);

  useEffect(() => {
    QRCode.toDataURL(shareUrl, {
      width: 180,
      margin: 1,
      color: { dark: '#0b0f17', light: '#f8fafc' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [shareUrl]);

  const handleCopyShareUrl = async () => {
    await navigator.clipboard.writeText(shareUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: routeName || 'ApexRoute Tour',
          text: `${routeName} (${(route.distanceMeters / 1000).toFixed(1)} km, ↑ ${route.elevationGain} m)`,
          url: shareUrl,
        });
      } catch {
        // cancelled
      }
    } else {
      handleCopyShareUrl();
    }
  };

  const handleWahooPush = async () => {
    if (!settings.wahooAccessToken.trim()) {
      setWahooMsg({
        ok: false,
        text: 'Bitte zuerst Wahoo Access Token in den Einstellungen hinterlegen oder den QR-Code / FIT-Download nutzen.',
      });
      return;
    }
    setWahooBusy(true);
    setWahooMsg(null);
    try {
      const res = await pushRouteToWahooCloud(routeName, route, settings.wahooAccessToken, settings.wahooProxyUrl);
      setWahooMsg({ ok: res.ok, text: res.message });
    } catch (err: any) {
      setWahooMsg({ ok: false, text: err?.message || 'Fehler beim Senden an Wahoo.' });
    } finally {
      setWahooBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={18} color="#38bdf8" />
            <strong style={{ fontSize: 15 }}>Export &amp; Navi / Wahoo ELEMNT Sync</strong>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Dateiformate */}
          <div className="card">
            <div className="card-title">Dateiformate herunterladen</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
              <button
                className="btn btn-primary"
                onClick={() => downloadRouteFormat('gpx', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> GPX 1.1
              </button>
              <button
                className="btn"
                onClick={() => downloadRouteFormat('fit', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> FIT (Wahoo)
              </button>
              <button
                className="btn"
                onClick={() => downloadRouteFormat('tcx', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> TCX (Cues)
              </button>
              <button
                className="btn"
                onClick={() => downloadRouteFormat('itn', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> ITN (TomTom)
              </button>
              <button
                className="btn"
                onClick={() => downloadRouteFormat('kml', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> KML
              </button>
              <button
                className="btn"
                onClick={() => downloadRouteFormat('geojson', routeName, route, waypoints, hazards, prefs)}
              >
                <Download size={14} /> GeoJSON
              </button>
            </div>
            <div style={{ fontSize: 11.5, color: '#94a3b8', lineHeight: 1.45 }}>
              <strong>Tipp:</strong> <code>.fit</code> &amp; <code>.tcx</code> enthalten Abbiegehinweise für{' '}
              <strong>Wahoo ELEMNT</strong> &amp; Garmin. <code>.gpx</code> &amp; <code>.itn</code> passen direkt für{' '}
              <strong>TomTom Rider / Plan.TomTom.com</strong>, Calimoto &amp; BMW ConnectedRide.
            </div>
          </div>

          {/* Wahoo ELEMNT + iPhone QR Transfer */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <QrCode size={14} /> Wahoo ELEMNT &amp; iPhone Transfer
              </div>
              <button className="btn btn-sm" onClick={onOpenSettings}>
                Wahoo OAuth einrichten
              </button>
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
              {qrDataUrl && (
                <div
                  style={{
                    background: '#f8fafc',
                    padding: 8,
                    borderRadius: 10,
                    display: 'inline-flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <img src={qrDataUrl} alt="Route QR Code" style={{ width: 136, height: 136, display: 'block' }} />
                  <span style={{ fontSize: 10.5, color: '#0f172a', fontWeight: 700 }}>Mit iPhone scannen</span>
                </div>
              )}

              <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.45 }}>
                  <strong>Sofort auf Wahoo ELEMNT (ohne API-Key):</strong> QR-Code mit dem iPhone scannen → Route öffnet sich
                  direkt → auf <em>FIT</em> oder <em>GPX</em> tippen → <em>„In ELEMNT öffnen“</em> wählen.
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" onClick={handleWahooPush} disabled={wahooBusy}>
                    <Send size={14} /> {wahooBusy ? 'Sende an Wahoo…' : 'Direkt an Wahoo Cloud senden'}
                  </button>
                  {settings.wahooClientId.trim() && (
                    <a
                      className="btn"
                      href={buildWahooOAuthUrl(settings.wahooClientId)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ textDecoration: 'none' }}
                    >
                      <ExternalLink size={14} /> Wahoo Login
                    </a>
                  )}
                  <button className="btn" onClick={handleNativeShare}>
                    <Share2 size={14} /> Teilen / AirDrop
                  </button>
                  <button className="btn" onClick={handleCopyShareUrl}>
                    {copiedUrl ? <Check size={14} color="#22c55e" /> : <Copy size={14} />}
                    {copiedUrl ? 'Link kopiert' : 'Link kopieren'}
                  </button>
                </div>

                {wahooMsg && (
                  <div
                    style={{
                      fontSize: 12,
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: wahooMsg.ok ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.14)',
                      color: wahooMsg.ok ? '#86efac' : '#fca5a5',
                    }}
                  >
                    {wahooMsg.text}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Direkt in Navisysteme öffnen */}
          <div className="card">
            <div className="card-title">Direkt in Navigations-Apps öffnen</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-primary"
                onClick={() => {
                  downloadRouteFormat('gpx', routeName, route, waypoints, hazards, prefs);
                  setTimeout(() => {
                    window.open(buildTomTomPlanUrl(waypoints), '_blank', 'noopener,noreferrer');
                  }, 350);
                }}
                title="Lädt die GPX-Datei herunter und öffnet direkt Plan.TomTom.com zum Reinziehen"
              >
                <Download size={14} /> GPX laden &amp; TomTom öffnen
              </button>
              <a
                className="btn"
                href={buildWazeUrl(waypoints)}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={14} /> Waze (Ziel-Navi)
              </a>
              <a
                className="btn"
                href={buildGoogleMapsUrl(waypoints, prefs.mode)}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={14} /> Google Maps
              </a>
              <a
                className="btn"
                href={buildAppleMapsUrl(waypoints, prefs.mode)}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={14} /> Apple Maps
              </a>
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.45 }}>
              <strong>TomTom</strong> erlaubt leider keine direkte Routenübergabe per URL – der Button lädt daher deine{' '}
              <code>.gpx</code>-Datei herunter und öffnet <em>Plan.TomTom.com</em> direkt daneben (dort über{' '}
              <em>Meine Elemente → Routen → GPX importieren</em> reinziehen).
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
