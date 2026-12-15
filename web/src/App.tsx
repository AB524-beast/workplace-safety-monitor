import { FormEvent, useCallback, useEffect, useState } from "react";
import {
fetchDevices,
fetchEvents,
fetchHealth,
getStoredAuthState,
getStoredToken,
login,
setStoredAuthState,
  acknowledgeEvent,
} from "./api";
import { EventCrop } from "./EventCrop";
import { DeviceInfo, EventFilters, HealthStatus, SafetyEvent } from "./types";
const INITIAL_FILTERS: EventFilters = {
eventType: "",
cameraId: "",
acknowledged: "",
};
export function App() {
const [token, setToken] = useState<string | null>(() => getStoredToken());
const [authenticated, setAuthenticated] = useState<boolean>(() => getStoredAuthState());
const [username, setUsername] = useState("admin");
const [password, setPassword] = useState("AdminPass123!");
const [loginError, setLoginError] = useState<string | null>(null);
const [loggingIn, setLoggingIn] = useState(false);
const [health, setHealth] = useState<HealthStatus | null>(null);
const [devices, setDevices] = useState<DeviceInfo[]>([]);
const [events, setEvents] = useState<SafetyEvent[]>([]);
const [filters, setFilters] = useState<EventFilters>(INITIAL_FILTERS);
const [loadingData, setLoadingData] = useState(false);
const [dataError, setDataError] = useState<string | null>(null);
const [ackingId, setAckingId] = useState<number | string | null>(null);
const loadDashboard = useCallback(
async (activeToken: string | null, activeFilters: EventFilters) => {
  setLoadingData(true);
  setDataError(null);
  try {
    const [healthRes, devicesRes, eventsRes] = await Promise.all([
      fetchHealth(),
      fetchDevices(activeToken),
      fetchEvents(activeToken, activeFilters),
    ]);
    setHealth(healthRes);
    setDevices(devicesRes);
    setEvents(eventsRes);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load dashboard data";
    setDataError(message);
    const lower = message.toLowerCase();
    if (
      lower.includes("401") ||
      lower.includes("credentials") ||
      lower.includes("not authenticated")
    ) {
      setStoredAuthState(false);
      setToken(null);
      setAuthenticated(false);
    }
  } finally {
    setLoadingData(false);
  }
},
[]
);
useEffect(() => {
if (authenticated) {
  void loadDashboard(token, filters);
}
}, [authenticated, token, filters, loadDashboard]);
async function handleLogin(e: FormEvent) {
e.preventDefault();
setLoggingIn(true);
setLoginError(null);
try {
  const newToken = await login(username.trim(), password);
  setToken(newToken === "cookie-session" ? null : newToken);
  setAuthenticated(true);
} catch (err) {
  setLoginError(err instanceof Error ? err.message : "Login failed");
} finally {
  setLoggingIn(false);
}
}
function handleLogout() {
setStoredAuthState(false);
setToken(null);
setAuthenticated(false);
setEvents([]);
setDevices([]);
setHealth(null);
}
async function handleAck(eventId: number | string) {
if (!authenticated) return;
setAckingId(eventId);
setDataError(null);
try {
const updated = await acknowledgeEvent(token, eventId);
setEvents((prev) =>
  prev.map((ev) => (ev.id === eventId ? { ...ev, ...updated, acknowledged: true } : ev))
);
} catch (err) {
setDataError(err instanceof Error ? err.message : "Failed to acknowledge event");
} finally {
setAckingId(null);
}
}
if (!authenticated) {
return (
  <div
    style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "#f1f5f9",
      fontFamily: "system-ui, -apple-system, sans-serif",
      padding: 16,
    }}
  >
    <form
      onSubmit={handleLogin}
      style={{
        width: "100%",
        maxWidth: 380,
        background: "#ffffff",
        padding: 28,
        borderRadius: 12,
        boxShadow: "0 10px 25px rgba(15, 23, 42, 0.08)",
        border: "1px solid #e2e8f0",
      }}
    >
      <h1 style={{ margin: "0 0 8px", fontSize: "1.35rem", color: "#0f172a" }}>
        Workplace Safety Monitor
      </h1>
      <p style={{ margin: "0 0 20px", fontSize: "0.9rem", color: "#475569" }}>
        Sign in to review zone intrusions, PPE alerts, and camera nodes.
      </p>
      <label style={{ display: "block", marginBottom: 12, fontSize: "0.85rem", fontWeight: 600 }}>
        Username
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          style={{
            display: "block",
            width: "100%",
            marginTop: 6,
            padding: "9px 11px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            boxSizing: "border-box",
          }}
        />
      </label>
      <label style={{ display: "block", marginBottom: 16, fontSize: "0.85rem", fontWeight: 600 }}>
        Password
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          style={{
            display: "block",
            width: "100%",
            marginTop: 6,
            padding: "9px 11px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            boxSizing: "border-box",
          }}
        />
      </label>
      {loginError && (
        <div
          style={{
            marginBottom: 14,
            padding: "10px 12px",
            borderRadius: 8,
            background: "#fef2f2",
            color: "#b91c1c",
            border: "1px solid #fecaca",
            fontSize: "0.85rem",
          }}
        >
          {loginError}
        </div>
      )}
      <button
        type="submit"
        disabled={loggingIn}
        style={{
          width: "100%",
          padding: "10px 14px",
          borderRadius: 8,
          border: "none",
          background: "#1d4ed8",
          color: "#ffffff",
          fontWeight: 600,
          cursor: loggingIn ? "not-allowed" : "pointer",
        }}
      >
        {loggingIn ? "Signing In..." : "Sign In"}
      </button>
    </form>
  </div>
);
}
return (
<div
  style={{
    minHeight: "100vh",
    background: "#f8fafc",
    color: "#0f172a",
    fontFamily: "system-ui, -apple-system, sans-serif",
    padding: "24px 32px",
  }}
>
  <header
    style={{
      display: "flex",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 12,
      marginBottom: 24,
    }}
  >
    <div>
      <h1 style={{ margin: 0, fontSize: "1.5rem" }}>Workplace Safety Monitor</h1>
      <p style={{ margin: "4px 0 0", fontSize: "0.9rem", color: "#475569" }}>
        Operator console for live safety violations and camera nodes
      </p>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <span
        style={{
          padding: "6px 12px",
          borderRadius: 999,
          fontSize: "0.82rem",
          fontWeight: 600,
          background: health?.status === "ok" ? "#dcfce7" : "#fef9c3",
          color: health?.status === "ok" ? "#166534" : "#854d0e",
        }}
      >
        Server: {health?.status ?? "checking..."}
      </span>
      <button
        type="button"
        onClick={() => void loadDashboard(token, filters)}
        disabled={loadingData}
        style={{
          padding: "8px 12px",
          borderRadius: 8,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          cursor: "pointer",
        }}
      >
        {loadingData ? "Refreshing..." : "Refresh"}
      </button>
      <button
        type="button"
        onClick={handleLogout}
        style={{
          padding: "8px 12px",
          borderRadius: 8,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          cursor: "pointer",
        }}
      >
        Sign Out
      </button>
    </div>
  </header>
  {dataError && (
    <div
      style={{
        marginBottom: 16,
        padding: "12px 14px",
        borderRadius: 8,
        background: "#fef2f2",
        color: "#b91c1c",
        border: "1px solid #fecaca",
      }}
    >
      {dataError}
    </div>
  )}
  <section
    style={{
      display: "flex",
      flexWrap: "wrap",
      gap: 12,
      background: "#ffffff",
      padding: 16,
      borderRadius: 10,
      border: "1px solid #e2e8f0",
      marginBottom: 20,
    }}
  >
    <input
      type="text"
      placeholder="Filter by event type (e.g. zone_intrusion)"
      value={filters.eventType}
      onChange={(e) => setFilters((f) => ({ ...f, eventType: e.target.value }))}
      style={{
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        minWidth: 230,
      }}
    />
    <input
      type="text"
      placeholder="Filter by camera ID"
      value={filters.cameraId}
      onChange={(e) => setFilters((f) => ({ ...f, cameraId: e.target.value }))}
      style={{
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        minWidth: 180,
      }}
    />
    <select
      value={filters.acknowledged}
      onChange={(e) => setFilters((f) => ({ ...f, acknowledged: e.target.value }))}
      style={{
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        background: "#ffffff",
      }}
    >
      <option value="">All statuses</option>
      <option value="false">Unacknowledged</option>
      <option value="true">Acknowledged</option>
    </select>
    <button
      type="button"
      onClick={() => setFilters(INITIAL_FILTERS)}
      style={{
        padding: "8px 12px",
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        background: "#f8fafc",
        cursor: "pointer",
      }}
    >
      Reset
    </button>
  </section>
  <section
    style={{
      background: "#ffffff",
      borderRadius: 10,
      border: "1px solid #e2e8f0",
      padding: 16,
      marginBottom: 24,
      overflowX: "auto",
    }}
  >
    <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
      Safety Events ({events.length})
    </h2>
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
      <thead>
        <tr style={{ textAlign: "left", borderBottom: "1px solid #e2e8f0", color: "#475569" }}>
          <th style={{ padding: "8px 10px" }}>ID</th>
          <th style={{ padding: "8px 10px" }}>Crop</th>
          <th style={{ padding: "8px 10px" }}>Type</th>
          <th style={{ padding: "8px 10px" }}>Camera</th>
          <th style={{ padding: "8px 10px" }}>Confidence</th>
          <th style={{ padding: "8px 10px" }}>Status</th>
          <th style={{ padding: "8px 10px" }}>Action</th>
        </tr>
      </thead>
      <tbody>
        {events.length === 0 ? (
          <tr>
            <td colSpan={7} style={{ padding: 16, color: "#64748b", textAlign: "center" }}>
              No safety events found.
            </td>
          </tr>
        ) : (
          events.map((ev) => (
            <tr key={ev.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
              <td style={{ padding: "8px 10px" }}>{ev.id}</td>
              <td style={{ padding: "8px 10px" }}>
                <EventCrop token={token} event={ev} />
              </td>
              <td style={{ padding: "8px 10px", fontWeight: 600 }}>{ev.event_type}</td>
              <td style={{ padding: "8px 10px" }}>{ev.camera_id}</td>
              <td style={{ padding: "8px 10px" }}>
                {typeof ev.confidence === "number" ? `${(ev.confidence * 100).toFixed(1)}%` : "-"}
              </td>
              <td style={{ padding: "8px 10px" }}>
                {ev.acknowledged ? (
                  <span style={{ color: "#15803d", fontWeight: 600 }}>Acknowledged</span>
                ) : (
                  <span style={{ color: "#b45309", fontWeight: 600 }}>Open</span>
                )}
              </td>
              <td style={{ padding: "8px 10px" }}>
                {!ev.acknowledged && (
                  <button
                    type="button"
                    disabled={ackingId === ev.id}
                    onClick={() => void handleAck(ev.id)}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 6,
                      border: "none",
                      background: "#0f172a",
                      color: "#ffffff",
                      cursor: "pointer",
                    }}
                  >
                    {ackingId === ev.id ? "Saving..." : "Acknowledge"}
                  </button>
                )}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </section>
  <section
    style={{
      background: "#ffffff",
      borderRadius: 10,
      border: "1px solid #e2e8f0",
      padding: 16,
      overflowX: "auto",
    }}
  >
    <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
      Registered Devices ({devices.length})
    </h2>
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
      <thead>
        <tr style={{ textAlign: "left", borderBottom: "1px solid #e2e8f0", color: "#475569" }}>
          <th style={{ padding: "8px 10px" }}>ID</th>
          <th style={{ padding: "8px 10px" }}>Name</th>
          <th style={{ padding: "8px 10px" }}>Camera ID</th>
          <th style={{ padding: "8px 10px" }}>Status</th>
        </tr>
      </thead>
      <tbody>
        {devices.length === 0 ? (
          <tr>
            <td colSpan={4} style={{ padding: 16, color: "#64748b", textAlign: "center" }}>
              No registered devices yet.
            </td>
          </tr>
        ) : (
          devices.map((dev) => (
            <tr key={dev.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
              <td style={{ padding: "8px 10px" }}>{dev.id}</td>
              <td style={{ padding: "8px 10px", fontWeight: 600 }}>{dev.name}</td>
              <td style={{ padding: "8px 10px" }}>{dev.camera_id}</td>
              <td style={{ padding: "8px 10px" }}>
                {dev.is_active === false ? "Inactive" : "Active"}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </section>
</div>
);
}
export default App;