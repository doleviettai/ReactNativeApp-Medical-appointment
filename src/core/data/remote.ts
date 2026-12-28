/**
 * Supabase backend (R5: pure TS; the client is created in `@/shared/platform/supabase` and injected).
 *
 * `db` (store.ts) works as an in-memory read cache: `sync([...])` refills the tables a query needs with
 * the rows RLS lets this account see, then the repositories join/filter them as before. Writes never
 * touch `db`: they call the server (`rpc` / table update) and then `refreshRemote()`.
 * Without Supabase settings the app stays on the in-memory demo data, and `sync` is just a delay.
 */
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { DEFAULT_GPS_SETTINGS } from '../domain/geo-rules';
import type { Appointment, AppointmentEvent, EventAction, Prescription, PrescriptionItem, RescheduleBatch, RescheduleBatchItem, Role, TimeSlot } from '../domain/types';
import { AppError, type AppErrorCode } from '../errors';
import { addDays, clinicDate } from '../utils/format';
import { createEmptyIndoorDb, type IndoorDbSlice } from './indoor-seed';
import type { MockDb } from './mock-db';
import { releaseExpiredHolds } from './payment-store';
import { db, delay, emitChange } from './store';

let client: SupabaseClient | null = null;
/** Separate sign-in used only while a forgotten password is being replaced, so the app stays locked until then. */
let recovery: SupabaseClient['auth'] | null = null;
let account: { id: string; role: Role } | null = null;

export const isRemote = () => client !== null;

export function remoteClient(): SupabaseClient {
  if (!client) throw new AppError('UNKNOWN');
  return client;
}

export function recoveryAuth(): SupabaseClient['auth'] {
  if (!recovery) throw new AppError('UNKNOWN');
  return recovery;
}

function clearDb() {
  for (const key of Object.keys(db) as (keyof MockDb)[]) {
    if (Array.isArray(db[key])) Object.assign(db, { [key]: [] });
  }
  db.indoor = createEmptyIndoorDb();
  db.gpsSettings = { ...DEFAULT_GPS_SETTINGS };
  db.locationQrCodes = [];
  db.locationQrHistory = [];
  db.passwords = {};
  db.idempotencyKeys = {};
  db.noShowPolicy = { ...db.noShowPolicy, enabled: false };
  db.paymentSettings = { bank_bin: '', bank_name: '', account_number: '', account_name: '', auto_confirm: false, gateway_last_at: null, gateway_test: false };
}

/** Switches every repository from demo data to Supabase. Call once, before the first query. */
export function configureRemote(next: SupabaseClient, nextRecovery: SupabaseClient['auth'] = next.auth) {
  client = next;
  recovery = nextRecovery;
  clearDb();
}

// ---------- errors ----------

/** Texts raised by the original schema's guards → app codes (the app_* functions raise the code itself). */
const MESSAGE_CODES: [RegExp, AppErrorCode][] = [
  [/lịch khác trong khoảng giờ/i, 'SELF_OVERLAP'],
  [/đã qua|quá giờ|in the past/i, 'SLOT_PAST'],
  [/already booked|đã được đặt|đã có người/i, 'SLOT_TAKEN'],
  [/ca đang khám/i, 'ANOTHER_ONGOING'],
  [/kết luận hoặc ghi chú/i, 'NOTE_REQUIRED'],
  [/nhập lý do/i, 'REASON_REQUIRED'],
  [/đã thay đổi/i, 'CONFLICT'],
  [/name is already used/i, 'NAME_TAKEN'],
  [/email is already used/i, 'EMAIL_TAKEN'],
  [/profile already exists/i, 'ALREADY_DOCTOR'],
  [/must exist in supabase auth|authenticated account is required/i, 'NO_ACCOUNT'],
  [/your own role/i, 'SELF_ROLE'],
  [/has appointments/i, 'ROLE_BLOCKED'],
  [/invalid .*data|không hợp lệ/i, 'VALIDATION'],
  [/not found|không tìm thấy/i, 'NOT_FOUND'],
];

