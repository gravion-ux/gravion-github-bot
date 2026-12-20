'use strict';
function validateFindingsResponse(data) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, errors: ['response is not an object'] };
  if (data.findings != null && !Array.isArray(data.findings)) errors.push('findings is not an array');
  for (const [i, f] of (Array.isArray(data.findings) ? data.findings : []).entries()) {
    if (!f || typeof f !== 'object') { errors.push(`findings[${i}] is not an object`); continue; }
    if (typeof f.path !== 'string' || !f.path) errors.push(`findings[${i}].path missing`);
    if (!Number.isInteger(f.line) || f.line < 1) errors.push(`findings[${i}].line invalid`);
    if (typeof f.title !== 'string' || !f.title.trim()) errors.push(`findings[${i}].title missing`);
    if (f.confidence != null && (typeof f.confidence !== 'number' || f.confidence < 0 || f.confidence > 1)) errors.push(`findings[${i}].confidence out of range`);
    if (f.severity != null && !['critical','high','medium','low'].includes(String(f.severity).toLowerCase())) errors.push(`findings[${i}].severity invalid`);
    for (const field of ['body','evidence','impact','recommendation','category']) {
      if (f[field] != null && typeof f[field] !== 'string') errors.push(`findings[${i}].${field} must be a string`);
    }
    if (typeof f.path === 'string' && (f.path.startsWith('/') || f.path.split('/').includes('..'))) errors.push(`findings[${i}].path unsafe`);
  }
  return { ok: errors.length === 0, errors };
}
module.exports = { validateFindingsResponse };
