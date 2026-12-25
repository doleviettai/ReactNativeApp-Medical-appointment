/**
 * Branch catalog, coordinate management, routing provider adapter, and travel reminders (R5: pure TS).
 */
import { env } from '../config/env';
import {
  buildTravelReminderPlan,
  estimateTravelFallback,
  haversineDistanceKm,
  isValidCoordinates,
  type Coordinates,
  type RouteEstimate,
} from '../domain/geo-rules';
import {
  DEFAULT_OSRM_BASE_URL,
  parseOsrmRoute,
  type NavigationRoute,
  type OsrmResponseRaw,
} from '../domain/navigation-rules';
import type { AppNotification, Branch } from '../domain/types';
import { AppError } from '../errors';
import { db, delay, emitChange, enqueueNotification, nowIso, requireAdmin, uid, writeAuditLog } from './store';

export interface BranchFilter {
  specialtyId?: string;
  doctorId?: string;
  includeInactive?: boolean;
}

export async function listBranches(filter: BranchFilter = {}): Promise<Branch[]> {
  await delay(100);
  let allowedBranchIds: Set<string> | null = null;

  if (filter.doctorId) {
    const doc = db.doctors.find((d) => d.id === filter.doctorId);
    allowedBranchIds = new Set(doc?.branch_id ? [doc.branch_id] : []);
  } else if (filter.specialtyId) {
    allowedBranchIds = new Set(
      db.doctors
        .filter((d) => d.is_active && d.specialty_id === filter.specialtyId && d.branch_id)
        .map((d) => d.branch_id!),
    );
  }

  return db.branches
    .filter((b) => (filter.includeInactive ? true : b.is_active))
    .filter((b) => (allowedBranchIds ? allowedBranchIds.has(b.id) : true))
    .map((b) => ({ ...b }));
}

export async function adminSaveBranch(
  adminId: string,
  input: Omit<Branch, 'id' | 'created_at' | 'updated_at'> & { id?: string },
): Promise<Branch> {
  await delay(200);
  requireAdmin(adminId);
  if (!input.name.trim() || !input.address.trim()) throw new AppError('VALIDATION');
  if (input.latitude !== null || input.longitude !== null) {
    if (!isValidCoordinates(input.latitude, input.longitude)) {
      throw new AppError('INVALID_COORDINATES');
    }
  }

  const ts = nowIso();
  if (input.id) {
    const existing = db.branches.find((b) => b.id === input.id);
    if (!existing) throw new AppError('NOT_FOUND');
    const before = { ...existing };
    Object.assign(existing, {
      name: input.name.trim(),
      address: input.address.trim(),
      latitude: input.latitude,
      longitude: input.longitude,
      phone: input.phone.trim(),
      emergency_phone: input.emergency_phone.trim(),
      operating_hours: input.operating_hours.trim(),
      contact_email: input.contact_email.trim(),
      is_active: input.is_active,
      updated_at: ts,
    });
    writeAuditLog({
      actorId: adminId,
      actorRole: 'admin',
      action: 'update_branch',
      entityType: 'branch',
      entityId: existing.id,
      beforeData: before as unknown as Record<string, unknown>,
      afterData: { ...existing } as unknown as Record<string, unknown>,
    });
    emitChange();
    return { ...existing };
  }

  const created: Branch = {
    id: 'b-' + uid(),
    name: input.name.trim(),
    address: input.address.trim(),
    latitude: input.latitude,
    longitude: input.longitude,
    phone: input.phone.trim(),
    emergency_phone: input.emergency_phone.trim(),
    operating_hours: input.operating_hours.trim(),
    contact_email: input.contact_email.trim(),
    is_active: input.is_active,
    created_at: ts,
    updated_at: ts,
  };
  db.branches.push(created);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_branch',
    entityType: 'branch',
    entityId: created.id,
    beforeData: null,
    afterData: { ...created } as unknown as Record<string, unknown>,
  });
  emitChange();
  return { ...created };
}

/**
 * Fetches route distance & ETA from an external routing provider when `EXPO_PUBLIC_ROUTING_API_URL`
 * is configured. Otherwise (or on provider/quota failure), cleanly falls back to Haversine estimate
 * and marks `isLiveTraffic: false` — never pretends to have live traffic data.
 */