const SQLSTATE_CODES: Record<string, AppErrorCode> = {
  '23505': 'SLOT_TAKEN',
  '23001': 'IN_USE',
  '23503': 'IN_USE',
  '23514': 'VALIDATION',
  '42501': 'FORBIDDEN',
  '40001': 'CONFLICT',
  P0002: 'NOT_FOUND',
  '22023': 'ACTION_NOT_ALLOWED',
  PGRST202: 'SCHEMA_OUTDATED',
  PGRST205: 'SCHEMA_OUTDATED',
  '42P01': 'SCHEMA_OUTDATED',
  '42883': 'SCHEMA_OUTDATED',
  '42703': 'SCHEMA_OUTDATED',
};

export function toAppError(error: Pick<PostgrestError, 'message' | 'code'>, status?: number): AppError {
  if (/^[A-Z][A-Z_]+$/.test(error.message)) return new AppError(error.message as AppErrorCode);
  if (status === 0 || (!error.code && /fetch|network|timeout|abort/i.test(error.message))) return new AppError('NETWORK_ERROR');
  const byText = MESSAGE_CODES.find(([pattern]) => pattern.test(error.message));
  return new AppError(byText?.[1] ?? SQLSTATE_CODES[error.code] ?? 'UNKNOWN');
}

// ---------- reading ----------

type Row = Record<string, unknown>;

/** bigint ids → strings, SQL nulls → '' for the listed text columns. */
function normalize<T>(row: Row, text: readonly string[]): T {
  const out: Row = { ...row };
  for (const key of Object.keys(out)) {
    if ((key === 'id' || key.endsWith('_id')) && typeof out[key] === 'number') out[key] = String(out[key]);
  }
  for (const key of text) out[key] = out[key] ?? '';
  return out as T;
}

interface Query {
  /** Unique column that makes paging stable. */
  order?: string;
  descending?: boolean;
  /** Stop after this many rows (default: read every page). */
  max?: number;
  eq?: Record<string, string>;
  gte?: Record<string, string>;
  in?: { column: string; values: readonly string[] };
  /** Table of a newer setup file: a database that does not have it yet gives an empty list. */
  optional?: boolean;
}

/**
 * The last read got no answer. supabase-js repeats a failed read for about 7 seconds, which hides a short interruption;
 * once the server is known to be out of reach that wait would only delay the copies kept on the device.
 */
let unreachable = false;

/** Error of a failed read; also remembers whether the server could be reached. */
export function readError(error: Pick<PostgrestError, 'message' | 'code'>, status?: number): AppError {
  const failure = toAppError(error, status);
  unreachable = failure.code === 'NETWORK_ERROR';
  return failure;
}

const PAGE = 1000; // PostgREST returns at most 1000 rows per request by default.

async function fetchRows<T>(table: string, text: readonly string[], q: Query = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const size = Math.min(PAGE, (q.max ?? Infinity) - from);
    let request = remoteClient().from(table).select('*');
    for (const [column, value] of Object.entries(q.eq ?? {})) request = request.eq(column, value);
    for (const [column, value] of Object.entries(q.gte ?? {})) request = request.gte(column, value);
    if (q.in) request = request.in(q.in.column, [...q.in.values]);
    const { data, error, status } = await request
      .order(q.order ?? 'id', { ascending: !q.descending })
      .range(from, from + size - 1)
      .retry(!unreachable);
    if (error && q.optional && error.code === 'PGRST205') return [];
    if (error) throw readError(error, status);
    unreachable = false;
    rows.push(...(data as Row[]).map((row) => normalize<T>(row, text)));
    if (data.length < size || rows.length >= (q.max ?? Infinity)) return rows;
  }
}

const SLOT_TEXT = ['locked_reason'];
/** Admins and doctors keep this much slot history loaded; older appointments still fetch their own slot. */
const SLOT_HISTORY_DAYS = 90;

