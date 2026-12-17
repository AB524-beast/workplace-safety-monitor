import { DeviceInfo, EventFilters, HealthStatus, SafetyEvent } from "./types";

const TOKEN_KEY = "wsm_access_token";
const AUTH_FLAG_KEY = "wsm_authenticated";

const rawBaseUrl = (((import.meta as ImportMeta & {
  env?: Record<string, unknown>;
}).env?.VITE_API_BASE_URL as string | undefined) ?? "").trim();
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, "");

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export function getStoredToken(): string | null {
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_KEY);
  }
}

export function getStoredAuthState(): boolean {
  return Boolean(getStoredToken()) || window.localStorage.getItem(AUTH_FLAG_KEY) === "1";
}

export function setStoredAuthState(authenticated: boolean): void {
  if (authenticated) {
    window.localStorage.setItem(AUTH_FLAG_KEY, "1");
  } else {
    window.localStorage.removeItem(AUTH_FLAG_KEY);
    setStoredToken(null);
  }
}

function authHeaders(token: string | null, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseError(resp: Response): Promise<string> {
  try {
    const body = await resp.json();
    if (typeof body?.detail === "string") return body.detail;
    return JSON.stringify(body);
  } catch {
    return `${resp.status} ${resp.statusText}`;
  }
}

export async function login(username: string, password: string): Promise<string> {
  const resp = await fetch(apiUrl("/api/auth/login"), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  const raw = (await resp.json()) as Record<string, unknown>;
  const nested =
    raw.data && typeof raw.data === "object"
      ? (raw.data as Record<string, unknown>)
      : null;
  const tokenValue =
    (typeof raw.access_token === "string" && raw.access_token) ||
    (typeof raw.token === "string" && raw.token) ||
    (typeof raw.jwt === "string" && raw.jwt) ||
    (nested && typeof nested.access_token === "string" && nested.access_token) ||
    (nested && typeof nested.token === "string" && nested.token) ||
    "cookie-session";

  setStoredAuthState(true);
  if (tokenValue !== "cookie-session") {
    setStoredToken(tokenValue);
  }
  return tokenValue;
}

export interface RegisterResponse {
  id: number;
  username: string;
  role: string;
  message: string;
}

export async function register(
  username: string,
  password: string,
  confirmPassword: string
): Promise<RegisterResponse> {
  const resp = await fetch(apiUrl("/api/auth/register"), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: username.trim(),
      password,
      confirm_password: confirmPassword,
    }),
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  return (await resp.json()) as RegisterResponse;
}

export async function fetchHealth(): Promise<HealthStatus> {
  const resp = await fetch(apiUrl("/healthz"), {
    credentials: "include",
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  return (await resp.json()) as HealthStatus;
}

export async function fetchDevices(token: string | null): Promise<DeviceInfo[]> {
  const resp = await fetch(apiUrl("/api/devices"), {
    credentials: "include",
    headers: authHeaders(token),
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  const data = await resp.json();
  return Array.isArray(data) ? (data as DeviceInfo[]) : (data.items ?? []);
}

export async function fetchEvents(token: string | null, filters: EventFilters): Promise<SafetyEvent[]> {
  const params = new URLSearchParams();
  if (filters.eventType.trim()) params.set("event_type", filters.eventType.trim());
  if (filters.cameraId.trim()) params.set("camera_id", filters.cameraId.trim());
  if (filters.acknowledged === "true" || filters.acknowledged === "false") {
    params.set("acknowledged", filters.acknowledged);
  }
  const qs = params.toString();
  const path = qs ? `/api/events?${qs}` : "/api/events";

  const resp = await fetch(apiUrl(path), {
    credentials: "include",
    headers: authHeaders(token),
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  const data = await resp.json();
  return Array.isArray(data) ? (data as SafetyEvent[]) : (data.items ?? []);
}

export async function acknowledgeEvent(
  token: string | null,
  eventId: number | string
): Promise<SafetyEvent> {
  const resp = await fetch(apiUrl(`/api/events/${eventId}/ack`), {
    method: "PATCH",
    credentials: "include",
    headers: authHeaders(token, { "Content-Type": "application/json" }),
    body: JSON.stringify({ acknowledged: true }),
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  return (await resp.json()) as SafetyEvent;
}

export async function fetchAuthenticatedCropUrl(
  token: string | null,
  event: SafetyEvent
): Promise<string | null> {
  const candidate = event.image_url || event.crop_url || `/api/events/${event.id}/image`;
  const resp = await fetch(apiUrl(candidate), {
    credentials: "include",
    headers: authHeaders(token),
  });
  if (!resp.ok) {
    return null;
  }
  const blob = await resp.blob();
  return URL.createObjectURL(blob);
}

export interface CreatedDeviceResponse {
  id: number;
  name: string;
  camera_id: string;
  is_active?: boolean;
  api_key?: string;
  token?: string;
}

export async function createDevice(
  token: string | null,
  payload: { name: string; camera_id: string }
): Promise<CreatedDeviceResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(apiUrl("/api/devices"), {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Failed to register camera (${res.status})`);
  }

  return (await res.json()) as CreatedDeviceResponse;
}

export async function toggleDeviceActive(
  token: string | null,
  deviceId: number | string,
  isActive: boolean
): Promise<DeviceInfo> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(apiUrl(`/api/devices/${deviceId}`), {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify({ is_active: isActive }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Failed to update camera status (${res.status})`);
  }

  return (await res.json()) as DeviceInfo;
}
