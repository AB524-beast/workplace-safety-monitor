import { DeviceInfo, EventFilters, HealthStatus, SafetyEvent } from "./types";

const TOKEN_KEY = "wsm_access_token";
const AUTH_FLAG_KEY = "wsm_authenticated";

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
const resp = await fetch("/api/auth/login", {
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

export async function fetchHealth(): Promise<HealthStatus> {
const resp = await fetch("/healthz", {
credentials: "include",
});
if (!resp.ok) {
throw new Error(await parseError(resp));
}
return (await resp.json()) as HealthStatus;
}

export async function fetchDevices(token: string | null): Promise<DeviceInfo[]> {
const resp = await fetch("/api/devices", {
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
const url = qs ? `/api/events?${qs}` : "/api/events";

const resp = await fetch(url, {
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
const candidates: Array<{ url: string; method: string }> = [
{ url: `/api/events/${eventId}`, method: "PATCH" },
{ url: `/api/events/${eventId}`, method: "POST" },
{ url: `/api/events/${eventId}/ack`, method: "PATCH" },
{ url: `/api/events/${eventId}/acknowledge`, method: "PATCH" },
{ url: `/api/events/${eventId}/ack`, method: "POST" },
{ url: `/api/events/${eventId}/acknowledge`, method: "POST" },
];

let lastError = "Failed to acknowledge event";
for (const c of candidates) {
const resp = await fetch(c.url, {
  method: c.method,
  credentials: "include",
  headers: authHeaders(token, { "Content-Type": "application/json" }),
  body: JSON.stringify({ acknowledged: true }),
});
if (resp.ok) {
  return (await resp.json()) as SafetyEvent;
}
lastError = await parseError(resp);
if (resp.status !== 404 && resp.status !== 405) {
  throw new Error(lastError);
}
}
throw new Error(lastError);
}
export async function fetchAuthenticatedCropUrl(
token: string | null,
event: SafetyEvent
): Promise<string | null> {
const candidate = event.image_url || event.crop_url || `/api/events/${event.id}/image`;
const resp = await fetch(candidate, {
credentials: "include",
headers: authHeaders(token),
});
if (!resp.ok) {
return null;
}
const blob = await resp.blob();
return URL.createObjectURL(blob);
}
