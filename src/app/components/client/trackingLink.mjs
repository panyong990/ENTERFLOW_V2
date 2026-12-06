const placeholderHost = (hostname) => hostname === 'localhost'
  || hostname.endsWith('.localhost')
  || hostname === 'example.com'
  || hostname.endsWith('.example.com')
  || hostname === 'example.net'
  || hostname.endsWith('.example.net')
  || hostname === 'example.org'
  || hostname.endsWith('.example.org')
  || hostname === 'example'
  || hostname.endsWith('.example')
  || hostname.endsWith('.test')
  || hostname.endsWith('.invalid');

const externallyTrackedMethods = new Set(['lalamove', 'ap cargo', 'fast cargo']);

export function usesExternalTracking(method) {
  return typeof method === 'string' && externallyTrackedMethods.has(method.trim().toLowerCase());
}

export function inspectTrackingLink(value) {
  const storedValue = typeof value === 'string' ? value : '';
  const candidate = storedValue.trim();
  if (!candidate) return { storedValue, href: undefined, state: 'missing' };
  if (candidate !== storedValue) return { storedValue, href: undefined, state: 'unsafe' };

  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return { storedValue, href: undefined, state: 'unsafe' };
    }
    if (placeholderHost(url.hostname.toLowerCase())) {
      return { storedValue, href: undefined, state: 'placeholder' };
    }
    return { storedValue, href: url.href, state: 'available' };
  } catch {
    return { storedValue, href: undefined, state: 'unsafe' };
  }
}

export function trackingAvailability(method, value) {
  const applicable = usesExternalTracking(method);
  const link = inspectTrackingLink(value);
  const message = !applicable ? null
    : link.state === 'available' ? 'Tracking link available'
      : link.state === 'missing' ? 'Tracking link not yet available'
        : link.state === 'placeholder' ? 'Tracking link unavailable: stored value is a placeholder'
          : 'Tracking link unavailable: stored value is invalid';
  return { applicable, link, message, showButton: applicable && link.state !== 'missing' };
}

export async function copyTrackingLink(info, clipboard) {
  if (info?.state !== 'available' || typeof clipboard?.writeText !== 'function') return false;
  try {
    await clipboard.writeText(info.storedValue);
    return true;
  } catch {
    return false;
  }
}
