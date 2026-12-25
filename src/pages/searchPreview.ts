// A short matching passage is more useful than an unrelated note summary.
export function searchPreview(query: string, ...fields: string[]) {
  const needle = query.trim().toLowerCase();
  const field = fields.find(value => value.toLowerCase().includes(needle)) || fields.find(Boolean) || '';
  const index = field.toLowerCase().indexOf(needle);
  const start = Math.max(0, index - 24);
  const end = start + Math.max(120, needle.length + 48);
  const excerpt = field.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start ? '…' : ''}${excerpt}${end < field.length ? '…' : ''}`;
}