function mergeSlots(rows: TimeSlot[], replaces: (slot: TimeSlot) => boolean) {
  const incoming = new Set(rows.map((s) => s.id));
  db.slots = [...db.slots.filter((s) => !incoming.has(s.id) && !replaces(s)), ...rows];
}

type Apply = () => void;
export type RemoteTable =
  | 'profiles' | 'specialties' | 'branches' | 'branchHistory' | 'gpsSettings' | 'locationQrCodes' | 'locationQrHistory' | 'doctors' | 'doctorLocationAssignments' | 'slots' | 'appointments' | 'events'
  | 'absences' | 'batches' | 'prescriptions' | 'reminders' | 'followUps' | 'payments' | 'policy' | 'flags' | 'notifications'
  | 'medicalServices' | 'serviceOrders' | 'paymentSettings' | 'bankTransactions'
  | `slots:${string}` | `doctorSlots:${string}` | `indoor:${string}` | `indoorVersion:${string}`;

/** Each loader fetches rows and returns the step that stores them, so a superseded response is dropped. */
const LOADERS: Record<Exclude<RemoteTable, `${string}:${string}`>, () => Promise<Apply>> = {
  profiles: async () => {
    const rows = await fetchRows<MockDb['profiles'][number]>('profiles', ['email', 'phone', 'date_of_birth', 'gender', 'address', 'avatar_url']);
    return () => (db.profiles = rows);
  },
  specialties: async () => {
    const rows = await fetchRows<MockDb['specialties'][number]>('specialties', ['description']);
    return () => (db.specialties = rows);
  },
  branches: async () => {
    const rows = await fetchRows<MockDb['branches'][number]>('branches', []);
    return () => (db.branches = rows);
  },
  branchHistory: async () => {
    const rows = await fetchRows<MockDb['branchLocationHistory'][number]>('branch_location_history', ['changed_by'], { descending: true, max: 500 });
    return () => (db.branchLocationHistory = rows);
  },
  gpsSettings: async () => {
    const [row] = await fetchRows<MockDb['gpsSettings']>('gps_settings', ['updated_by'], { optional: true });
    return () => {
      if (row) db.gpsSettings = { ...DEFAULT_GPS_SETTINGS, ...row };
    };
  },
  locationQrCodes: async () => {
    const rows = await fetchRows<MockDb['locationQrCodes'][number]>('location_qr_codes', ['room_code', 'location_hint', 'revoke_reason'], { descending: true, max: 500, optional: true });
    return () => (db.locationQrCodes = rows);
  },
  locationQrHistory: async () => {
    const rows = await fetchRows<MockDb['locationQrHistory'][number]>('location_qr_history', ['actor_name', 'reason'], { descending: true, max: 500, optional: true });
    return () => (db.locationQrHistory = rows);
  },
  doctors: async () => {
    const rows = await fetchRows<MockDb['doctors'][number]>('doctors', ['bio', 'room']);
    for (const d of rows) {
      d.years_experience = d.years_experience ?? 0;
      d.consultation_fee = Number(d.consultation_fee ?? 0);
      d.branch_id = d.branch_id ?? undefined;
      d.building_id = d.building_id ?? null;
      d.floor_id = d.floor_id ?? null;
      d.room_object_id = d.room_object_id ?? null;
    }
    return () => (db.doctors = rows);
  },
  doctorLocationAssignments: async () => {
    const rows = await fetchRows<MockDb['doctorLocationAssignments'][number]>('doctor_location_assignments', ['room_code', 'room_name', 'schedule_note'], {
      descending: true,
      optional: true,
    });
    return () => (db.doctorLocationAssignments = rows);
  },
  slots: async () => {
    const since = addDays(clinicDate(), -SLOT_HISTORY_DAYS);
    if (account?.role === 'admin') {
      const rows = await fetchRows<TimeSlot>('time_slots', SLOT_TEXT, { gte: { slot_date: since } });
      return () => mergeSlots(rows, (s) => s.slot_date >= since);
    }
    await pull('doctors');
    const doctorId = db.doctors.find((d) => d.profile_id === account?.id)?.id;
    if (!doctorId) return () => {};
    const rows = await fetchRows<TimeSlot>('time_slots', SLOT_TEXT, { eq: { doctor_id: doctorId }, gte: { slot_date: since } });
    return () => mergeSlots(rows, (s) => s.doctor_id === doctorId && s.slot_date >= since);
  },
  appointments: async () => {
    if (account?.role !== 'patient') await pull('slots');
    else await releaseHolds();
    const rows = await fetchRows<Appointment>('appointments', ['reason', 'doctor_note', 'cancel_reason', 'priority_reason', 'awaiting_results_note']);
    const known = new Set(db.slots.map((s) => s.id));
    const missing = [...new Set(rows.map((a) => a.slot_id))].filter((id) => !known.has(id));
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += 150) chunks.push(missing.slice(i, i + 150));
    const slots = (
      await Promise.all(chunks.map((values) => fetchRows<TimeSlot>('time_slots', SLOT_TEXT, { in: { column: 'id', values } })))
    ).flat();
    return () => {
      mergeSlots(slots, () => false);
      db.appointments = rows.map((a) => ({
        ...a,
        branch_id: a.branch_id ?? undefined,
        fee_vnd: a.fee_vnd == null ? null : Number(a.fee_vnd),
        checkin_qr_token: a.checkin_qr_token ?? undefined,
      }));
    };
  },
  events: async () => {
    await pull('doctors');
    const rows = await fetchRows<AppointmentEvent & { actor_id: string | null }>('appointment_events', ['reason'], { descending: true, max: 1000 });
    return () => {
      const doctorAccounts = new Set(db.doctors.map((d) => d.profile_id));
      db.events = rows
        .filter((e) => e.action !== ('status' as EventAction))
        .map((e) => ({
          ...e,
          actor_role: e.actor_id === e.patient_id ? 'patient' : e.actor_id && doctorAccounts.has(e.actor_id) ? 'doctor' : 'admin',
        }));
    };
  },
  absences: async () => {
    const rows = await fetchRows<MockDb['absences'][number]>('doctor_absences', ['branch_id', 'created_by'], { descending: true });
    return () => (db.absences = rows);
  },
  batches: async () => {
    const batches = await fetchRows<RescheduleBatch>('reschedule_batches', ['executed_by'], { descending: true, max: 100 });
    const items = batches.length
      ? await fetchRows<RescheduleBatchItem>('reschedule_batch_items', ['before_doctor_id', 'before_slot_id'], {
          in: { column: 'batch_id', values: batches.map((b) => b.id) },
        })
      : [];
    return () => (db.rescheduleBatches = batches.map((b) => ({ ...b, items: items.filter((i) => i.batch_id === b.id) })));
  },
  prescriptions: async () => {
    const [prescriptions, items] = await Promise.all([
      fetchRows<Prescription>('prescriptions', [], { descending: true }),
      fetchRows<PrescriptionItem & { version: number }>('prescription_items', []),
    ]);
    // Older versions stay in the database for reference; the app shows the current one.
    return () =>
      (db.prescriptions = prescriptions.map((p) => ({
        ...p,
        items: items.filter((i) => i.prescription_id === p.id && i.version === p.version),
      })));
  },
  reminders: async () => {
    const rows = await fetchRows<MockDb['medicationReminders'][number]>('medication_reminders', []);
    return () => (db.medicationReminders = rows);
  },
  followUps: async () => {
    const rows = await fetchRows<MockDb['followUps'][number]>('follow_ups', [], { descending: true });
    return () => (db.followUps = rows);
  },
  payments: async () => {
    const rows = await fetchRows<MockDb['payments'][number]>('payments', []);
    return () =>
      (db.payments = rows.map((p) => ({
        ...p,
        amount: Number(p.amount),
        refunded_amount: Number(p.refunded_amount),
        refund_due: Number(p.refund_due ?? 0),
      })));
  },
  medicalServices: async () => {
    const rows = await fetchRows<MockDb['medicalServices'][number]>('medical_services', []);
    return () => (db.medicalServices = rows.map((s) => ({ ...s, price: Number(s.price) })));
  },
  serviceOrders: async () => {
    const rows = await fetchRows<MockDb['serviceOrders'][number]>('service_orders', []);
    return () => (db.serviceOrders = rows.map((o) => ({ ...o, price: Number(o.price) })));
  },
  paymentSettings: async () => {
    const [row] = await fetchRows<MockDb['paymentSettings']>('payment_settings', []);
    return () => {
      if (!row) return;
      db.paymentSettings = {
        ...row,
        auto_confirm: row.auto_confirm ?? false,
        gateway_last_at: row.gateway_last_at ?? null,
        gateway_test: row.gateway_test ?? false,
      };
    };
  },
  // Only what still needs an administrator; matched money already shows on its charge.
  bankTransactions: async () => {
    const rows = await fetchRows<MockDb['bankTransactions'][number]>('bank_transactions', [], { eq: { status: 'review' }, optional: true });
    return () => (db.bankTransactions = rows.map((t) => ({ ...t, amount: Number(t.amount) })));
  },
  policy: async () => {
    const [row] = await fetchRows<MockDb['noShowPolicy']>('no_show_policies', ['updated_by']);
    return () => {
      if (row) db.noShowPolicy = row;
    };
  },
  flags: async () => {
    const [flags, history] = await Promise.all([
      fetchRows<MockDb['patientRiskFlags'][number]>('patient_risk_flags', ['flagged_by'], { order: 'patient_id' }),
      fetchRows<MockDb['patientRiskFlagHistory'][number]>('patient_risk_flag_history', ['actor_id'], { descending: true, max: 500 }),
    ]);
    return () => {
      db.patientRiskFlags = flags;
      db.patientRiskFlagHistory = history;
    };
  },
  notifications: async () => {
    const rows = await fetchRows<MockDb['notifications'][number]>('notifications', [], { descending: true, max: 100 });
    return () => (db.notifications = rows);
  },
};

