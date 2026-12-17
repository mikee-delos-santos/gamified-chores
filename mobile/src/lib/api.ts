// Minimal API client for the gamified-chores backend.
//
// The base URL comes from EXPO_PUBLIC_API_URL (Expo inlines EXPO_PUBLIC_* at build time).
// See .env.example. Android emulators reach the host machine at 10.0.2.2, not localhost.

import { Platform } from 'react-native';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000';

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`API ${status}: ${body}`);
    this.name = 'ApiError';
  }
}

/** Fetch a path on the backend, throwing ApiError on non-2xx. */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new ApiError(res.status, await res.text().catch(() => ''));
  }
  return res;
}

/** True when the backend /health endpoint responds OK. Never throws. */
export async function getHealth(): Promise<boolean> {
  try {
    const res = await apiFetch('/health');
    return res.ok;
  } catch {
    return false;
  }
}

// --- Entity types (mirror the backend JSON; money-ish fields arrive as floats) ---

export type Role = 'admin';

export interface Admin {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export type ChoreStatus = 'open' | 'completed' | 'rejected' | 'expired';

export interface Chore {
  id: number;
  title: string;
  description: string | null;
  reward_coins: number;
  status: ChoreStatus;
  grade: number | null;
  created_by: number | null;
  // The kid awarded the chore (set at approval) — the reliable "who did it" for a Done card.
  completed_by: KidRef | null;
  completed_at: string | null;
  how_to_photo_urls: string[];
  proof_photo_urls: string[];
  proof_photo_url: string | null; // first proof photo, kept for older clients
  proof_by: KidRef | null;
  // The one kid this chore is assigned to, or null when it's open to any kid.
  assigned_to: KidRef | null;
}

/** A kid as referenced from a chore: identity plus their card color and avatar photo. */
export interface KidRef {
  id: number;
  name: string;
  color: string | null;
  photo_url: string | null;
}

/** A reusable chore an admin posts on demand. No completion state. */
export interface ChoreTemplate {
  id: number;
  title: string;
  description: string | null;
  reward_coins: number;
  how_to_photo_urls: string[];
}

/** A chore plus the award/balance that completing it produced. */
export interface CompleteResult extends Chore {
  awarded: number;
  child_balance: number;
}

export interface ChildProfile {
  id: number;
  name: string;
  balance: number;
  color: string | null;
  photo_url: string | null;
}

export interface CompletedChore {
  id: number;
  title: string;
  reward_coins: number;
  grade: number | null;
  awarded: number;
  completed_at: string | null;
}

export interface ChildProfileDetail extends ChildProfile {
  completed_chores: CompletedChore[];
}

export interface LoginResult {
  token: string;
  user: Admin;
}

// --- Request helpers ---

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

// --- Admin auth ---

export async function login(email: string, password: string): Promise<LoginResult> {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return json<LoginResult>(res);
}

/** Validate a stored token; resolves to the current admin or throws ApiError (401 when stale). */
export async function getMe(token: string): Promise<Admin> {
  const res = await apiFetch('/me', { headers: authHeaders(token) });
  return json<Admin>(res);
}

// --- Chores (admin, Bearer token) ---

export interface ListChoresOptions {
  status?: ChoreStatus;
  /** 1-based page for infinite scroll. Omit for page 1. Ignored when needsReview is set. */
  page?: number;
  per?: number;
  /** Open chores that have proof attached (the Review queue). Server returns them unpaginated. */
  needsReview?: boolean;
  /** Narrow to chores a given kid did (proof_by). Used by the Done & archived filter. */
  childProfileId?: number;
}

export async function listChores(token: string, opts: ListChoresOptions = {}): Promise<Chore[]> {
  const q: string[] = [];
  if (opts.status) q.push(`status=${opts.status}`);
  if (opts.page != null) q.push(`page=${opts.page}`);
  if (opts.per != null) q.push(`per=${opts.per}`);
  if (opts.needsReview) q.push('needs_review=1');
  if (opts.childProfileId != null) q.push(`child_profile_id=${opts.childProfileId}`);
  const qs = q.length ? `?${q.join('&')}` : '';
  const res = await apiFetch(`/chores${qs}`, { headers: authHeaders(token) });
  return json<Chore[]>(res);
}

/** Fetch a single chore by id (admin). Throws ApiError(404) if it isn't in the family. */
export async function getChore(token: string, id: number): Promise<Chore> {
  const res = await apiFetch(`/chores/${id}`, { headers: authHeaders(token) });
  return json<Chore>(res);
}

export interface CreateChoreInput {
  title: string;
  description?: string;
  reward_coins: number;
  // Assign to one kid, or null/empty to leave it open to any kid. Omit to leave unchanged on edit.
  child_profile_id?: number | null;
}

export async function createChore(token: string, input: CreateChoreInput): Promise<Chore> {
  const res = await apiFetch('/chores', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return json<Chore>(res);
}

export async function updateChore(
  token: string,
  id: number,
  input: CreateChoreInput,
): Promise<Chore> {
  const res = await apiFetch(`/chores/${id}`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return json<Chore>(res);
}

export async function deleteChore(token: string, id: number): Promise<void> {
  await apiFetch(`/chores/${id}`, { method: 'DELETE', headers: authHeaders(token) });
}

// --- Chore templates (recurring chores; admin, Bearer token) ---

export async function listChoreTemplates(token: string): Promise<ChoreTemplate[]> {
  const res = await apiFetch('/chore_templates', { headers: authHeaders(token) });
  return json<ChoreTemplate[]>(res);
}

export async function createChoreTemplate(
  token: string,
  input: CreateChoreInput,
): Promise<ChoreTemplate> {
  const res = await apiFetch('/chore_templates', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return json<ChoreTemplate>(res);
}

export async function updateChoreTemplate(
  token: string,
  id: number,
  input: CreateChoreInput,
): Promise<ChoreTemplate> {
  const res = await apiFetch(`/chore_templates/${id}`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return json<ChoreTemplate>(res);
}

export async function deleteChoreTemplate(token: string, id: number): Promise<void> {
  await apiFetch(`/chore_templates/${id}`, { method: 'DELETE', headers: authHeaders(token) });
}

/** Spawn a fresh open chore from a template. Returns the new chore. */
export async function postChoreTemplate(token: string, id: number): Promise<Chore> {
  const res = await apiFetch(`/chore_templates/${id}/post_chore`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<Chore>(res);
}

/** Retire a live open chore that no longer applies. Returns the expired chore. */
export async function expireChore(token: string, id: number): Promise<Chore> {
  const res = await apiFetch(`/chores/${id}/expire`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<Chore>(res);
}

/** Reject a kid's submitted proof as not done. Terminal: no coins are awarded and the chore
 * cannot be resubmitted. Returns the rejected chore. */
export async function rejectChore(token: string, id: number): Promise<Chore> {
  const res = await apiFetch(`/chores/${id}/reject`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<Chore>(res);
}

// --- Photo uploads (multipart) ---
// Turn local image URIs (from expo-image-picker) into a multipart body. On web a URI is a
// blob: URL we fetch back into a Blob; on native, RN's FormData accepts a {uri,name,type} file.
// Append image files to a form under `field` (an array field like 'proof_photos[]'), handling the
// web-blob vs React Native file-descriptor difference.
async function appendImages(form: FormData, field: string, uris: string[]): Promise<void> {
  for (let i = 0; i < uris.length; i += 1) {
    if (Platform.OS === 'web') {
      const blob = await fetch(uris[i]).then((r) => r.blob());
      form.append(field, blob, `photo-${Date.now()}-${i}.jpg`);
    } else {
      // React Native FormData file descriptor.
      form.append(field, { uri: uris[i], name: `photo-${i}.jpg`, type: 'image/jpeg' } as unknown as Blob);
    }
  }
}

async function imageFormData(field: string, uris: string[]): Promise<FormData> {
  const form = new FormData();
  await appendImages(form, field, uris);
  return form;
}

export interface CreateAndRewardInput extends CreateChoreInput {
  // The kid to reward on the spot, and the star grade (1-5, full = 5).
  award_to: number;
  grade: number;
  howToPhotos?: string[];
  proofPhotos?: string[];
}

// Parent-initiated proof: create a chore and reward a kid in one multipart request. The chore is
// created already completed (no open->proof->review loop). Optional how-to/proof photos ride along.
export async function createAndRewardChore(token: string, input: CreateAndRewardInput): Promise<Chore> {
  const form = new FormData();
  form.append('title', input.title);
  if (input.description) form.append('description', input.description);
  form.append('reward_coins', String(input.reward_coins));
  if (input.child_profile_id != null) form.append('child_profile_id', String(input.child_profile_id));
  form.append('award_to', String(input.award_to));
  form.append('grade', String(input.grade));
  if (input.howToPhotos?.length) await appendImages(form, 'how_to_photos[]', input.howToPhotos);
  if (input.proofPhotos?.length) await appendImages(form, 'proof_photos[]', input.proofPhotos);
  const res = await fetch(`${API_URL}/chores`, {
    method: 'POST',
    headers: authHeaders(token), // no Content-Type: runtime sets the multipart boundary
    body: form,
  });
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ''));
  return json<Chore>(res);
}

/** Attach one or more admin how-to photos to a chore (multipart PATCH). */
export async function uploadHowToPhotos(token: string, id: number, uris: string[]): Promise<Chore> {
  const res = await fetch(`${API_URL}/chores/${id}`, {
    method: 'PATCH',
    headers: authHeaders(token), // no Content-Type: let the runtime set the multipart boundary
    body: await imageFormData('how_to_photos[]', uris),
  });
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ''));
  return json<Chore>(res);
}

/** Attach how-to photos to a template (multipart PATCH). */
export async function uploadTemplateHowToPhotos(
  token: string,
  id: number,
  uris: string[],
): Promise<ChoreTemplate> {
  const res = await fetch(`${API_URL}/chore_templates/${id}`, {
    method: 'PATCH',
    headers: authHeaders(token), // no Content-Type: runtime sets the multipart boundary
    body: await imageFormData('how_to_photos[]', uris),
  });
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ''));
  return json<ChoreTemplate>(res);
}

/** Attach a kid's proof photos to a chore (multipart POST, unauthenticated). Several photos can
 * be sent at once; they append to any already there. `by` is the kid's name, used only to
 * personalize the "ready to check" notification. `childProfileId`, when provided, lets the
 * backend attribute the proof to the correct child profile. */
export async function uploadProofPhotos(
  id: number,
  uris: string[],
  by?: string,
  childProfileId?: number,
): Promise<Chore> {
  const form = await imageFormData('proof_photos[]', uris);
  if (by) form.append('by', by);
  if (childProfileId != null) form.append('child_profile_id', String(childProfileId));
  const res = await fetch(`${API_URL}/chores/${id}/proof`, { method: 'POST', body: form });
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ''));
  return json<Chore>(res);
}