export async function fetchRouteEstimate(
  origin: Coordinates,
  destination: Coordinates,
  options: { fetchImpl?: typeof fetch; providerUrl?: string } = {},
): Promise<RouteEstimate> {
  if (!isValidCoordinates(origin.latitude, origin.longitude) || !isValidCoordinates(destination.latitude, destination.longitude)) {
    throw new AppError('INVALID_COORDINATES');
  }
  const straightKm = haversineDistanceKm(origin, destination);
  const baseUrl = (options.providerUrl ?? env.routingApiUrl).trim();
  if (!baseUrl) {
    return estimateTravelFallback(straightKm, null);
  }

  try {
    const fetcher = options.fetchImpl ?? fetch;
    const url = `${baseUrl.replace(/\/$/, '')}/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=false`;
    const res = await fetcher(url);
    if (!res.ok) {
      return estimateTravelFallback(straightKm, `HTTP_${res.status}`);
    }
    const json = (await res.json()) as { routes?: { distance?: number; duration?: number }[] };
    const route = json.routes?.[0];
    if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
      return estimateTravelFallback(straightKm, 'INVALID_PROVIDER_RESPONSE');
    }
    return {
      distanceKm: Math.round((route.distance / 1000) * 100) / 100,
      etaMinutes: Math.max(1, Math.round(route.duration / 60)),
      source: 'provider',
      isLiveTraffic: false,
      providerError: null,
    };
  } catch {
    return estimateTravelFallback(straightKm, 'PROVIDER_UNAVAILABLE');
  }
}

export type NavigationRouteResult =
  | { ok: true; route: NavigationRoute }
  | {
      ok: false;
      errorCode: 'OFFLINE' | 'INVALID_COORDINATES' | 'QUOTA_EXCEEDED' | 'PROVIDER_UNAVAILABLE' | 'NO_ROUTE';
      httpStatus?: number;
    };

/**
 * Fetches a full turn-by-turn driving route (GeoJSON polyline + real maneuver steps)
 * from an OSRM-compatible routing engine (`EXPO_PUBLIC_ROUTING_API_URL` or public OSRM).
 * Never fabricates fake turn-by-turn steps on network/provider/quota failure.
 */
export async function fetchNavigationRoute(
  origin: Coordinates,
  destination: Coordinates,
  options: { fetchImpl?: typeof fetch; providerUrl?: string; isOnline?: boolean; timeoutMs?: number } = {},
): Promise<NavigationRouteResult> {
  if (
    !isValidCoordinates(origin.latitude, origin.longitude) ||
    !isValidCoordinates(destination.latitude, destination.longitude)
  ) {
    return { ok: false, errorCode: 'INVALID_COORDINATES' };
  }
  if (options.isOnline === false) {
    return { ok: false, errorCode: 'OFFLINE' };
  }

  const baseUrl = ((options.providerUrl ?? env.routingApiUrl) || DEFAULT_OSRM_BASE_URL).trim().replace(/\/$/, '');
  const apiKey = env.routingApiKey.trim();
  const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : '';
  const url =
    `${baseUrl}/route/v1/driving/` +
    `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
    `?overview=full&geometries=geojson&steps=true&alternatives=false${keyParam}`;

  const fetcher = options.fetchImpl ?? fetch;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && (options.timeoutMs ?? 12_000) > 0
      ? setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000)
      : null;

  try {
    const res = await fetcher(url, controller ? { signal: controller.signal } : undefined);
    if (res.status === 429) {
      return { ok: false, errorCode: 'QUOTA_EXCEEDED', httpStatus: 429 };
    }
    if (!res.ok) {
      return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE', httpStatus: res.status };
    }
    const raw = (await res.json()) as OsrmResponseRaw;
    if (raw.code && raw.code !== 'Ok') {
      return { ok: false, errorCode: 'NO_ROUTE' };
    }
    const route = parseOsrmRoute(raw, origin, destination);
    if (!route) {
      return { ok: false, errorCode: 'NO_ROUTE' };
    }
    return { ok: true, route };
  } catch {
    return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/** Creates a deduplicated travel reminder notification for a patient's upcoming appointment. */
export async function scheduleTravelReminder(
  userId: string,
  appointmentId: string,
  etaMinutes: number,
  now: Date = new Date(),
): Promise<AppNotification | null> {
  const appt = db.appointments.find((a) => a.id === appointmentId && a.patient_id === userId);
  if (!appt) throw new AppError('NOT_FOUND');
  const slot = db.slots.find((s) => s.id === appt.slot_id);
  if (!slot) throw new AppError('NOT_FOUND');

  const plan = buildTravelReminderPlan(appt, slot, etaMinutes, now);
  if (!plan) return null;

  const notification = enqueueNotification({
    userId,
    channel: 'local',
    category: 'travel_reminder',
    title: plan.title,
    body: plan.body,
    deepLink: '/client/appointments',
    dedupeKey: plan.dedupeKey,
  });
  if (notification) emitChange();
  return notification;
}