const HOLD_CHECK_MS = 15_000;
let holdsCheckedAt = 0;

/** Slots held for a payment that never came are freed by whoever looks next. Never blocks reading. */
export async function releaseHolds(force = false): Promise<void> {
  if (!client || (!force && Date.now() - holdsCheckedAt < HOLD_CHECK_MS)) return;
  holdsCheckedAt = Date.now();
  await client.rpc('app_release_expired_holds').then(undefined, () => undefined);
}

/** Free/booked state of every doctor on one day (booking screens ask for many doctors at once). */
async function loadSlotsOfDay(date: string): Promise<Apply> {
  await releaseHolds();
  const rows = await fetchRows<TimeSlot>('time_slots', SLOT_TEXT, { eq: { slot_date: date } });
  return () => mergeSlots(rows, (s) => s.slot_date === date);
}

/** One doctor's calendar from today on (reschedule screens). */
async function loadSlotsOfDoctor(doctorId: string): Promise<Apply> {
  await releaseHolds();
  const today = clinicDate();
  const rows = await fetchRows<TimeSlot>('time_slots', SLOT_TEXT, { eq: { doctor_id: doctorId }, gte: { slot_date: today } });
  return () => mergeSlots(rows, (s) => s.doctor_id === doctorId && s.slot_date >= today);
}

