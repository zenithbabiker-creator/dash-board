import { describe, expect, it } from 'vitest';
import type { GpsRecord } from '../src/api/contracts.ts';
import {
  deduplicateRecordsById,
  isGpsPointStale,
  segmentRoutePoints,
  sortRecordsByCapturedAt,
} from '../src/utils/gpsSegmentation.ts';
import { buildLocalDateRangeIso, endOfLocalDayIso, startOfLocalDayIso } from '../src/utils/dateRange.ts';
import { buildCsvDocument, escapeCsvCell } from '../src/utils/csv.ts';

function makeRecord(overrides: Partial<GpsRecord> & { id: string; capturedAt: string }): GpsRecord {
  return {
    sessionId: 'sess-1',
    employeeId: 'emp-1',
    latitude: 24.7136,
    longitude: 46.6753,
    accuracy: 8,
    provider: 'gps',
    batteryPercent: 85,
    serverReceivedAt: '2026-11-25T10:30:00Z',
    ...overrides,
  };
}

describe('GPS Ordering, Session Segmentation, Deduplication & Date Ranges', () => {
  it('reads id, accuracy, batteryPercent, provider, capturedAt and sorts strictly by capturedAtEpoch / capturedAt', () => {
    const outOfOrder: GpsRecord[] = [
      makeRecord({
        id: 'p3',
        capturedAt: '2026-11-25T08:20:00Z',
        capturedAtEpoch: Date.parse('2026-11-25T08:20:00Z'),
        serverReceivedAt: '2026-11-25T08:21:00Z',
        accuracy: 12,
        batteryPercent: 72,
        provider: 'fused',
      }),
      makeRecord({
        id: 'p1',
        capturedAt: '2026-11-25T08:00:00Z',
        capturedAtEpoch: Date.parse('2026-11-25T08:00:00Z'),
        serverReceivedAt: '2026-11-25T09:15:00Z',
        accuracy: 5,
        batteryPercent: 80,
        provider: 'gps',
      }),
      makeRecord({
        id: 'p2',
        capturedAt: '2026-11-25T08:10:00Z',
        capturedAtEpoch: Date.parse('2026-11-25T08:10:00Z'),
        serverReceivedAt: '2026-11-25T08:11:00Z',
      }),
    ];

    const sorted = sortRecordsByCapturedAt(outOfOrder);
    expect(sorted.map((r) => r.id)).toEqual(['p1', 'p2', 'p3']);
    expect(sorted[0].accuracy).toBe(5);
    expect(sorted[0].batteryPercent).toBe(80);
    expect(sorted[0].provider).toBe('gps');
    expect(sorted[2].provider).toBe('fused');
    expect(sorted[0].serverReceivedAt).toBe('2026-11-25T09:15:00Z');
  });

  it('preserves relative order when capturedAt timestamps are equal without assuming id ordering', () => {
    const tied: GpsRecord[] = [
      makeRecord({ id: 'uuid-z', capturedAt: '2026-11-25T08:10:00Z', capturedAtEpoch: 1795594200000 }),
      makeRecord({ id: 'uuid-a', capturedAt: '2026-11-25T08:10:00Z', capturedAtEpoch: 1795594200000 }),
    ];

    const sorted = sortRecordsByCapturedAt(tied);
    expect(sorted.map((r) => r.id)).toEqual(['uuid-z', 'uuid-a']);
    const segments = segmentRoutePoints(tied, 25);
    expect(segments).toHaveLength(1);
    expect(segments[0].points.map((r) => r.id)).toEqual(['uuid-z', 'uuid-a']);
  });

  it('deduplicates GPS records by unique backend id across merged pages', () => {
    const page1 = [
      makeRecord({ id: 'rec-1', capturedAt: '2026-11-25T08:00:00Z' }),
      makeRecord({ id: 'rec-2', capturedAt: '2026-11-25T08:10:00Z' }),
    ];
    const page2 = [
      makeRecord({ id: 'rec-2', capturedAt: '2026-11-25T08:10:00Z' }),
      makeRecord({ id: 'rec-3', capturedAt: '2026-11-25T08:20:00Z' }),
    ];

    const merged = deduplicateRecordsById([...page1, ...page2]);
    expect(merged.map((r) => r.id)).toEqual(['rec-1', 'rec-2', 'rec-3']);
  });

  it('splits different sessionId routes even when < 25m apart and < 1 minute apart, while keeping a single session continuous', () => {
    const records: GpsRecord[] = [
      // Session A ends at (24.713600, 46.675300) at 08:10:00
      makeRecord({
        id: 's1-1',
        sessionId: 'sess-A',
        capturedAt: '2026-11-25T08:00:00Z',
        latitude: 24.7135,
        longitude: 46.6752,
      }),
      makeRecord({
        id: 's1-2',
        sessionId: 'sess-A',
        capturedAt: '2026-11-25T08:10:00Z',
        latitude: 24.7136,
        longitude: 46.6753,
      }),
      // Session B starts 30 seconds later and ~5 meters away (< 25m and < 25min)
      makeRecord({
        id: 's2-1',
        sessionId: 'sess-B',
        capturedAt: '2026-11-25T08:10:30Z',
        latitude: 24.71364,
        longitude: 46.67534,
      }),
      makeRecord({
        id: 's2-2',
        sessionId: 'sess-B',
        capturedAt: '2026-11-25T08:20:30Z',
        latitude: 24.714,
        longitude: 46.676,
      }),
    ];

    const segments = segmentRoutePoints(records, 25);
    expect(segments).toHaveLength(2);
    expect(segments[0].sessionId).toBe('sess-A');
    expect(segments[0].points.map((p) => p.id)).toEqual(['s1-1', 's1-2']);
    expect(segments[1].sessionId).toBe('sess-B');
    expect(segments[1].points.map((p) => p.id)).toEqual(['s2-1', 's2-2']);
    // Must not link end of sess-A to start of sess-B
    expect(segments[0].points[segments[0].points.length - 1].sessionId).not.toBe(
      segments[1].points[0].sessionId
    );
  });

  it('keeps points of the same session in one segment when overlapping with another session and no time gap exists', () => {
    const records: GpsRecord[] = [
      makeRecord({ id: 'a1', sessionId: 'sess-A', capturedAt: '2026-11-25T08:00:00Z' }),
      makeRecord({ id: 'b1', sessionId: 'sess-B', capturedAt: '2026-11-25T08:05:00Z' }),
      makeRecord({ id: 'a2', sessionId: 'sess-A', capturedAt: '2026-11-25T08:10:00Z' }),
      makeRecord({ id: 'b2', sessionId: 'sess-B', capturedAt: '2026-11-25T08:15:00Z' }),
    ];

    const segments = segmentRoutePoints(records, 25);
    expect(segments).toHaveLength(2);
    expect(segments[0].sessionId).toBe('sess-A');
    expect(segments[0].points.map((p) => p.id)).toEqual(['a1', 'a2']);
    expect(segments[1].sessionId).toBe('sess-B');
    expect(segments[1].points.map((p) => p.id)).toEqual(['b1', 'b2']);
  });

  it('breaks single session into separate segments across significant GPS gaps without interpolating points', () => {
    const records: GpsRecord[] = [
      makeRecord({ id: 'a1', capturedAt: '2026-11-25T08:00:00Z', latitude: 24.7, longitude: 46.6 }),
      makeRecord({ id: 'a2', capturedAt: '2026-11-25T08:10:00Z', latitude: 24.71, longitude: 46.61 }),
      makeRecord({ id: 'b1', capturedAt: '2026-11-25T09:00:00Z', latitude: 24.75, longitude: 46.65 }),
      makeRecord({ id: 'b2', capturedAt: '2026-11-25T09:10:00Z', latitude: 24.76, longitude: 46.66 }),
    ];

    const segments = segmentRoutePoints(records, 25);
    expect(segments).toHaveLength(2);
    expect(segments[0].points.map((p) => p.id)).toEqual(['a1', 'a2']);
    expect(segments[1].points.map((p) => p.id)).toEqual(['b1', 'b2']);
    expect(segments[1].gapBeforeMinutes).toBe(50);
    expect(segments.reduce((sum, s) => sum + s.points.length, 0)).toBe(4);
  });

  it('flags old GPS capture timestamps as stale', () => {
    const now = Date.parse('2026-11-25T10:00:00Z');
    expect(isGpsPointStale('2026-11-25T09:50:00Z', 25, now)).toBe(false);
    expect(isGpsPointStale('2026-11-25T09:10:00Z', 25, now)).toBe(true);
    expect(isGpsPointStale(null, 25, now)).toBe(true);
  });

  it('builds consistent local-day ISO bounds for single-day and multi-day from/to selections', () => {
    const single = buildLocalDateRangeIso('2026-12-01', '2026-12-01');
    expect(single.from).toBe(startOfLocalDayIso('2026-12-01'));
    expect(single.to).toBe(endOfLocalDayIso('2026-12-01'));
    const singleStart = new Date(single.from!);
    const singleEnd = new Date(single.to!);
    // Exact local day span: 23h 59m 59s 999ms = 86,399,999 ms
    expect(singleEnd.getTime() - singleStart.getTime()).toBe(86_399_999);
    expect(singleStart.getHours()).toBe(0);
    expect(singleStart.getMinutes()).toBe(0);
    expect(singleEnd.getHours()).toBe(23);
    expect(singleEnd.getMinutes()).toBe(59);
    expect(singleEnd.getMilliseconds()).toBe(999);

    const multi = buildLocalDateRangeIso('2026-12-01', '2026-12-03');
    const multiStart = new Date(multi.from!);
    const multiEnd = new Date(multi.to!);
    expect(multiEnd.getTime() - multiStart.getTime()).toBe(3 * 86_400_000 - 1);
  });

  it('escapes formula injection in CSV export and includes UTF-8 BOM', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+SUM(A1)')).toBe("'+SUM(A1)");
    const doc = buildCsvDocument(['name', 'note'], [['أحمد', '=1+1']]);
    expect(doc.startsWith('\uFEFF')).toBe(true);
    expect(doc).toContain("'=1+1");
  });
});
