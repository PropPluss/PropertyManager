const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && value.length === 36 && UUID_PATTERN.test(value);
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readTimestampVersion(header) {
  const match = /^"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?)"$/.exec(header || '');
  return match && Number.isFinite(Date.parse(match[1])) ? match[1] : null;
}

function nextTimestamp(version) {
  const utcVersion = /(?:Z|[+-]\d{2}:\d{2})$/.test(version) ? version : `${version}Z`;
  return new Date(Math.max(Date.now(), version ? Date.parse(utcVersion) + 1 : 0)).toISOString();
}

function normalizeAmount(value) {
  if (typeof value !== 'string' || value.length > 64 || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  return integer.length <= 30 ? `${integer}.${fraction.padEnd(2, '0')}` : null;
}

module.exports = { isUuid, isCalendarDate, readTimestampVersion, nextTimestamp, normalizeAmount };