/** Buildings, floors and map versions of one branch. Patients and doctors only receive the published version. */
async function loadIndoorBranch(branchId: string): Promise<Apply> {
  const eq = { branch_id: branchId };
  const [buildings, floors, mapVersions, changeHistory] = await Promise.all([
    fetchRows<IndoorDbSlice['buildings'][number]>('indoor_buildings', [], { eq }),
    fetchRows<IndoorDbSlice['floors'][number]>('indoor_floors', [], { eq }),
    fetchRows<IndoorDbSlice['mapVersions'][number]>('indoor_map_versions', ['created_by'], { eq }),
    account?.role === 'admin'
      ? fetchRows<IndoorDbSlice['changeHistory'][number]>('indoor_map_change_history', ['actor_id'], { eq, descending: true, max: 200 })
      : [],
  ]);
  return () => {
    const elsewhere = (row: { branch_id: string }) => row.branch_id !== branchId;
    db.indoor.buildings = [...db.indoor.buildings.filter(elsewhere), ...buildings];
    db.indoor.floors = [...db.indoor.floors.filter(elsewhere), ...floors];
    db.indoor.mapVersions = [...db.indoor.mapVersions.filter(elsewhere), ...mapVersions];
    db.indoor.changeHistory = [...db.indoor.changeHistory.filter(elsewhere), ...changeHistory];
  };
}