export interface CompleteChoreInput {
  child_profile_id: number;
  grade: number;
}

export async function completeChore(
  token: string,
  id: number,
  input: CompleteChoreInput,
): Promise<CompleteResult> {
  const res = await apiFetch(`/chores/${id}/complete`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return json<CompleteResult>(res);
}

// --- Child profiles (kid-facing, no token) ---

export async function listChildProfiles(): Promise<ChildProfile[]> {
  const res = await apiFetch('/child_profiles');
  return json<ChildProfile[]>(res);
}

export async function getChildProfile(id: number): Promise<ChildProfileDetail> {
  const res = await apiFetch(`/child_profiles/${id}`);
  return json<ChildProfileDetail>(res);
}

/** Kid-facing list of chores still to do (unauthenticated). Pass the bound kid's id so the list
 * includes that kid's assigned chores plus the unassigned ones, and never another kid's. */
export async function listOpenChores(childProfileId?: number): Promise<Chore[]> {
  const query = childProfileId != null ? `?child_profile_id=${childProfileId}` : '';
  const res = await apiFetch(`/open_chores${query}`);
  return json<Chore[]>(res);
}

// --- Grown-up PIN (device binding) ---

export async function setFamilyPin(token: string, pin: string): Promise<void> {
  await apiFetch('/family/pin', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ pin }),
  });
}

