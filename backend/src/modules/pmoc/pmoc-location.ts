const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

export function pmocLocationLabel(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value) || undefined;
  const row = record(value);
  const description = text(row.address) || text(row.formattedAddress);
  if (description) return description;
  const address = { ...row, ...record(row.address) };
  const lines = [
    text(address.label),
    [text(address.street), text(address.number)].filter(Boolean).join(', '),
    text(address.complement),
    text(address.district),
    [text(address.city), text(address.stateCode) || text(address.state)]
      .filter(Boolean)
      .join(' / '),
    text(address.postalCode),
  ].filter(Boolean);
  if (lines.length) return lines.join(' · ');
  return undefined;
}
