import { FormEvent, useCallback, useEffect, useState } from "react";
import {
acknowledgeEvent,
fetchDevices,
fetchEvents,
fetchHealth,
getStoredToken,
login,
setStoredToken,
} from "./api";
import { EventCrop } from "./EventCrop";
import { DeviceInfo, EventFilters, HealthStatus, SafetyEvent } from "./types";

const DEFAULT_FILTERS: EventFilters = {
eventType: "",
cameraId: "",
acknowledged: "",
};

export function App() {
const [token, setToken] = useState<string | null>(() => getStoredToken());
const [username, setUsername] = useState("admin");
const [password, setPassword] = useState("AdminPass123!");
const [authError, setAuthError] = useState<string | null>(null);
const [loggingIn, setLoggingIn] = useState(false);

const [health, setHealth] = useState<HealthStatus | null>(null);
const [devices, setDevices] = useState<DeviceInfo[]>([]);
const [events, setEvents] = useState<SafetyEvent[]>([]);
const [filters, setFilters] = useState<EventFilters>(DEFAULT_FILTERS);
const [loadingData, setLoadingData] = useState(false);
const [errorMsg, setErrorMsg] = useState<string | null>(null);
const [ackingId, setAckingId] = useState<string | number | null>(null);

const loadDashboard = useCallback(async (activeToken: string, activeFilters: EventFilters) => {
setLoadingData(true);
setErrorMsg(null);
try {
  const [h, devs, evs] = await Promise.all([
    fetchHealth().catch(() => null),
    fetchDevices(activeToken),
    fetchEvents(activeToken, activeFilters),
  ]);
  setHealth(h);
  setDevices(devs);
  setEvents(evs);
} catch (err) {
  const message = err instanceof Error ? err.message : "Failed to load dashboard data";
  setErrorMsg(message);
  if (message.toLowerCase().includes("401") || message.toLowerCase().includes("credentials")) {
    setStoredToken(null);
    setToken(null);
  }
} finally {
  setLoadingData(false);
}
}, []);

useEffect(() => {
if (token) {
  void loadDashboard(token, filters);
}
}, [token, filters, loadDashboard]);

async function handleLoginSubmit(e: FormEvent) {
e.preventDefault();
setLoggingIn(true);
setAuthError(null);
try {
  const newToken = await login(username.trim(), password);
  setToken(newToken);
} catch (err) {
  setAuthError(err instanceof Error ? err.message : "Login failed");
} finally {
  setLoggingIn(false);
}
}

function handleLogout() {
setStoredToken(null);
setToken(null);
setEvents([]);
setDevices([]);
}

async function handleAck(eventId: number | string) {
if (!token) return;
setAckingId(eventId);
setErrorMsg(null);
try {
  const updated = await acknowledgeEvent(token, eventId);
  setEvents((prev) =>
    prev.map((ev) =>
      String(ev.id) === String(eventId) ? { ...ev, ...updated, acknowledged: true } : ev
    )
  );
} catch (err) {
  setErrorMsg(err instanceof Error ? err.message : "Failed to acknowledge event");
} finally {
  setAckingId(null);
}
}

if (!token) {
return (
  <main className="login-shell">
    <form className="login-card" onSubmit={handleLoginSubmit}>
      <h1>Workplace Safety Monitor</h1>
      <p className="muted">Sign in to review zone intrusions, PPE alerts, and camera nodes.</p>
      <label>
        Username
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
      </label>
      <label>
        Password
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      {authError && <div className="error-banner">{authError}</div>}
      <button type="submit" disabled={loggingIn}>
        {loggingIn ? "Signing in..." : "Sign In"}
      </button>
    </form>
  </main>
);
}

return (
<div className="app-shell">
  <header className="topbar">
    <div>
      <h1>Workplace Safety Monitor</h1>
      <div className="status-row">
        <span className={`pill ${health?.status === "ok" ? "pill-ok" : "pill-warn"}`}>
          Server: {health?.status ?? "unknown"}
        </span>
        <span className="pill">Devices: {devices.length}</span>
        <span className="pill">Events: {events.length}</span>
      </div>
    </div>
    <div className="actions">
      <button type="button" onClick={() => void loadDashboard(token, filters)} disabled={loadingData}>
        {loadingData ? "Refreshing..." : "Refresh"}
      </button>
      <button type="button" className="secondary" onClick={handleLogout}>
        Sign Out
      </button>
    </div>
  </header>

  {errorMsg && <div className="error-banner">{errorMsg}</div>}

  <section className="panel filters-panel">
    <label>
      Event Type
      <select
        value={filters.eventType}
        onChange={(e) => setFilters((prev) => ({ ...prev, eventType: e.target.value }))}
      >
        <option value="">All types</option>
        <option value="zone_intrusion">zone_intrusion</option>
        <option value="no_helmet">no_helmet</option>
      </select>
    </label>

    <label>
      Camera ID
      <select
        value={filters.cameraId}
        onChange={(e) => setFilters((prev) => ({ ...prev, cameraId: e.target.value }))}
      >
        <option value="">All cameras</option>
        {devices.map((d) => (
          <option key={String(d.id)} value={d.camera_id}>
            {d.camera_id} ({d.name})
          </option>
        ))}
      </select>
    </label>

    <label>
      Status
      <select
        value={filters.acknowledged}
        onChange={(e) => setFilters((prev) => ({ ...prev, acknowledged: e.target.value }))}
      >
        <option value="">All events</option>
        <option value="false">Unacknowledged</option>
        <option value="true">Acknowledged</option>
      </select>
    </label>

    <button
      type="button"
      className="secondary"
      onClick={() => setFilters(DEFAULT_FILTERS)}
    >
      Reset Filters
    </button>
  </section>

  <section className="panel">
    <h2>Safety Events</h2>
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Crop</th>
            <th>Type</th>
            <th>Camera</th>
            <th>Confidence</th>
            <th>Time</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {events.length === 0 ? (
            <tr>
              <td colSpan={8} className="empty-cell">
                {loadingData ? "Loading events..." : "No matching safety events."}
              </td>
            </tr>
          ) : (
            events.map((ev) => (
              <tr key={String(ev.id)}>
                <td>{ev.id}</td>
                <td>
                  <EventCrop token={token} event={ev} />
                </td>
                <td>
                  <code>{ev.event_type}</code>
                </td>
                <td>{ev.camera_id ?? ev.device_id ?? "-"}</td>
                <td>{(ev.confidence * 100).toFixed(1)}%</td>
                <td>{new Date(ev.event_time).toLocaleString()}</td>
                <td>
                  <span className={`badge ${ev.acknowledged ? "badge-ack" : "badge-open"}`}>
                    {ev.acknowledged ? "Acknowledged" : "Open"}
                  </span>
                </td>
                <td>
                  {ev.acknowledged ? (
                    <span className="muted">Done</span>
                  ) : (
                    <button
                      type="button"
                      disabled={ackingId === ev.id}
                      onClick={() => void handleAck(ev.id)}
                    >
                      {ackingId === ev.id ? "Acking..." : "Acknowledge"}
                    </button>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </section>

  <section className="panel">
    <h2>Registered Devices</h2>
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Camera ID</th>
            <th>Name</th>
            <th>Active</th>
          </tr>
        </thead>
        <tbody>
          {devices.length === 0 ? (
            <tr>
              <td colSpan={3} className="empty-cell">
                No devices registered yet.
              </td>
            </tr>
          ) : (
            devices.map((d) => (
              <tr key={String(d.id)}>
                <td>
                  <code>{d.camera_id}</code>
                </td>
                <td>{d.name}</td>
                <td>{d.is_active === false ? "Inactive" : "Active"}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </section>
</div>
);
}