export async function getPinStatus(): Promise<boolean> {
  const res = await apiFetch('/family/pin_status');
  return (await json<{ pin_set: boolean }>(res)).pin_set;
}

export async function verifyFamilyPin(pin: string): Promise<boolean> {
  const res = await apiFetch('/family/verify_pin', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
  return (await json<{ ok: boolean }>(res)).ok;
}

// --- Child profile management (admin) ---

export async function createChildProfile(token: string, name: string): Promise<ChildProfile> {
  const res = await apiFetch('/child_profiles', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ name }),
  });
  return json<ChildProfile>(res);
}

export async function renameChildProfile(
  token: string,
  id: number,
  name: string,
): Promise<ChildProfile> {
  const res = await apiFetch(`/child_profiles/${id}`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify({ name }),
  });
  return json<ChildProfile>(res);
}

export async function deleteChildProfile(token: string, id: number): Promise<void> {
  await apiFetch(`/child_profiles/${id}`, { method: 'DELETE', headers: authHeaders(token) });
}

// --- Coin bank & peso exchange (Epic C) ---

/** One row of a kid's ledger history, as shown in the Coin bank. */
export interface CoinBankEntry {
  id: number;
  label: string;
  amount: number;
  reason: 'chore_reward' | 'cash_out' | 'adjustment';
  created_at: string;
}

