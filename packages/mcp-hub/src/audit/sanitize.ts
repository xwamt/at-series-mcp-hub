import { createHash } from 'node:crypto';
import { DEFAULT_AUDIT_MAX_FIELD_BYTES } from '../protocol/index';

const REDACTED = '[REDACTED]';
const TRUNCATE_PREFIX_BYTES = 1024;
const MAX_SANITIZE_DEPTH = 16;

const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'secret',
  'token',
  'credential',
  'privatekey',
  'private_key',
  'api_key',
  'apikey',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'passphrase',
  'authorization',
  'cookie'
]);

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

function isSchemeStartChar(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return (
    isSchemeStartChar(code) ||
    (code >= 48 && code <= 57) ||
    code === 43 || // '+'
    code === 45 || // '-'
    code === 46 // '.'
  );
}

function hasValidSchemeBefore(raw: string, schemeSepIdx: number): boolean {
  if (schemeSepIdx <= 0) {
    return false;
  }
  let start = schemeSepIdx - 1;
  while (start >= 0 && isSchemeChar(raw.charCodeAt(start))) {
    start -= 1;
  }
  const firstIdx = start + 1;
  if (firstIdx >= schemeSepIdx) {
    return false;
  }
  return isSchemeStartChar(raw.charCodeAt(firstIdx));
}

function isAuthorityBoundary(ch: string): boolean {
  return (
    ch === '/' ||
    ch === '?' ||
    ch === '#' ||
    ch === '"' ||
    ch === "'" ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\r' ||
    ch === '\n'
  );
}

/**
 * Redact passwords in URL userinfo (`scheme://user:pass@host`) in O(N) time
 * without regex backtracking on arbitrary large strings.
 */
function redactUrlUserinfoPasswords(raw: string): string {
  if (!raw.includes('://') || !raw.includes('@')) {
    return raw;
  }

  let out = '';
  let cursor = 0;

  while (cursor < raw.length) {
    const sepIdx = raw.indexOf('://', cursor);
    if (sepIdx === -1) {
      break;
    }
    const authorityStart = sepIdx + 3;
    if (!hasValidSchemeBefore(raw, sepIdx)) {
      out += raw.slice(cursor, authorityStart);
      cursor = authorityStart;
      continue;
    }

    let authorityEnd = authorityStart;
    while (authorityEnd < raw.length && !isAuthorityBoundary(raw[authorityEnd])) {
      authorityEnd += 1;
    }

    const authority = raw.slice(authorityStart, authorityEnd);
    const atIdx = authority.lastIndexOf('@');
    if (atIdx > 0) {
      const colonIdx = authority.indexOf(':');
      if (colonIdx > 0 && atIdx > colonIdx + 1) {
        out += raw.slice(cursor, authorityStart + colonIdx + 1);
        out += REDACTED;
        out += raw.slice(authorityStart + atIdx, authorityEnd);
        cursor = authorityEnd;
        continue;
      }
    }

    out += raw.slice(cursor, authorityEnd);
    cursor = authorityEnd;
  }

  if (cursor === 0) {
    return raw;
  }
  return out + raw.slice(cursor);
}

/** Redact token-like substrings and URL credentials in diagnostic or audit text. */
export function redactSecretsInText(raw: string): string {
  return redactUrlUserinfoPasswords(raw)
    .replace(
      /([?&](?:token|password|passwd|api_key|apikey|secret|access_token)=)[^&"\s]+/gi,
      `$1${REDACTED}`
    )
    .replace(/("token"\s*:\s*")[^"]+/gi, `$1${REDACTED}`)
    .replace(/\bBearer\s+\S+/gi, `Bearer ${REDACTED}`)
    .replace(/(Authorization:\s*)\S+/gi, `$1${REDACTED}`);
}

function utf8Prefix(value: string, maxBytes: number): string {
  const buf = Buffer.from(value, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return value;
  }
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

function limitString(value: string, maxFieldBytes: number): string {
  if (value === REDACTED) {
    return value;
  }
  const buf = Buffer.from(value, 'utf8');
  if (buf.byteLength <= maxFieldBytes) {
    return value;
  }
  const hash = createHash('sha256').update(buf).digest('hex');
  const prefix = utf8Prefix(value, TRUNCATE_PREFIX_BYTES);
  return `${prefix}[TRUNCATED: total ${buf.byteLength} bytes, sha256=${hash}]`;
}

function sanitizeNode(
  value: unknown,
  maxFieldBytes: number,
  seen: WeakSet<object>,
  depth: number
): unknown {
  if (value === null) {
    return null;
  }
  switch (typeof value) {
    case 'string':
      return limitString(redactSecretsInText(value), maxFieldBytes);
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'bigint':
    case 'undefined':
    case 'function':
    case 'symbol':
      return null;
    case 'object':
      break;
    default:
      return null;
  }

  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return '[MAX_DEPTH]';
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) =>
        sanitizeNode(item, maxFieldBytes, seen, depth + 1)
      );
    }

    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key)
        ? REDACTED
        : sanitizeNode(child, maxFieldBytes, seen, depth + 1);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeForAudit(
  value: unknown,
  maxFieldBytes = DEFAULT_AUDIT_MAX_FIELD_BYTES
): unknown {
  return sanitizeNode(value, maxFieldBytes, new WeakSet(), 0);
}

export function sanitizePreview(
  text: string,
  maxFieldBytes = DEFAULT_AUDIT_MAX_FIELD_BYTES
): string {
  return limitString(redactSecretsInText(text), maxFieldBytes);
}
