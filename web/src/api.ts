import { DeviceInfo, EventFilters, HealthStatus, LoginResponse, SafetyEvent } from "./types";

const TOKEN_KEY = "wsm_access_token";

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
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ username, password }),
});
if (!resp.ok) {
throw new Error(await parseError(resp));
}
const data = (await resp.json()) as LoginResponse;
if (!data.access_token) {
throw new Error("Login response did not include access_token");
}
setStoredToken(data.access_token);
return data.access_token;
}

export async function fetchHealth(): Promise<HealthStatus> {
const resp = await fetch("/healthz");
if (!resp.ok) {
throw new Error(await parseError(resp));
}
return (await resp.json()) as HealthStatus;
}

export async function fetchDevices(token: string): Promise<DeviceInfo[]> {
const resp = await fetch("/api/devices", {
headers: { Authorization: `Bearer ${token}` },
});
if (!resp.ok) {
throw new Error(await parseError(resp));
}
const data = await resp.json();
return Array.isArray(data) ? (data as DeviceInfo[]) : (data.items ?? []);
}

export async function fetchEvents(token: string, filters: EventFilters): Promise<SafetyEvent[]> {
const params = new URLSearchParams();
if (filters.eventType.trim()) params.set("event_type", filters.eventType.trim());
if (filters.cameraId.trim()) params.set("camera_id", filters.cameraId.trim());
if (filters.acknowledged === "true" || filters.acknowledged === "false") {
params.set("acknowledged", filters.acknowledged);
}
const qs = params.toString();
const url = qs ? `/api/events?${qs}` : "/api/events";

const resp = await fetch(url, {
headers: { Authorization: `Bearer ${token}` },
});
if (!resp.ok) {
throw new Error(await parseError(resp));
}
const data = await resp.json();
return Array.isArray(data) ? (data as SafetyEvent[]) : (data.items ?? []);
}

export async function acknowledgeEvent(token: string, eventId: number | string): Promise<SafetyEvent> {
const resp = await fetch(`/api/events/${eventId}/ack`, {
method: "PATCH",
headers: {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
},
body: JSON.stringify({ acknowledged: true }),
});
if (!resp.ok) {
throw new Error(await parseError(resp));
}
return (await resp.json()) as SafetyEvent;
}

export async function fetchAuthenticatedCropUrl(
token: string,
event: SafetyEvent
): Promise<string | null> {
const candidate = event.image_url || event.crop_url || `/api/events/${event.id}/image`;
const resp = await fetch(candidate, {
headers: { Authorization: `Bearer ${token}` },
});
if (!resp.ok) {
return null;
}
const blob = await resp.blob();
return URL.createObjectURL(blob);
}