/** A cash-out the kid has asked for but a grown-up has not yet decided. */
export interface PendingCashOut {
  id: number;
  coins: number;
  peso_amount: number;
  created_at: string;
}

/** The kid-facing Coin bank read model. Peso value appears only here, by design. */
export interface CoinBank {
  child_id: number;
  name: string;
  balance: number;
  peso_per_coin: number;
  peso_value: number;
  pending_cash_out: PendingCashOut | null;
  history: CoinBankEntry[];
}

export type CashOutStatus = 'pending' | 'approved' | 'denied';

/** A cash-out request as the admin sees it (child named, peso snapshotted). */
export interface CashOutRequest {
  id: number;
  child_profile_id: number;
  child_name: string;
  coins: number;
  peso_amount: number;
  status: CashOutStatus;
  created_at: string;
  decided_at: string | null;
}

/** Kid-facing Coin bank (unauthenticated). */
export async function getCoinBank(childId: number): Promise<CoinBank> {
  const res = await apiFetch(`/child_profiles/${childId}/coin_bank`);
  return json<CoinBank>(res);
}

/** Kid asks to cash out N coins; a grown-up approves later. Returns the pending request. */
export async function requestCashOut(childId: number, coins: number): Promise<CashOutRequest> {
  const res = await apiFetch(`/child_profiles/${childId}/cash_out_requests`, {
    method: 'POST',
    body: JSON.stringify({ coins }),
  });
  return json<CashOutRequest>(res);
}

/** One day of the weekly exchange-rate forecast. */
export interface RateDay {
  date: string;
  weekday: string;
  peso_per_coin: number;
  is_today: boolean;
  is_past: boolean;
}

/** The current week's rate forecast plus the live applied rate right now. */
export interface RateWeek {
  week_start: string | null;
  peso_per_coin: number | null;
  days: RateDay[];
}

/** Kid-facing read of this week's exchange-rate forecast (unauthenticated). */
export async function getRateSchedule(): Promise<RateWeek> {
  const res = await apiFetch('/family/rate_schedule');
  return json<RateWeek>(res);
}

