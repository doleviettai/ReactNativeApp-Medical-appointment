import { ACTIONS, AssistantError, type AssistantReply } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validName = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 200;
const validDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));

function medicineSource(value: string) {
  const url = new URL(value);
  return url.origin === 'https://www.nhs.uk' && !url.username && !url.password && url.pathname.startsWith('/medicines/');
}

function validateCatalog(value: unknown) {
  if (!isRecord(value) || !validDate(value.retrieved_at) || typeof value.partial !== 'boolean' || !Array.isArray(value.items) || value.items.length > 12) {
    throw new AssistantError('INVALID_RESPONSE');
  }
  for (const item of value.items) {
    if (!isRecord(item) || !validId(item.id) || !validName(item.name) || !['specialty', 'doctor', 'medicine_demo', 'branch', 'service'].includes(String(item.category)) ||
        item.currency !== 'VND' || item.stock !== null || !['supabase', 'demo'].includes(String(item.source)) || !['listed', 'illustrative', 'unknown'].includes(String(item.price_type)) ||
        (item.price !== null && (!Number.isSafeInteger(item.price) || Number(item.price) < 0)) ||
        (item.unit !== null && !validName(item.unit)) || (item.updated_at !== null && !validDate(item.updated_at)) ||
        !isRecord(item.attributes) || Object.keys(item.attributes).length > 8 || !Object.values(item.attributes).every((v) => typeof v === 'string' && v.length <= 600) || typeof item.url !== 'string') {
      throw new AssistantError('INVALID_RESPONSE');
    }
    const expected = item.category === 'specialty' ? '/client/doctors?specialty=' + encodeURIComponent(String(item.id))
      : item.category === 'doctor' ? '/client/doctor/' + encodeURIComponent(String(item.id))
        : item.category === 'branch' ? '/client/branches' : '/client/services';
    try {
      if (item.category === 'medicine_demo') {
        if (!medicineSource(item.url) || item.source !== 'demo' || item.price_type !== 'illustrative') throw new Error('INVALID_SOURCE');
      } else if (item.url !== expected || item.source !== 'supabase') throw new Error('INVALID_SOURCE');
      if ((item.price === null) !== (item.price_type === 'unknown')) throw new Error('INVALID_PRICE');
    } catch { throw new AssistantError('INVALID_RESPONSE'); }
  }
  if (new Set(value.items.map((item) => item.category + ':' + item.id)).size !== value.items.length) throw new AssistantError('INVALID_RESPONSE');
}

/** Validate every field before exposing provider/backend data to the UI (R5). */
export function parseReply(value: unknown): AssistantReply {
  if (!isRecord(value) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 12000 ||
      !['answer', 'refusal', 'medical_boundary'].includes(String(value.kind)) || !['gemini', 'rules'].includes(String(value.engine)) ||
      !Array.isArray(value.actions) || value.actions.length > 8 || new Set(value.actions).size !== value.actions.length ||
      !value.actions.every((a) => ACTIONS.includes(a as typeof ACTIONS[number])) ||
      !Array.isArray(value.medicines) || value.medicines.length > 4 ||
      !Array.isArray(value.specialties) || value.specialties.length > 4 ||
      !Array.isArray(value.doctors) || value.doctors.length > 4) {
    throw new AssistantError('INVALID_RESPONSE');
  }
  for (const specialty of value.specialties) {
    if (!isRecord(specialty) || !validId(specialty.id) || !validName(specialty.name)) throw new AssistantError('INVALID_RESPONSE');
  }
  for (const doctor of value.doctors) {
    if (!isRecord(doctor) || !validId(doctor.id) || !validId(doctor.specialtyId) || !validName(doctor.name) || !validName(doctor.specialtyName) ||
        (doctor.consultationFeeVnd !== null && (!Number.isSafeInteger(doctor.consultationFeeVnd) || Number(doctor.consultationFeeVnd) < 0))) {
      throw new AssistantError('INVALID_RESPONSE');
    }
  }
  if (new Set(value.specialties.map((s) => s.id)).size !== value.specialties.length ||
      new Set(value.doctors.map((d) => d.id)).size !== value.doctors.length) throw new AssistantError('INVALID_RESPONSE');
  for (const medicine of value.medicines) {
    if (!isRecord(medicine) || medicine.demo !== true || !validId(medicine.id) ||
        !['name', 'ingredient', 'strength', 'unit', 'sourceLabel'].every((key) => validName(medicine[key])) ||
        typeof medicine.summary !== 'string' || !medicine.summary.trim() || medicine.summary.length > 2000 ||
        !Number.isSafeInteger(medicine.priceVnd) || Number(medicine.priceVnd) < 0 || typeof medicine.sourceUrl !== 'string') {
      throw new AssistantError('INVALID_RESPONSE');
    }
    try {
      const url = new URL(medicine.sourceUrl);
      if (url.origin !== 'https://www.nhs.uk' || url.username || url.password || !url.pathname.startsWith('/medicines/')) throw new Error('INVALID_SOURCE');
    } catch { throw new AssistantError('INVALID_RESPONSE'); }
  }
  if (new Set(value.medicines.map((m) => m.id)).size !== value.medicines.length) throw new AssistantError('INVALID_RESPONSE');
  if (value.catalog !== undefined) validateCatalog(value.catalog);
  return value as unknown as AssistantReply;
}
