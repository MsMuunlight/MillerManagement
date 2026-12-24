export const contentSecurityPolicy = [
  "default-src 'self'", "img-src 'self' https:", "object-src 'none'",
  "frame-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
  "require-trusted-types-for 'script'", "trusted-types 'none'"
].join('; ');

const fields = new Map([
  ['roster', ['action','id','character','discord','title','additionalTitles']],
  ['projects', ['action','id','title','description','materials','image','memberId','memberIds']],
  ['titles', ['action','title']],
  ['admins', ['action','id']],
  ['access', ['action','id','role','roles']]
]);

// Check JSON structure before passing values to the individual store validators.
export function validChange(page, data) {
  const allowed = fields.get(page);
  if (!allowed || !data || typeof data !== 'object' || Array.isArray(data)
      || !Object.hasOwn(data, 'action')) return false;
  if (page === 'projects' && data.action === 'assign')
    return Object.keys(data).length === 3 && Number.isSafeInteger(data.id) && data.id > 0
      && Number.isSafeInteger(data.memberId) && data.memberId > 0;
  return Object.entries(data).every(([key, value]) => {
    if (!allowed.includes(key)) return false;
    if (key === 'additionalTitles') return Array.isArray(value) && value.every(t => typeof t === 'string');
    if (key === 'memberIds') return !Object.hasOwn(data, 'memberId') && Array.isArray(value)
      && value.every(id => Number.isSafeInteger(id) && id > 0) && new Set(value).size === value.length;
    if (key === 'memberId') return value === null || (Number.isSafeInteger(value) && value > 0);
    if (key === 'roles') return Array.isArray(value) && value.every(role => typeof role === 'string');
    if (key === 'id' && (page === 'projects' || page === 'roster')) return Number.isSafeInteger(value);
    if (typeof value !== 'string') return false;
    // Names are plain text. SQL safety comes from binding values in both stores.
    if ((key === 'character' || key === 'discord') && /[<>]/.test(value)) return false;
    const multiline = key === 'description' || key === 'materials';
    return multiline ? !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) : !/[\x00-\x1f\x7f]/.test(value);
  });
}
