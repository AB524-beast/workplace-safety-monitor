import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  acknowledgeEvent,
  createDevice,
  fetchDevices,
  fetchEvents,
  fetchHealth,
  getStoredAuthState,
  getStoredToken,
  login,
  setStoredAuthState,
  toggleDeviceActive,
} from "./api";
import { SignupForm } from "./components/SignupForm";
import { EventCrop } from "./EventCrop";
import { DeviceInfo, EventFilters, HealthStatus, SafetyEvent } from "./types";

const INITIAL_FILTERS: EventFilters = {
  eventType: "",
  cameraId: "",
  acknowledged: "",
};

function formatEventType(eventType: string): string {
  return eventType
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function eventTypeToneClass(eventType: string): string {
  const normalized = eventType.toLowerCase();
  if (normalized.includes("fire") || normalized.includes("smoke") || normalized.includes("fall")) {
    return "type-badge type-critical";
  }
  if (normalized.includes("zone") || normalized.includes("intrusion")) {
    return "type-badge type-alert";
  }
  return "type-badge type-ppe";
}

export function App() {
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [authenticated, setAuthenticated] = useState<boolean>(() => getStoredAuthState());
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("AdminPass123!");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [signupNotice, setSignupNotice] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [events, setEvents] = useState<SafetyEvent[]>([]);
  const [filters, setFilters] = useState<EventFilters>(INITIAL_FILTERS);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [ackingId, setAckingId] = useState<number | string | null>(null);

  const [newCamName, setNewCamName] = useState("");
  const [newCamId, setNewCamId] = useState("");
  const [creatingDevice, setCreatingDevice] = useState(false);
  const [generatedKeyInfo, setGeneratedKeyInfo] = useState<{
    cameraId: string;
    apiKey: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [togglingDeviceId, setTogglingDeviceId] = useState<number | string | null>(null);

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
    setAuthMode("login");
    setEvents([]);
    setDevices([]);
    setHealth(null);
    setGeneratedKeyInfo(null);
    setCopiedKey(false);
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

  async function handleCreateDevice(e: FormEvent) {
    e.preventDefault();
    if (!authenticated || !newCamName.trim() || !newCamId.trim()) return;

    setCreatingDevice(true);
    setDataError(null);
    setCopiedKey(false);

    try {
      const created = await createDevice(token, {
        name: newCamName.trim(),
        camera_id: newCamId.trim(),
      });

      const key = created.api_key ?? created.token ?? "";
      if (key) {
        setGeneratedKeyInfo({
          cameraId: created.camera_id,
          apiKey: key,
        });
      } else {
        setGeneratedKeyInfo(null);
      }

      setDevices((prev) => [
        ...prev,
        {
          id: created.id,
          name: created.name,
          camera_id: created.camera_id,
          is_active: created.is_active ?? true,
        } as DeviceInfo,
      ]);
      setNewCamName("");
      setNewCamId("");
    } catch (err) {
      setDataError(err instanceof Error ? err.message : "Failed to add camera");
    } finally {
      setCreatingDevice(false);
    }
  }

  async function handleCopyGeneratedKey() {
    if (!generatedKeyInfo?.apiKey) return;
    try {
      await navigator.clipboard.writeText(generatedKeyInfo.apiKey);
      setCopiedKey(true);
    } catch {
      setCopiedKey(false);
    }
  }

  async function handleToggleDevice(dev: DeviceInfo) {
    if (!authenticated) return;
    const nextActive = dev.is_active === false ? true : false;
    setTogglingDeviceId(dev.id);
    setDataError(null);

    try {
      const updated = await toggleDeviceActive(token, dev.id, nextActive);
      setDevices((prev) =>
        prev.map((item) =>
          item.id === dev.id
            ? { ...item, ...updated, is_active: updated.is_active ?? nextActive }
            : item
        )
      );
    } catch (err) {
      setDataError(err instanceof Error ? err.message : "Failed to toggle camera status");
    } finally {
      setTogglingDeviceId(null);
    }
  }

  const latestEventByCamera = useMemo(() => {
    const map = new Map<string, SafetyEvent>();
    for (const ev of events) {
      if (ev.camera_id && !map.has(ev.camera_id)) {
        map.set(ev.camera_id, ev);
      }
    }
    return map;
  }, [events]);

  const openEventsCount = useMemo(
    () => events.filter((ev) => !ev.acknowledged).length,
    [events]
  );
  const ackEventsCount = useMemo(
    () => events.filter((ev) => Boolean(ev.acknowledged)).length,
    [events]
  );
  const activeDevicesCount = useMemo(
    () => devices.filter((dev) => dev.is_active !== false).length,
    [devices]
  );

  if (!authenticated) {
    return (
      <div className="login-shell">
        <div className="login-card">
          <div className="brand-mark">SAFETY OPS CONSOLE</div>
          <h1>Workplace Safety Monitor</h1>

          {authMode === "signup" ? (
            <div style={{ marginTop: "0.75rem" }}>
              <SignupForm
                onSuccess={(createdUsername) => {
                  setSignupNotice(`Account "${createdUsername}" created. Please sign in.`);
                  setUsername(createdUsername);
                  setPassword("");
                  setLoginError(null);
                  setAuthMode("login");
                }}
                onSwitchToLogin={() => {
                  setLoginError(null);
                  setAuthMode("login");
                }}
              />
            </div>
          ) : (
            <form onSubmit={handleLogin} style={{ display: "grid", gap: "0.85rem" }}>
              <p className="muted" style={{ margin: 0 }}>
                Sign in to review zone intrusions, PPE alerts, and camera nodes.
              </p>
              {signupNotice && (
                <div
                  role="status"
                  style={{
                    padding: "0.65rem 0.8rem",
                    borderRadius: "8px",
                    border: "1px solid #86efac",
                    background: "#f0fdf4",
                    color: "#14532d",
                    fontSize: "0.875rem",
                  }}
                >
                  {signupNotice}
                </div>
              )}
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
              {loginError && <div className="error-banner">{loginError}</div>}
              <button type="submit" disabled={loggingIn} className="btn-primary btn-full">
                {loggingIn ? "Signing In..." : "Sign In"}
              </button>
              <p className="muted" style={{ margin: "0.25rem 0 0", textAlign: "center" }}>
                Need an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setLoginError(null);
                    setAuthMode("signup");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    color: "#2563eb",
                    textDecoration: "underline",
                    cursor: "pointer",
                    font: "inherit",
                  }}
                >
                  Create account
                </button>
              </p>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar panel">
        <div>
          <div className="eyebrow">REAL-TIME SAFETY TELEMETRY</div>
          <h1>Workplace Safety Monitor</h1>
          <p className="muted">Operator console for live safety violations and camera nodes</p>
        </div>
        <div className="actions">
          <span className={`pill ${health?.status === "ok" ? "pill-ok" : "pill-warn"}`}>
            <span className="status-dot" />
            Server: {health?.status ?? "checking..."}
          </span>
          <button
            type="button"
            onClick={() => void loadDashboard(token, filters)}
            disabled={loadingData}
            className="secondary"
          >
            {loadingData ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" onClick={handleLogout} className="secondary">
            Sign Out
          </button>
        </div>
      </header>

      <section className="kpi-grid" aria-label="Dashboard summary">
        <div className="kpi-card panel">
          <span className="kpi-label">Visible Events</span>
          <strong className="kpi-value tabular-nums">{events.length}</strong>
        </div>
        <div className="kpi-card panel">
          <span className="kpi-label">Open Alerts</span>
          <strong className="kpi-value kpi-warn tabular-nums">{openEventsCount}</strong>
        </div>
        <div className="kpi-card panel">
          <span className="kpi-label">Acknowledged</span>
          <strong className="kpi-value kpi-ok tabular-nums">{ackEventsCount}</strong>
        </div>
        <div className="kpi-card panel">
          <span className="kpi-label">Active Cameras</span>
          <strong className="kpi-value tabular-nums">
            {activeDevicesCount} / {devices.length}
          </strong>
        </div>
      </section>

      {dataError && <div className="error-banner">{dataError}</div>}

      <section className="panel" aria-label="Live cameras">
        <div className="panel-header">
          <h2>Live Cameras</h2>
          <span className="count-chip tabular-nums">
            {activeDevicesCount} Active / {devices.length} Total
          </span>
        </div>

        {devices.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No cameras registered yet. Use the form below to add a camera and generate its key.
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: "0.9rem",
            }}
          >
            {devices.map((dev) => {
              const isActive = dev.is_active !== false;
              const latestEv = latestEventByCamera.get(dev.camera_id);
              const isBusy = togglingDeviceId === dev.id;

              return (
                <div
                  key={dev.id}
                  style={{
                    border: "1px solid #dce3ec",
                    borderRadius: "10px",
                    padding: "0.85rem",
                    background: isActive ? "#ffffff" : "#f8fafc",
                    display: "grid",
                    gap: "0.65rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "0.5rem",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>{dev.name}</div>
                      <code className="camera-code">{dev.camera_id}</code>
                    </div>
                    <span className={`badge ${isActive ? "badge-ack" : "badge-muted"}`}>
                      {isActive ? "ON" : "OFF"}
                    </span>
                  </div>

                  <div
                    style={{
                      minHeight: "110px",
                      borderRadius: "8px",
                      border: "1px solid #e2e8f0",
                      background: "#0f172a",
                      color: "#cbd5e1",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "0.5rem",
                      overflow: "hidden",
                    }}
                  >
                    {!isActive ? (
                      <span style={{ fontSize: "0.82rem", color: "#94a3b8" }}>
                        Camera switched OFF
                      </span>
                    ) : latestEv ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.65rem",
                          width: "100%",
                        }}
                      >
                        <EventCrop token={token} event={latestEv} />
                        <div style={{ fontSize: "0.78rem", lineHeight: 1.35 }}>
                          <div style={{ fontWeight: 700, color: "#ffffff" }}>
                            {formatEventType(latestEv.event_type)}
                          </div>
                          <div style={{ color: "#94a3b8" }}>
                            Latest event #{latestEv.id}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <span style={{ fontSize: "0.82rem", color: "#94a3b8" }}>
                        Online — waiting for frame/event
                      </span>
                    )}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                    }}
                  >
                    <span className="muted">Node #{dev.id}</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleDevice(dev)}
                      className={isActive ? "secondary" : ""}
                    >
                      {isBusy ? "Switching..." : isActive ? "Turn Off" : "Turn On"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel filters-panel" aria-label="Event filters">
        <label className="filter-field">
          Event Type
          <input
            type="text"
            placeholder="e.g. zone_intrusion, no_helmet"
            value={filters.eventType}
            onChange={(e) => setFilters((f) => ({ ...f, eventType: e.target.value }))}
          />
        </label>
        <label className="filter-field">
          Camera ID
          <input
            type="text"
            placeholder="e.g. cam-01"
            value={filters.cameraId}
            onChange={(e) => setFilters((f) => ({ ...f, cameraId: e.target.value }))}
          />
        </label>
        <label className="filter-field">
          Status
          <select
            value={filters.acknowledged}
            onChange={(e) => setFilters((f) => ({ ...f, acknowledged: e.target.value }))}
          >
            <option value="">All statuses</option>
            <option value="false">Unacknowledged</option>
            <option value="true">Acknowledged</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => setFilters(INITIAL_FILTERS)}
          className="secondary"
        >
          Reset
        </button>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Safety Events</h2>
          <span className="count-chip tabular-nums">{events.length}</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Crop</th>
                <th>Type</th>
                <th>Camera</th>
                <th>Confidence</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-cell">
                    No safety events found.
                  </td>
                </tr>
              ) : (
                events.map((ev) => {
                  const pct =
                    typeof ev.confidence === "number"
                      ? Math.max(0, Math.min(100, ev.confidence * 100))
                      : null;

                  return (
                    <tr key={ev.id} className="data-row">
                      <td className="tabular-nums muted">#{ev.id}</td>
                      <td>
                        <EventCrop token={token} event={ev} />
                      </td>
                      <td>
                        <span className={eventTypeToneClass(ev.event_type)}>
                          {formatEventType(ev.event_type)}
                        </span>
                      </td>
                      <td>
                        <code className="camera-code">{ev.camera_id ?? "-"}</code>
                      </td>
                      <td>
                        {pct !== null ? (
                          <div className="conf-cell">
                            <span className="tabular-nums conf-text">{pct.toFixed(1)}%</span>
                            <div className="conf-track" aria-hidden="true">
                              <div className="conf-fill" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td>
                        {ev.acknowledged ? (
                          <span className="badge badge-ack">Acknowledged</span>
                        ) : (
                          <span className="badge badge-open">Open</span>
                        )}
                      </td>
                      <td>
                        {!ev.acknowledged ? (
                          <button
                            type="button"
                            disabled={ackingId === ev.id}
                            onClick={() => void handleAck(ev.id)}
                            className="btn-ack"
                          >
                            {ackingId === ev.id ? "Saving..." : "Acknowledge"}
                          </button>
                        ) : (
                          <span className="muted">Resolved</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Registered Devices</h2>
          <span className="count-chip tabular-nums">{devices.length}</span>
        </div>

        <form
          onSubmit={handleCreateDevice}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.75rem",
            alignItems: "flex-end",
            marginBottom: "1rem",
          }}
        >
          <label style={{ flex: "1 1 190px", minWidth: "170px" }}>
            Camera Name
            <input
              type="text"
              placeholder="e.g. Assembly Bay North"
              value={newCamName}
              onChange={(e) => setNewCamName(e.target.value)}
              required
            />
          </label>
          <label style={{ flex: "1 1 170px", minWidth: "150px" }}>
            Camera ID
            <input
              type="text"
              placeholder="e.g. cam-bay-03"
              value={newCamId}
              onChange={(e) => setNewCamId(e.target.value)}
              required
            />
          </label>
          <button type="submit" disabled={creatingDevice}>
            {creatingDevice ? "Generating Key..." : "Generate Key & Add Camera"}
          </button>
        </form>

        {generatedKeyInfo && (
          <div
            role="status"
            style={{
              marginBottom: "1rem",
              padding: "0.85rem 1rem",
              borderRadius: "10px",
              border: "1px solid #86efac",
              background: "#f0fdf4",
              color: "#14532d",
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                Generated API Key for <code>{generatedKeyInfo.cameraId}</code> (save now — shown once)
              </div>
              <code
                style={{
                  display: "inline-block",
                  marginTop: "0.35rem",
                  padding: "0.3rem 0.55rem",
                  borderRadius: "6px",
                  background: "#ffffff",
                  border: "1px solid #bbf7d0",
                  color: "#0f172a",
                  fontSize: "0.84rem",
                  userSelect: "all",
                }}
              >
                {generatedKeyInfo.apiKey}
              </code>
            </div>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button
                type="button"
                className="secondary"
                onClick={() => void handleCopyGeneratedKey()}
              >
                {copiedKey ? "Copied" : "Copy Key"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setGeneratedKeyInfo(null);
                  setCopiedKey(false);
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Camera ID</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-cell">
                    No registered devices yet.
                  </td>
                </tr>
              ) : (
                devices.map((dev) => {
                  const isActive = dev.is_active !== false;
                  return (
                    <tr key={dev.id} className="data-row">
                      <td className="tabular-nums muted">#{dev.id}</td>
                      <td className="strong-cell">{dev.name}</td>
                      <td>
                        <code className="camera-code">{dev.camera_id}</code>
                      </td>
                      <td>
                        <span className={`badge ${isActive ? "badge-ack" : "badge-muted"}`}>
                          {isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default App;