/** One map version with everything drawn on it. */
async function loadIndoorVersion(versionId: string): Promise<Apply> {
  const eq = { map_version_id: versionId };
  const [versions, objects, nodes, edges, qrLocations] = await Promise.all([
    fetchRows<IndoorDbSlice['mapVersions'][number]>('indoor_map_versions', ['created_by'], { eq: { id: versionId } }),
    fetchRows<IndoorDbSlice['objects'][number]>('indoor_map_objects', [], { eq }),
    fetchRows<IndoorDbSlice['nodes'][number]>('indoor_nav_nodes', [], { eq }),
    fetchRows<IndoorDbSlice['edges'][number]>('indoor_nav_edges', [], { eq }),
    fetchRows<IndoorDbSlice['qrLocations'][number]>('indoor_qr_locations', [], { eq }),
  ]);
  return () => {
    const other = (row: { map_version_id: string }) => row.map_version_id !== versionId;
    db.indoor.mapVersions = [...db.indoor.mapVersions.filter((v) => v.id !== versionId), ...versions];
    db.indoor.objects = [...db.indoor.objects.filter(other), ...objects];
    db.indoor.nodes = [...db.indoor.nodes.filter(other), ...nodes];
    db.indoor.edges = [...db.indoor.edges.filter(other), ...edges];
    db.indoor.qrLocations = [...db.indoor.qrLocations.filter(other), ...qrLocations];
  };
}

function load(table: RemoteTable): Promise<Apply> {
  if (table.startsWith('indoor:')) return loadIndoorBranch(table.slice('indoor:'.length));
  if (table.startsWith('indoorVersion:')) return loadIndoorVersion(table.slice('indoorVersion:'.length));
  if (table.startsWith('slots:')) return loadSlotsOfDay(table.slice('slots:'.length));
  if (table.startsWith('doctorSlots:')) return loadSlotsOfDoctor(table.slice('doctorSlots:'.length));
  return LOADERS[table as keyof typeof LOADERS]();
}

/** Screens mounting together share one download; anything older than this is read again. */
const FRESH_MS = 3000;
const pulls = new Map<RemoteTable, { at: number; done: Promise<void> }>();

function pull(table: RemoteTable, maxAgeMs = FRESH_MS): Promise<void> {
  const cached = pulls.get(table);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.done;
  const owner = account;
  const entry = { at: Date.now(), done: Promise.resolve() };
  entry.done = (async () => {
    try {
      const apply = await load(table);
      // Skip when a write, a sign-out or a newer read replaced this one while it was downloading.
      if (pulls.get(table) === entry) {
        apply();
        entry.at = Date.now();
      } else if (account === owner) {
        await pull(table);
      }
    } catch (error) {
      if (pulls.get(table) === entry) pulls.delete(table);
      throw error;
    }
  })();
  pulls.set(table, entry);
  return entry.done;
}

/**
 * Makes sure `tables` are loaded before a repository reads `db` (demo mode: simulated latency).
 * `maxAgeMs` accepts an older copy; any write or realtime change still drops it right away.
 */
