/**
 * Shared input sanitization, finite numeric bounds, safe ISO timestamp parsing,
 * strict raster-only data URL validation, spreadsheet-safe CSV escaping, and
 * mobile-safe deferred browser download utilities.
 */

const RASTER_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

const DEFAULT_MAX_IMAGE_DATA_URL_LENGTH = 8 * 1024 * 1024; // 8 MB base64 cap

/**
 * Safely parses any timestamp input into a valid ISO-8601 string.
 * Never throws RangeError on malformed strings or invalid Dates.
 */
export function safeIsoTimestamp(raw: unknown, fallbackMs: number = Date.now()): string {
  const safeFallback = Number.isFinite(fallbackMs) ? fallbackMs : Date.now();
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? raw.toISOString() : new Date(safeFallback).toISOString();
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return new Date(safeFallback).toISOString();
    const dt = new Date(raw);
    return Number.isFinite(dt.getTime()) ? dt.toISOString() : new Date(safeFallback).toISOString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return new Date(safeFallback).toISOString();
    const dt = new Date(trimmed);
    return Number.isFinite(dt.getTime()) ? dt.toISOString() : new Date(safeFallback).toISOString();
  }
  return new Date(safeFallback).toISOString();
}

/**
 * Safely converts an ISO string or Date to epoch milliseconds, returning 0 on invalid inputs.
 * Safe for deterministic Array.prototype.sort comparators.
 */
export function safeTimestampMs(raw: unknown): number {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

/**
 * Coerces an unknown value to a finite number clamped within [min, max].
 * Rejects booleans, empty strings, NaN, and Infinity cleanly with `fallback`.
 */
export function safeFiniteNumber(
  raw: unknown,
  fallback: number,
  min?: number,
  max?: number
): number {
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    num = Number(raw);
  } else {
    num = Number.NaN;
  }
  if (!Number.isFinite(num)) {
    num = fallback;
  }
  if (typeof min === 'number' && num < min) {
    num = min;
  }
  if (typeof max === 'number' && num > max) {
    num = max;
  }
  return num;
}

/**
 * Formats an unknown numeric metric safely using toFixed without ever throwing on null/NaN.
 */
export function safeFixed(raw: unknown, digits: number = 1, fallback: number = 0): string {
  const num = safeFiniteNumber(raw, fallback);
  return num.toFixed(digits);
}

/**
 * Validates that a screenshot data URL uses a strict raster image MIME type
 * (PNG, JPEG, or WEBP) with base64 encoding. Rejects SVG, HTML, and script URLs.
 */
export function isSafeRasterImageDataUrl(
  raw: unknown,
  maxLength: number = DEFAULT_MAX_IMAGE_DATA_URL_LENGTH
): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return false;
  return RASTER_IMAGE_DATA_URL_REGEX.test(trimmed);
}

/**
 * Trims, strips ASCII control characters, and bounds profile or telemetry text inputs.
 */
export function sanitizeProfileText(raw: unknown, maxLength: number = 120): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * RFC-4180 CSV cell escaping with spreadsheet formula neutralization.
 * Preserves finite positive/negative numeric values (such as negative device pitch/roll)
 * while prefixing formula-triggering strings (=, +, -, @, tab, CR) with an apostrophe.
 */
export function escapeSafeCsvCell(value: unknown, alwaysQuote: boolean = false): string {
  if (value === null || value === undefined) {
    return alwaysQuote ? '""' : '';
  }
  if (typeof value === 'number') {
    const str = Number.isFinite(value) ? String(value) : '0';
    return alwaysQuote ? `"${str}"` : str;
  }
  const raw = String(value).replace(/\r?\n/g, ' ');
  const isNumericString = /^-?\d+(\.\d+)?$/.test(raw.trim());
  const safe = !isNumericString && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (alwaysQuote || /[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Triggers a browser download cleanly with deferred object URL revocation (1000 ms)
 * so mobile Safari and Chrome never cancel downloads mid-stream.
 */
export function triggerSafeBrowserDownload(source: Blob | string, filename: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  let href: string;
  let shouldRevoke = false;
  if (typeof source === 'string') {
    if (!isSafeRasterImageDataUrl(source)) {
      return;
    }
    href = source;
  } else {
    href = URL.createObjectURL(source);
    shouldRevoke = true;
  }

  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (shouldRevoke) {
    const objectUrl = href;
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }, 1000);
  }
}
