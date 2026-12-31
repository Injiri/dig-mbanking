export function normalizePhoneNumber(phoneNumber: string): string {
  const compact = phoneNumber.trim().replace(/[\s()-]/g, '');
  const normalized = compact.startsWith('+')
    ? compact.slice(1)
    : compact.startsWith('0')
      ? `254${compact.slice(1)}`
      : compact;

  if (!/^2547\d{8}$/.test(normalized)) {
    throw new Error('Phone number must be a valid Kenyan mobile number.');
  }

  return normalized;
}
