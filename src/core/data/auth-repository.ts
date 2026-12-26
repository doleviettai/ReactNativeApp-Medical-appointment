/** Sign-in, registration and session restore through Supabase Auth (demo accounts without Supabase settings). */
import type { AuthError } from '@supabase/supabase-js';

import type { SessionUser } from '../domain/types';
import { AppError, type AppErrorCode } from '../errors';
import { registerPatient as demoRegister, signIn as demoSignIn } from './clinic-repository';
import { DEMO_RESET_CODE } from './mock-db';
import { isRemote, readError, recoveryAuth, remoteClient, startRemoteSession, stopRemoteSession } from './remote';
import { db, delay } from './store';

const AUTH_CODES: Record<string, AppErrorCode> = {
  invalid_credentials: 'INVALID_CREDENTIALS',
  email_not_confirmed: 'EMAIL_NOT_CONFIRMED',
  user_already_exists: 'EMAIL_TAKEN',
  email_exists: 'EMAIL_TAKEN',
  weak_password: 'WEAK_PASSWORD',
  same_password: 'SAME_PASSWORD',
  current_password_required: 'INVALID_CREDENTIALS',
  current_password_mismatch: 'INVALID_CREDENTIALS',
  otp_expired: 'RESET_EXPIRED',
  flow_state_not_found: 'RESET_EXPIRED',
  flow_state_expired: 'RESET_EXPIRED',
  bad_code_verifier: 'RESET_EXPIRED',
  session_not_found: 'RESET_EXPIRED',
  session_expired: 'RESET_EXPIRED',
  insufficient_aal: 'MFA_REQUIRED',
  email_address_not_authorized: 'EMAIL_NOT_SENT',
  over_request_rate_limit: 'TOO_MANY_REQUESTS',
  over_email_send_rate_limit: 'TOO_MANY_REQUESTS',
  signup_disabled: 'FORBIDDEN',
  user_banned: 'FORBIDDEN',
};

function authError(error: AuthError): AppError {
  if (error.name === 'AuthRetryableFetchError') return new AppError('NETWORK_ERROR');
  // The link was opened on another device/browser than the one that asked for it, or the reset was never confirmed.
  if (error.name === 'AuthPKCECodeVerifierMissingError' || error.name === 'AuthSessionMissingError') return new AppError('RESET_EXPIRED');
  return new AppError(AUTH_CODES[error.code ?? ''] ?? 'UNKNOWN');
}

/** For calls that send an email: a server without working email answers 500 with no specific code. */
const emailError = (error: AuthError) => (error.status === 500 ? new AppError('EMAIL_NOT_SENT') : authError(error));

/** Role and name always come from the profiles table, never from data the user can edit in Auth. */
async function loadSessionUser(userId: string, retry = true): Promise<SessionUser> {
  const { data, error, status } = await remoteClient()
    .from('profiles')
    .select('id,email,full_name,role')
    .eq('id', userId)
    .retry(retry)
    .maybeSingle();
  if (error) throw readError(error, status);
  if (!data) {
    const { data: level } = await remoteClient().auth.mfa.getAuthenticatorAssuranceLevel();
    throw new AppError(level?.nextLevel === 'aal2' && level.currentLevel !== 'aal2' ? 'MFA_REQUIRED' : 'NOT_FOUND');
  }
  const user = data as SessionUser;
  startRemoteSession(user);
  return user;
}

export async function signIn(email: string, password: string): Promise<SessionUser> {
  if (!isRemote()) return demoSignIn(email, password);
  const { data, error } = await remoteClient().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw authError(error);
  try {
    return await loadSessionUser(data.user.id);
  } catch (err) {
    await signOut();
    throw err;
  }
}

export interface RegisterAccount {
  fullName: string;
  phone: string;
  email: string;
  password: string;
  /** App screen that the link in the confirmation email opens. */
  confirmedUrl: string;
}

export async function register(input: RegisterAccount): Promise<SessionUser> {
  if (!isRemote()) return demoRegister(input);
  const { data, error } = await remoteClient().auth.signUp({
    email: input.email.trim().toLowerCase(),
    password: input.password,
    options: { data: { full_name: input.fullName.trim(), phone: input.phone.trim() }, emailRedirectTo: input.confirmedUrl },
  });
  if (error) throw emailError(error);
  if (!data.session) {
    // With email confirmation on, Supabase hides an existing address by returning a user without identities.
    throw new AppError(data.user?.identities?.length ? 'EMAIL_CONFIRMATION_SENT' : 'EMAIL_TAKEN');
  }
  return loadSessionUser(data.session.user.id);
}

