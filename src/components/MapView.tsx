import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertTriangle, Info, Maximize2, RefreshCw } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type { Employee, GpsRecord, RouteSegment, TrackingSession } from '../api/contracts.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling.ts';
import { formatTimestamp } from '../i18n/translations.ts';
import { buildLocalDateRangeIso } from '../utils/dateRange.ts';
import {
  DEFAULT_GAP_THRESHOLD_MINUTES,
  getMinutesSince,
  isGpsPointStale,
  segmentRoutePoints,
} from '../utils/gpsSegmentation.ts';
import { ApiErrorNotice, EmptyState } from './StateViews.tsx';

const DEFAULT_TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_TILE_ATTR =
  import.meta.env.VITE_MAP_TILE_ATTRIBUTION || '© OpenStreetMap contributors';

const SEGMENT_COLORS = ['#15803D', '#0369A1', '#B45309', '#7E22CE', '#BE123C'];

export function MapView({
  initialEmployeeId = '',
  initialSessionId = '',
  initialMode = 'active',
}: {
  initialEmployeeId?: string;
  initialSessionId?: string;
  initialMode?: 'active' | 'historical';
}) {
  const { t, lang } = useI18n();
  const [mode, setMode] = useState<'active' | 'historical'>(initialMode);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(initialEmployeeId);
  const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [gapThresholdMin, setGapThresholdMin] = useState(DEFAULT_GAP_THRESHOLD_MINUTES);

  const [activeMarkersData, setActiveMarkersData] = useState<
    Array<{ session: TrackingSession; latestRecord: GpsRecord | null }>
  >([]);
  const [historicalRecords, setHistoricalRecords] = useState<GpsRecord[]>([]);
  const [historicalTotal, setHistoricalTotal] = useState<number>(0);
  const [historicalTruncated, setHistoricalTruncated] = useState<boolean>(false);

  const [selectedPoint, setSelectedPoint] = useState<{
    record: GpsRecord;
    segmentIndex?: number;
    gapBeforeMinutes?: number | null;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (initialEmployeeId) setSelectedEmployeeId(initialEmployeeId);
    if (initialSessionId) setSelectedSessionId(initialSessionId);
    if (initialMode) setMode(initialMode);
  }, [initialEmployeeId, initialSessionId, initialMode]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [24.7136, 46.6753],
      zoom: 6,
      zoomControl: true,
    });

    L.tileLayer(DEFAULT_TILE_URL, {
      attribution: DEFAULT_TILE_ATTR,
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Load full paginated employee filter options
  useEffect(() => {
    dashboardApi
      .fetchAllEmployees()
      .then((res) => setEmployees(res.data))
      .catch(() => {});
  }, []);

  // Load paginated sessions for historical filter dropdown when employee/dates change
  useEffect(() => {
    if (mode !== 'historical') return;
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
    dashboardApi
      .fetchAllSessions({
        employeeId: selectedEmployeeId || undefined,
        from,
        to,
      })
      .then((res) => setSessions(res.data))
      .catch(() => setSessions([]));
  }, [mode, selectedEmployeeId, fromDate, toDate]);

  const loadMapData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSelectedPoint(null);

    try {
      if (mode === 'active') {
        const activeSess = await dashboardApi.fetchAllSessions({ status: 'active' });
        const settled = await Promise.all(
          activeSess.data.map(async (session) => {
            try {
              // Backend returns records in DESC order -> index 0 is the latest captured point
              const recPage = await dashboardApi.getRecords({
                sessionId: session.id,
                page: 1,
                limit: 1,
              });
              return { session, latestRecord: recPage.data[0] ?? null };
            } catch {
              return { session, latestRecord: null };
            }
          })
        );
        setActiveMarkersData(settled);
      } else {
        const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
        // Fetch across all pages (limit=500) deduplicated by id; never depend on /sessions/:id 1000-cap
        const allRecs = await dashboardApi.fetchAllRecords({
          employeeId: selectedEmployeeId || undefined,
          sessionId: selectedSessionId || undefined,
          from,
          to,
        });
        setHistoricalRecords(allRecs.data);
        setHistoricalTotal(allRecs.total);
        setHistoricalTruncated(allRecs.truncated);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [mode, selectedEmployeeId, selectedSessionId, fromDate, toDate]);

  useEffect(() => {
    loadMapData();
  }, [loadMapData]);

  // 60s visibility-aware polling strictly for active sessions mode
  useVisibilityPolling(loadMapData, 60_000, mode === 'active');

  const routeSegments: RouteSegment[] = useMemo(() => {
    if (mode !== 'historical') return [];
    return segmentRoutePoints(historicalRecords, gapThresholdMin);
  }, [mode, historicalRecords, gapThresholdMin]);

  const fitMapToCurrentBounds = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const coords: Array<[number, number]> = [];
    if (mode === 'active') {
      for (const item of activeMarkersData) {
        if (item.latestRecord) {
          coords.push([item.latestRecord.latitude, item.latestRecord.longitude]);
        }
      }
    } else {
      for (const seg of routeSegments) {
        for (const pt of seg.points) {
          coords.push([pt.latitude, pt.longitude]);
        }
      }
    }

    if (coords.length > 0) {
      map.fitBounds(L.latLngBounds(coords), { padding: [36, 36], maxZoom: 16 });
    }
  }, [mode, activeMarkersData, routeSegments]);

  // Draw Leaflet layers whenever data updates (each RouteSegment is isolated per sessionId)
  useEffect(() => {
    const group = layerGroupRef.current;
    const map = mapInstanceRef.current;
    if (!group || !map) return;

    group.clearLayers();

    if (mode === 'active') {
      for (const { session, latestRecord } of activeMarkersData) {
        if (!latestRecord) continue;
        const stale = isGpsPointStale(
          latestRecord.capturedAt,
          25,
          Date.now(),
          latestRecord.capturedAtEpoch
        );
        const marker = L.circleMarker([latestRecord.latitude, latestRecord.longitude], {
          radius: 9,
          color: '#FFFFFF',
          weight: 2,
          fillColor: stale ? '#D97706' : '#15803D',
          fillOpacity: 0.95,
        });

        marker.on('click', () => {
          setSelectedPoint({ record: latestRecord });
        });
        marker.bindTooltip(
          `${session.employeeName || session.employeeCode || session.employeeId} (${formatTimestamp(
            latestRecord.capturedAt,
            lang
          )})`
        );
        marker.addTo(group);
      }
    } else {
      routeSegments.forEach((seg, idx) => {
        const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
        const latlngs = seg.points.map((p) => [p.latitude, p.longitude] as [number, number]);

        if (latlngs.length >= 2) {
          L.polyline(latlngs, {
            color,
            weight: 4,
            opacity: 0.85,
          }).addTo(group);
        }

        seg.points.forEach((pt, ptIdx) => {
          const isFirstGlobal = idx === 0 && ptIdx === 0;
          const isLastGlobal =
            idx === routeSegments.length - 1 && ptIdx === seg.points.length - 1;

          const marker = L.circleMarker([pt.latitude, pt.longitude], {
            radius: isFirstGlobal || isLastGlobal ? 8 : 5,
            color: '#FFFFFF',
            weight: 2,
            fillColor: isFirstGlobal ? '#15803D' : isLastGlobal ? '#DC2626' : color,
            fillOpacity: 0.95,
          });

          marker.on('click', () => {
            setSelectedPoint({
              record: pt,
              segmentIndex: seg.segmentIndex,
              gapBeforeMinutes: ptIdx === 0 ? seg.gapBeforeMinutes : null,
            });
          });

          if (isFirstGlobal) {
            marker.bindTooltip(t.map.startMarker);
          } else if (isLastGlobal) {
            marker.bindTooltip(t.map.endMarker);
          }

          marker.addTo(group);
        });
      });
    }

    fitMapToCurrentBounds();
  }, [mode, activeMarkersData, routeSegments, lang, t.map.startMarker, t.map.endMarker, fitMapToCurrentBounds]);

  const totalDisplayedPoints =
    mode === 'active'
      ? activeMarkersData.filter((d) => d.latestRecord !== null).length
      : routeSegments.reduce((acc, seg) => acc + seg.points.length, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.map.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.map.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setMode('active')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'active'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.map.modeActive}
            </button>
            <button
              type="button"
              onClick={() => setMode('historical')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'historical'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.map.modeHistorical}
            </button>
          </div>

          <button
            type="button"
            onClick={fitMapToCurrentBounds}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.map.fitRoute}</span>
          </button>

          <button
            type="button"
            onClick={() => loadMapData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t.common.refresh}</span>
          </button>
        </div>
      </div>

      {/* Historical Route Controls */}
      {mode === 'historical' && (
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              {t.map.selectEmployee}
            </label>
            <select
              value={selectedEmployeeId}
              onChange={(e) => {
                setSelectedEmployeeId(e.target.value);
                setSelectedSessionId('');
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
            >
              <option value="">{t.map.allEmployees}</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} — {emp.fullName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              {t.map.selectSession}
            </label>
            <select
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
            >
              <option value="">{t.map.allSessions}</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} ({t.sessions.statuses[s.status] ?? t.common.notAvailable})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">{t.map.fromDate}</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">{t.map.toDate}</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              {t.map.gapThreshold}
            </label>
            <input
              type="number"
              min={5}
              max={180}
              value={gapThresholdMin}
              onChange={(e) => setGapThresholdMin(Math.max(5, Number(e.target.value) || 25))}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>
        </div>
      )}

      {mode === 'historical' && historicalTruncated && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            {t.common.partialResultsWarning
              .replace('{loaded}', String(historicalRecords.length))
              .replace('{total}', String(historicalTotal))}
          </span>
        </div>
      )}

      {error !== null && <ApiErrorNotice error={error} onRetry={loadMapData} />}

      {/* Map + Inspector Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div ref={mapContainerRef} className="h-[480px] w-full bg-slate-100" />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {t.map.totalPoints}: {totalDisplayedPoints}
              {mode === 'historical' ? ` · ${t.map.segmentCount}: ${routeSegments.length}` : ''}
            </span>
            <span>{mode === 'active' ? t.map.activeOnlyRule : t.map.segmentationRule}</span>
          </div>
        </div>

        <aside className="lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="border-b border-slate-100 pb-3 text-sm font-semibold text-slate-900">
            {t.map.pointInspector}
          </h2>

          {!selectedPoint ? (
            totalDisplayedPoints === 0 && !loading ? (
              <EmptyState title={t.common.noData} />
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-600">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>{mode === 'active' ? t.map.activeOnlyRule : t.map.segmentationRule}</span>
                </div>

                {mode === 'historical' && routeSegments.length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <h3 className="text-xs font-semibold text-slate-800">
                      {t.map.segmentCount}: {routeSegments.length}
                    </h3>
                    <div className="max-h-64 space-y-2 overflow-y-auto">
                      {routeSegments.map((seg, idx) => (
                        <button
                          key={`${seg.sessionId}-${seg.segmentIndex}`}
                          type="button"
                          onClick={() => {
                            const map = mapInstanceRef.current;
                            if (!map || seg.points.length === 0) return;
                            const bounds = L.latLngBounds(
                              seg.points.map((p) => [p.latitude, p.longitude] as [number, number])
                            );
                            map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
                          }}
                          className="w-full rounded-md border border-slate-200 p-2.5 text-start text-xs transition-colors hover:bg-slate-50"
                        >
                          <div className="flex items-center justify-between font-medium text-slate-900">
                            <span className="flex items-center gap-2">
                              <span
                                className="inline-block h-2.5 w-2.5 rounded-full"
                                style={{
                                  backgroundColor: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
                                }}
                                aria-hidden="true"
                              />
                              <span>
                                {t.map.segmentLabel} #{seg.segmentIndex}
                              </span>
                            </span>
                            <span className="font-mono text-slate-600 tabular-nums">
                              {seg.points.length} pts
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-600 truncate">
                            {seg.sessionId}
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-slate-500">
                            {formatTimestamp(seg.startedAt, lang)} — {formatTimestamp(seg.endedAt, lang)}
                          </div>
                          {seg.gapBeforeMinutes !== null && (
                            <div className="mt-1 text-[11px] font-medium text-amber-700">
                              {t.map.gapBefore}: {seg.gapBeforeMinutes} {t.map.minutes}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-500 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#15803D]" aria-hidden="true" />
                    <span>{t.map.startMarker} / {t.overview.freshData}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#D97706]" aria-hidden="true" />
                    <span>{t.map.staleBadge}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
                    <span>{t.map.endMarker}</span>
                  </div>
                </div>
              </div>
            )
          ) : (
            <dl className="space-y-3 text-xs">
              {isGpsPointStale(
                selectedPoint.record.capturedAt,
                25,
                Date.now(),
                selectedPoint.record.capturedAtEpoch
              ) && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-900 font-medium">
                  {t.map.staleBadge} (
                  {t.common.minutesAgo.replace(
                    '{minutes}',
                    String(
                      getMinutesSince(
                        selectedPoint.record.capturedAt,
                        Date.now(),
                        selectedPoint.record.capturedAtEpoch
                      ) ?? 0
                    )
                  )}
                  )
                </div>
              )}

              <div>
                <dt className="text-slate-500">{t.employees.employeeCode}</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  {selectedPoint.record.employeeName ||
                    selectedPoint.record.employeeCode ||
                    selectedPoint.record.employeeId}
                </dd>
              </div>

              <div>
                <dt className="text-slate-500">{t.sessions.sessionId}</dt>
                <dd className="mt-0.5 font-mono text-slate-900">{selectedPoint.record.sessionId}</dd>
              </div>

              <div>
                <dt className="text-slate-500">{t.map.coordinates}</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  {selectedPoint.record.latitude.toFixed(6)},{' '}
                  {selectedPoint.record.longitude.toFixed(6)}
                </dd>
              </div>

              <div>
                <dt className="text-slate-500">{t.overview.capturedAt}</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  {formatTimestamp(selectedPoint.record.capturedAt, lang)}
                </dd>
              </div>

              <div>
                <dt className="text-slate-500">{t.overview.serverReceivedAt}</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  {formatTimestamp(selectedPoint.record.serverReceivedAt, lang)}
                </dd>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <dt className="text-slate-500">{t.map.accuracy}</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    {selectedPoint.record.accuracy !== null &&
                    selectedPoint.record.accuracy !== undefined
                      ? `${selectedPoint.record.accuracy} m`
                      : t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.map.provider}</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    {selectedPoint.record.provider || t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.map.batteryPercent}</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    {selectedPoint.record.batteryPercent !== null &&
                    selectedPoint.record.batteryPercent !== undefined
                      ? `${selectedPoint.record.batteryPercent}%`
                      : t.common.notAvailable}
                  </dd>
                </div>
              </div>

              {selectedPoint.segmentIndex !== undefined && (
                <div>
                  <dt className="text-slate-500">{t.map.segmentLabel}</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    #{selectedPoint.segmentIndex}
                    {selectedPoint.gapBeforeMinutes
                      ? ` · ${t.map.gapBefore}: ${selectedPoint.gapBeforeMinutes} ${t.map.minutes}`
                      : ''}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </aside>
      </div>
    </div>
  );
}
