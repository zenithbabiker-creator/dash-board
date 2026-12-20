import type { GpsRecord, RouteSegment } from '../api/contracts.ts';

export const DEFAULT_GAP_THRESHOLD_MINUTES = 25;
export const DEFAULT_STALE_THRESHOLD_MINUTES = 25;

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function getRecordTimestampMs(
  record: Pick<GpsRecord, 'capturedAt' | 'capturedAtEpoch'>
): number {
  if (typeof record.capturedAtEpoch === 'number' && Number.isFinite(record.capturedAtEpoch)) {
    return record.capturedAtEpoch < 1e11 ? record.capturedAtEpoch * 1000 : record.capturedAtEpoch;
  }
  return Date.parse(record.capturedAt);
}

/**
 * Deduplicates GPS records strictly by unique backend `id`, preserving first-seen item.
 */
export function deduplicateRecordsById(records: readonly GpsRecord[]): GpsRecord[] {
  const seen = new Set<string>();
  const out: GpsRecord[] = [];
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id) continue;
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(record);
  }
  return out;
}

/**
 * Sorts GPS records chronologically ascending using `capturedAtEpoch` (when available)
 * or `capturedAt`, deduplicated by `id`. Preserves `serverReceivedAt` untouched.
 */
export function sortRecordsByCapturedAt(records: readonly GpsRecord[]): GpsRecord[] {
  return deduplicateRecordsById(records)
    .filter(
      (r) =>
        isValidCoordinate(r.latitude, r.longitude) && !Number.isNaN(getRecordTimestampMs(r))
    )
    .sort((a, b) => {
      const diff = getRecordTimestampMs(a) - getRecordTimestampMs(b);
      if (diff !== 0) return diff;
      return 0;
    });
}

/**
 * Splits GPS records into discrete route segments:
 * 1) Never connects points belonging to different `sessionId` values.
 * 2) Splits within the same session whenever consecutive capture gap exceeds `gapThresholdMinutes`.
 * 3) Never interpolates or fabricates missing coordinates.
 */
export function segmentRoutePoints(
  records: readonly GpsRecord[],
  gapThresholdMinutes: number = DEFAULT_GAP_THRESHOLD_MINUTES
): RouteSegment[] {
  const sorted = sortRecordsByCapturedAt(records);
  if (sorted.length === 0) return [];

  const thresholdMs = Math.max(1, gapThresholdMinutes) * 60_000;

  // Group chronologically sorted points per sessionId so concurrent sessions never interleave-split
  const bySession = new Map<string, GpsRecord[]>();
  for (const record of sorted) {
    const list = bySession.get(record.sessionId);
    if (list) {
      list.push(record);
    } else {
      bySession.set(record.sessionId, [record]);
    }
  }

  const rawSegments: Array<Omit<RouteSegment, 'segmentIndex'> & { startMs: number }> = [];

  for (const [sessionId, sessionPoints] of bySession.entries()) {
    let currentPoints: GpsRecord[] = [sessionPoints[0]];
    let gapBeforeMinutes: number | null = null;

    for (let i = 1; i < sessionPoints.length; i++) {
      const prev = sessionPoints[i - 1];
      const curr = sessionPoints[i];
      const deltaMs = getRecordTimestampMs(curr) - getRecordTimestampMs(prev);

      if (deltaMs > thresholdMs) {
        rawSegments.push({
          sessionId,
          points: currentPoints,
          startedAt: currentPoints[0].capturedAt,
          endedAt: currentPoints[currentPoints.length - 1].capturedAt,
          gapBeforeMinutes,
          startMs: getRecordTimestampMs(currentPoints[0]),
        });
        currentPoints = [curr];
        gapBeforeMinutes = Math.round(deltaMs / 60_000);
      } else {
        currentPoints.push(curr);
      }
    }

    rawSegments.push({
      sessionId,
      points: currentPoints,
      startedAt: currentPoints[0].capturedAt,
      endedAt: currentPoints[currentPoints.length - 1].capturedAt,
      gapBeforeMinutes,
      startMs: getRecordTimestampMs(currentPoints[0]),
    });
  }

  rawSegments.sort((a, b) => {
    const diff = a.startMs - b.startMs;
    if (diff !== 0) return diff;
    return a.sessionId.localeCompare(b.sessionId);
  });

  return rawSegments.map(({ startMs: _startMs, ...seg }, idx) => ({
    segmentIndex: idx + 1,
    ...seg,
  }));
}

export function isGpsPointStale(
  capturedAt: string | null | undefined,
  staleAfterMinutes: number = DEFAULT_STALE_THRESHOLD_MINUTES,
  nowMs: number = Date.now(),
  capturedAtEpoch?: number | null
): boolean {
  const parsed =
    typeof capturedAtEpoch === 'number' && Number.isFinite(capturedAtEpoch)
      ? capturedAtEpoch < 1e11
        ? capturedAtEpoch * 1000
        : capturedAtEpoch
      : capturedAt
        ? Date.parse(capturedAt)
        : Number.NaN;
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed > staleAfterMinutes * 60_000;
}

export function getMinutesSince(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
  epoch?: number | null
): number | null {
  const parsed =
    typeof epoch === 'number' && Number.isFinite(epoch)
      ? epoch < 1e11
        ? epoch * 1000
        : epoch
      : iso
        ? Date.parse(iso)
        : Number.NaN;
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, Math.round((nowMs - parsed) / 60_000));
}