/** Read the family's coin -> peso rate (admin). */
export async function getFamilySettings(token: string): Promise<{ peso_per_coin: number }> {
  const res = await apiFetch('/family/settings', { headers: authHeaders(token) });
  return json<{ peso_per_coin: number }>(res);
}

/** Set the family's coin -> peso rate (admin). */
export async function updateFamilySettings(
  token: string,
  pesoPerCoin: number,
): Promise<{ peso_per_coin: number }> {
  const res = await apiFetch('/family/settings', {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify({ peso_per_coin: pesoPerCoin }),
  });
  return json<{ peso_per_coin: number }>(res);
}

/** List cash-out requests for the family, pending by default (admin). */
export async function listCashOutRequests(
  token: string,
  status: CashOutStatus = 'pending',
): Promise<CashOutRequest[]> {
  const res = await apiFetch(`/cash_out_requests?status=${status}`, { headers: authHeaders(token) });
  return json<CashOutRequest[]>(res);
}

/** Approve a cash-out; the backend writes the ledger withdrawal (admin). */
export async function approveCashOut(token: string, id: number): Promise<CashOutRequest> {
  const res = await apiFetch(`/cash_out_requests/${id}/approve`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<CashOutRequest>(res);
}

/** Deny a cash-out; nothing is written to the ledger (admin). */
export async function denyCashOut(token: string, id: number): Promise<CashOutRequest> {
  const res = await apiFetch(`/cash_out_requests/${id}/deny`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<CashOutRequest>(res);
}

// --- Super admin (admin, destructive) ---

export async function destroyAllChores(token: string): Promise<{ destroyed: number }> {
  const res = await apiFetch('/admin/destroy_chores', { method: 'POST', headers: authHeaders(token) });
  return json<{ destroyed: number }>(res);
}

export async function resetAllCoins(token: string): Promise<{ removed_transactions: number }> {
  const res = await apiFetch('/admin/reset_coins', { method: 'POST', headers: authHeaders(token) });
  return json<{ removed_transactions: number }>(res);
}

// --- Year Wrapped (admin): the end-of-year recap ---

export interface WrappedChore {
  id: number;
  title: string;
  completed_at: string;
  grade: number | null;
  awarded: number;
  photo_urls: string[];
}

export interface WrappedKid {
  id: number;
  name: string;
  color: string | null;
  photo_url: string | null;
  /** Coins in the bank right now (awards and cash-outs included). */
  balance: number;
  /** This kid's uploaded song for their chapter, if any. */
  song_url: string | null;
  chores_count: number;
  coins_earned: number;
  average_grade: number | null;
  five_star_count: number;
  top_chore: { title: string; count: number } | null;
  /** month is 1-12 (Manila time). */
  busiest_month: { month: number; count: number } | null;
  /** Oldest first. */
  chores: WrappedChore[];
}

export interface YearWrapped {
  year: number;
  /** The most helpful kid's one-time bonus, handed out live from the winner slide. */
  award: { coins: number; child_ids: number[]; awarded: boolean };
  /** The scheduled Dec 24-25 rate, when a grown-up set one. */
  christmas_rate: { dates: string[]; peso_per_coin: number } | null;
  /** The uploaded soundtrack; null slots fall back to the built-in music. */
  music: { background_url: string | null; drumroll_url: string | null };
  totals: { chores: number; coins: number; photos: number };
  /** Ranked most chores first; coins earned breaks a tie. */
  kids: WrappedKid[];
}

export async function getYearWrapped(token: string, year?: number): Promise<YearWrapped> {
  const qs = year != null ? `?year=${year}` : '';
  const res = await apiFetch(`/year_wrapped${qs}`, { headers: authHeaders(token) });
  return json<YearWrapped>(res);
}

/** Give the most helpful kid(s) their award. Idempotent; returns the refreshed recap. */
export async function awardYearWrapped(token: string, year: number): Promise<YearWrapped> {
  const res = await apiFetch(`/year_wrapped/award?year=${year}`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return json<YearWrapped>(res);
}
