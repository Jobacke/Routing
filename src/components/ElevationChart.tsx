import React, { useEffect, useMemo, useState } from 'react';
import { ComputedRoute, RoutePoint, VehicleMode } from '../types';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface ElevationChartProps {
  route: ComputedRoute;
  mode: VehicleMode;
  onHoverPoint: (pt: RoutePoint | null) => void;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m} min`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function gradeColor(g: number): string {
  if (g >= 10) return '#ef4444';
  if (g >= 6) return '#f97316';
  if (g >= 3) return '#eab308';
  return '#38bdf8';
}

export const ElevationChart: React.FC<ElevationChartProps> = ({ route, mode, onHoverPoint }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [route]);

  const sampled = useMemo(() => {
    const pts = route.points;
    if (pts.length <= 220) return pts;
    const step = pts.length / 220;
    const out: RoutePoint[] = [];
    for (let i = 0; i < 220; i++) {
      out.push(pts[Math.min(pts.length - 1, Math.floor(i * step))]);
    }
    out[out.length - 1] = pts[pts.length - 1];
    return out;
  }, [route]);

  const width = 920;
  const height = 104;
  const padX = 8;
  const padTop = 10;
  const padBottom = 16;

  const minE = route.minElevation;
  const maxE = Math.max(route.maxElevation, minE + 25);
  const maxDist = Math.max(1, route.distanceMeters);

  const xOf = (dist: number) => padX + (dist / maxDist) * (width - padX * 2);
  const yOf = (ele: number) => padTop + (1 - (ele - minE) / (maxE - minE)) * (height - padTop - padBottom);

  const areaPath = useMemo(() => {
    if (sampled.length < 2) return '';
    const line = sampled.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.distFromStart).toFixed(1)},${yOf(p.ele).toFixed(1)}`).join(' ');
    const lastX = xOf(sampled[sampled.length - 1].distFromStart).toFixed(1);
    const firstX = xOf(sampled[0].distFromStart).toFixed(1);
    const baseY = (height - padBottom).toFixed(1);
    return `${line} L${lastX},${baseY} L${firstX},${baseY} Z`;
  }, [sampled, minE, maxE, maxDist]);

  const strokePath = useMemo(() => {
    if (sampled.length < 2) return '';
    return sampled.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.distFromStart).toFixed(1)},${yOf(p.ele).toFixed(1)}`).join(' ');
  }, [sampled, minE, maxE, maxDist]);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.min(sampled.length - 1, Math.round(relX * (sampled.length - 1)));
    setHoverIdx(idx);
    onHoverPoint(sampled[idx] || null);
  };

  const handleMouseLeave = () => {
    setHoverIdx(null);
    onHoverPoint(null);
  };

  const hovered = hoverIdx !== null ? sampled[hoverIdx] : null;
  const curvinessLabel =
    route.curvinessScore >= 85 ? 'Extrem kurvig' : route.curvinessScore >= 50 ? 'Sehr kurvig' : route.curvinessScore >= 25 ? 'Ausgewogen' : 'Direkt';

  return (
    <div className="elevation-drawer">
      <div className="stats-strip">
        <div className="stat-group">
          <div className="stat-item">
            <span className="stat-label">Distanz</span>
            <span className="stat-value">{(route.distanceMeters / 1000).toFixed(1)} km</span>
          </div>
          <div className="stat-item">
            <span className="stat-label">Fahrzeit</span>
            <span className="stat-value">{formatDuration(route.durationSeconds)}</span>
          </div>
          <div className="stat-item">
            <span className="stat-label">Höhenmeter</span>
            <span className="stat-value">
              ↑ {route.elevationGain} m <span style={{ color: '#64748b', fontSize: 12 }}>↓ {route.elevationLoss} m</span>
            </span>
          </div>
          <div className="stat-item">
            <span className="stat-label">Max. Steigung</span>
            <span className="stat-value" style={{ color: gradeColor(route.maxGrade) }}>
              {route.maxGrade.toFixed(1)} %
            </span>
          </div>
          {mode === 'motorcycle' && (
            <div className="stat-item">
              <span className="stat-label">Kurvigkeit</span>
              <span className="stat-value" style={{ color: '#fb923c' }}>
                {curvinessLabel} ({route.curvinessScore}°/km)
              </span>
            </div>
          )}
          <div className="stat-item">
            <span className="stat-label">Belag (Asphalt)</span>
            <span className="stat-value">
              {route.surfaceStats.asphaltPct + route.surfaceStats.pavedPct}%
              {route.surfaceStats.unpavedPct > 3 && (
                <span style={{ color: '#f59e0b', fontSize: 11.5 }}> · {route.surfaceStats.unpavedPct}% Schotter</span>
              )}
            </span>
          </div>
        </div>

        <button className="btn btn-sm" onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          Höhenprofil
        </button>
      </div>

      {!collapsed && (
        <div style={{ position: 'relative' }}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            style={{ width: '100%', height: 96, display: 'block', cursor: 'crosshair' }}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="eleFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill="url(#eleFill)" />
            <path d={strokePath} fill="none" stroke="#38bdf8" strokeWidth="2.2" />

            {hovered && (
              <>
                <line
                  x1={xOf(hovered.distFromStart)}
                  y1={padTop}
                  x2={xOf(hovered.distFromStart)}
                  y2={height - padBottom}
                  stroke="#f8fafc"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={xOf(hovered.distFromStart)}
                  cy={yOf(hovered.ele)}
                  r="4.5"
                  fill={gradeColor(hovered.grade)}
                  stroke="#ffffff"
                  strokeWidth="1.8"
                />
              </>
            )}
          </svg>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 11,
              color: '#64748b',
              marginTop: 2,
            }}
            className="mono"
          >
            <span>0 km · {Math.round(sampled[0]?.ele ?? 0)} m</span>
            {hovered ? (
              <span style={{ color: '#e2e8f0', fontWeight: 600 }}>
                {(hovered.distFromStart / 1000).toFixed(1)} km · {Math.round(hovered.ele)} m ü. NN ·{' '}
                <span style={{ color: gradeColor(hovered.grade) }}>
                  {hovered.grade >= 0 ? '+' : ''}
                  {hovered.grade.toFixed(1)}%
                </span>
              </span>
            ) : (
              <span>
                Min {route.minElevation} m · Max {route.maxElevation} m
              </span>
            )}
            <span>{(route.distanceMeters / 1000).toFixed(1)} km</span>
          </div>
        </div>
      )}
    </div>
  );
};
