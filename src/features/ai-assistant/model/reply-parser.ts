import { ACTIONS, AssistantError, type AssistantReply } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validName = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 200;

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
  return value as unknown as AssistantReply;
}
