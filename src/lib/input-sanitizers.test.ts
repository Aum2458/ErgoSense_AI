import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  escapeSafeCsvCell,
  isSafeRasterImageDataUrl,
  safeFiniteNumber,
  safeFixed,
  safeIsoTimestamp,
  safeTimestampMs,
  sanitizeProfileText,
} from './input-sanitizers.ts';
import {
  clearAdminSessionToken,
  fetchTelemetryHistory,
  loadAdminSessionToken,
  saveAdminSessionToken,
} from '../services/telemetryClient.ts';

describe('input-sanitizers — timestamp, numeric bounds, raster URL, CSV, and profile text safety', () => {
  it('parses valid timestamps and falls back safely on malformed strings or NaN without throwing', () => {
    const fallbackMs = Date.parse('2026-11-20T12:00:00.000Z');
    expect(safeIsoTimestamp('2026-11-20T09:15:00.000Z', fallbackMs)).toBe(
      '2026-11-20T09:15:00.000Z'
    );
    expect(safeIsoTimestamp('not-a-real-date', fallbackMs)).toBe(
      '2026-11-20T12:00:00.000Z'
    );
    expect(safeIsoTimestamp('', fallbackMs)).toBe('2026-11-20T12:00:00.000Z');
    expect(safeIsoTimestamp(Number.NaN, fallbackMs)).toBe('2026-11-20T12:00:00.000Z');
    expect(safeIsoTimestamp(new Date('invalid'), fallbackMs)).toBe(
      '2026-11-20T12:00:00.000Z'
    );
    expect(safeIsoTimestamp(null, fallbackMs)).toBe('2026-11-20T12:00:00.000Z');

    expect(safeTimestampMs('2026-11-20T09:15:00.000Z')).toBe(
      Date.parse('2026-11-20T09:15:00.000Z')
    );
    expect(safeTimestampMs('bad-timestamp')).toBe(0);
    expect(safeTimestampMs(undefined)).toBe(0);
    expect(safeTimestampMs(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('coerces finite numbers with clamping and rejects NaN, Infinity, booleans, and empty strings', () => {
    expect(safeFiniteNumber(18.5, 0, 0, 90)).toBe(18.5);
    expect(safeFiniteNumber('42.25', 0, 0, 100)).toBe(42.25);
    expect(safeFiniteNumber(-20, 0, 0, 100)).toBe(0);
    expect(safeFiniteNumber(250, 0, 0, 100)).toBe(100);
    expect(safeFiniteNumber('abc', 12, 0, 90)).toBe(12);
    expect(safeFiniteNumber('', 15, 0, 90)).toBe(15);
    expect(safeFiniteNumber(true, 10, 0, 90)).toBe(10);
    expect(safeFiniteNumber(Number.NaN, 7, 0, 90)).toBe(7);
    expect(safeFiniteNumber(Number.POSITIVE_INFINITY, 9, 0, 90)).toBe(9);

    expect(safeFixed(12.345, 1, 0)).toBe('12.3');
    expect(safeFixed(null, 1, 5)).toBe('5.0');
    expect(safeFixed('bad', 2, 0)).toBe('0.00');
  });

  it('allows only PNG, JPEG, and WEBP base64 data URLs and blocks SVG, script, or external URLs', () => {
    expect(isSafeRasterImageDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeRasterImageDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
    expect(isSafeRasterImageDataUrl('data:image/webp;base64,UklGRh4AAABXRUJQ')).toBe(true);

    expect(
      isSafeRasterImageDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+')
    ).toBe(false);
    expect(isSafeRasterImageDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isSafeRasterImageDataUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeRasterImageDataUrl('https://example.com/image.png')).toBe(false);
    expect(isSafeRasterImageDataUrl('')).toBe(false);
    expect(isSafeRasterImageDataUrl('data:image/png;base64,AAAA', 10)).toBe(false);
  });

  it('neutralizes spreadsheet formula prefixes in CSV cells while preserving negative numeric values', () => {
    expect(escapeSafeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeSafeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeSafeCsvCell('-@SUM(A1:A5)')).toBe("'-@SUM(A1:A5)");
    expect(escapeSafeCsvCell('@HYPERLINK("x")')).toBe('"\'@HYPERLINK(""x"")"');
    expect(escapeSafeCsvCell('\t=2+2')).toBe("'\t=2+2");

    // Numeric readings (including negative device pitch/roll) remain clean numbers
    expect(escapeSafeCsvCell(-14.5)).toBe('-14.5');
    expect(escapeSafeCsvCell(-14.5, true)).toBe('"-14.5"');
    expect(escapeSafeCsvCell('-3.8')).toBe('-3.8');
    expect(escapeSafeCsvCell('-3.8', true)).toBe('"-3.8"');
    expect(escapeSafeCsvCell('Patel, "Aum"')).toBe('"Patel, ""Aum"""');
  });

  it('sanitizes profile text by stripping control characters and bounding length', () => {
    expect(sanitizeProfileText('  Aum\u0000\u0007Patel\n ', 20)).toBe('Aum  Patel');
    expect(sanitizeProfileText('A'.repeat(200), 32)).toHaveLength(32);
    expect(sanitizeProfileText(12345)).toBe('');
  });
});

describe('telemetryClient — in-memory admin session token storage', () => {
  afterEach(() => {
    clearAdminSessionToken();
  });

  it('stores, reads, and clears the admin session token strictly in memory', () => {
    expect(loadAdminSessionToken()).toBeNull();
    saveAdminSessionToken('  adm_test_token_123  ');
    expect(loadAdminSessionToken()).toBe('adm_test_token_123');

    saveAdminSessionToken('   ');
    expect(loadAdminSessionToken()).toBeNull();

    saveAdminSessionToken('adm_second_token');
    clearAdminSessionToken();
    expect(loadAdminSessionToken()).toBeNull();
  });

  it('falls back cleanly to local-cache telemetry history when fetch fails with a network error', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    try {
      const history = await fetchTelemetryHistory(7, 'usr_offline_test');
      expect(history.source).toBe('local-cache');
      expect(history.latest.userId).toBe('usr_offline_test');
      expect(history.records.length).toBeGreaterThanOrEqual(1);
      expect(history.trend.length).toBeGreaterThanOrEqual(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