export async function sync(tables: readonly RemoteTable[], demoDelayMs?: number, maxAgeMs?: number): Promise<void> {
  if (!client) {
    await delay(demoDelayMs);
    releaseExpiredHolds();
    return;
  }
  await Promise.all(tables.map((table) => pull(table, maxAgeMs)));
}

/** After a write or a server-side change: forget cached tables and let every mounted screen reload. */
export function refreshRemote() {
  pulls.clear();
  emitChange();
}

// ---------- writing ----------

export async function rpc<T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error, status } = await remoteClient().rpc(name, args);
  if (error) throw toAppError(error, status);
  return data as T;
}

/** Calls a server function that changes data, then refreshes the screens. */
export async function rpcWrite<T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await rpc<T>(name, args);
  refreshRemote();
  return result;
}

/**
 * Calls an Edge Function as the signed-in user. Our functions answer a failure with `{ error: AppErrorCode }`.
 * `missing`: the function was not deployed to this project. Browsers cannot tell that from a lost connection.
 * `failed`: no answer, or not one of ours. Never NETWORK_ERROR: its message promises that the action is queued.
 */
export async function invoke<T>(name: string, { missing, failed }: Record<'missing' | 'failed', AppErrorCode>): Promise<T> {
  const { data, error } = await remoteClient().functions.invoke<T>(name, { method: 'POST' });
  if (!error) return data as T;
  // The answer when there was one, otherwise the network failure. Checked by shape: `fetch` differs between platforms.
  const response = (error as { context?: Partial<Response> }).context;
  if (typeof response?.json !== 'function') throw new AppError(failed);
  const code = await response.json().then((body: { error?: unknown }) => body.error, () => undefined);
  if (typeof code === 'string' && /^[A-Z][A-Z_]+$/.test(code)) throw new AppError(code as AppErrorCode);
  throw new AppError(response.status === 404 ? missing : failed);
}

// ---------- session lifecycle ----------

let realtimeTimer: ReturnType<typeof setTimeout> | null = null;

/** Binds the cache to the signed-in account and listens for changes made on other devices. */
export function startRemoteSession(user: { id: string; role: Role }) {
  if (!client || account?.id === user.id) return;
  stopRemoteSession();
  account = user;
  const onChange = () => {
    if (realtimeTimer) clearTimeout(realtimeTimer);
    realtimeTimer = setTimeout(refreshRemote, 400);
  };
  let hadChannelDrop = false;
  const onSubscribeStatus = (status: string) => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      hadChannelDrop = true;
    } else if (status === 'SUBSCRIBED' && hadChannelDrop) {
      hadChannelDrop = false;
      refreshRemote();
    }
  };
  let channel = client.channel(`app:${user.id}`);
  for (const table of ['appointments', 'notifications', 'branches', 'doctors', 'payments', 'service_orders']) {
    channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, onChange);
  }
  channel.subscribe(onSubscribeStatus);
  // Separate channels: on a database without the map/gps/qr/bank tables only that subscription fails, not the ones above.
  client
    .channel(`indoor:${user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_map_versions' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_buildings' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_floors' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_map_objects' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_nav_nodes' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_nav_edges' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'indoor_qr_locations' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'doctor_location_assignments' }, onChange)
    .subscribe(onSubscribeStatus);
  client
    .channel(`gps-qr:${user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'gps_settings' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'location_qr_codes' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'location_qr_history' }, onChange)
    .subscribe(onSubscribeStatus);
  if (user.role === 'admin') {
    client
      .channel(`bank:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bank_transactions' }, onChange)
      .subscribe(onSubscribeStatus);
  }
}

/** Removes everything the previous account could see from memory. */
export function stopRemoteSession() {
  if (!client) return;
  if (realtimeTimer) clearTimeout(realtimeTimer);
  realtimeTimer = null;
  account = null;
  pulls.clear();
  clearDb();
  void client.removeAllChannels();
}