/** Sends the confirmation email again to an account that is waiting for it. */
export async function resendConfirmation(email: string, confirmedUrl: string): Promise<void> {
  if (!isRemote()) return delay(300);
  const { error } = await remoteClient().auth.resend({
    type: 'signup',
    email: email.trim().toLowerCase(),
    options: { emailRedirectTo: confirmedUrl },
  });
  if (error) throw emailError(error);
}

/**
 * Restores the saved session on app start. `cached` (last known user, no secrets) keeps the offline
 * screens available when the phone has no network; the server still checks every later request.
 */
export async function restoreSession(cached: SessionUser | null): Promise<SessionUser | null> {
  if (!isRemote()) return null;
  const { data, error } = await remoteClient().auth.getSession();
  if (error?.name === 'AuthRetryableFetchError') {
    if (cached) startRemoteSession(cached);
    return cached;
  }
  if (!data.session) return null;
  try {
    // With a known user at hand, open the app right away instead of waiting out a dead connection.
    return await loadSessionUser(data.session.user.id, cached?.id !== data.session.user.id);
  } catch (err) {
    if (err instanceof AppError && err.code === 'NETWORK_ERROR' && cached?.id === data.session.user.id) {
      startRemoteSession(cached);
      return cached;
    }
    if (!(err instanceof AppError && err.code === 'NETWORK_ERROR')) await signOut();
    return null;
  }
}

/** Reports a session that ended elsewhere (expired or revoked refresh token). */
export function onSignedOut(listener: () => void): () => void {
  if (!isRemote()) return () => {};
  const { data } = remoteClient().auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') listener();
  });
  return () => data.subscription.unsubscribe();
}

export async function signOut(): Promise<void> {
  if (!isRemote()) return;
  stopRemoteSession();
  await remoteClient().auth.signOut({ scope: 'local' });
}

// ---------- passwords ----------

/** Demo mode only: account whose password is being replaced. */
let demoReset: { userId?: string; confirmed: boolean } | null = null;

/**
 * Sends the "forgot password" email. Succeeds for unknown addresses too, so nobody can use it to find
 * out who has an account. `redirectTo` is the app screen that the link in the email opens.
 */
export async function requestPasswordReset(email: string, redirectTo: string): Promise<void> {
  const address = email.trim().toLowerCase();
  if (!isRemote()) {
    await delay(400);
    demoReset = { userId: db.profiles.find((p) => p.email.toLowerCase() === address)?.id, confirmed: false };
    return;
  }
  const { error } = await recoveryAuth().resetPasswordForEmail(address, { redirectTo });
  if (error) throw emailError(error);
}

/** Proves the reset with what the email contained: the code typed by the user, or the code carried by the link. */
export async function confirmPasswordReset(proof: { email: string; token: string } | { linkCode: string }): Promise<void> {
  if (!isRemote()) {
    await delay(300);
    if (!demoReset?.userId || !('token' in proof) || proof.token !== DEMO_RESET_CODE) throw new AppError('RESET_EXPIRED');
    demoReset.confirmed = true;
    return;
  }
  const { error } =
    'linkCode' in proof
      ? await recoveryAuth().exchangeCodeForSession(proof.linkCode)
      : await recoveryAuth().verifyOtp({ email: proof.email.trim().toLowerCase(), token: proof.token, type: 'recovery' });
  if (error) throw authError(error);
}

/** Saves the new password, signs the account out everywhere and returns its email for the next sign-in. */
export async function finishPasswordReset(password: string): Promise<string> {
  if (!isRemote()) {
    await delay(300);
    const profile = demoReset?.confirmed && db.profiles.find((p) => p.id === demoReset?.userId);
    if (!profile) throw new AppError('RESET_EXPIRED');
    db.passwords[profile.id] = password;
    demoReset = null;
    return profile.email;
  }
  const { data, error } = await recoveryAuth().updateUser({ password });
  if (error) throw authError(error);
  await recoveryAuth().signOut({ scope: 'global' });
  return data.user.email ?? '';
}

/** Replaces the password of the signed-in account; other devices have to sign in again. */
export async function changePassword(user: SessionUser, current: string, next: string): Promise<void> {
  if (!isRemote()) {
    await delay(300);
    if (db.passwords[user.id] !== current) throw new AppError('INVALID_CREDENTIALS');
    db.passwords[user.id] = next;
    return;
  }
  const { auth } = remoteClient();
  // The server only checks `current_password` when the project asks for it, so prove it by signing in.
  const proof = await auth.signInWithPassword({ email: user.email, password: current });
  if (proof.error) throw authError(proof.error);
  const { error } = await auth.updateUser({ password: next, current_password: current });
  if (error) throw authError(error);
  await auth.signOut({ scope: 'others' });
}
