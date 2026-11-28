import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Camera, ChevronDown, Loader2, Power, Trash2 } from "lucide-react";
import StatusBanner from "./StatusBanner.jsx";
import { managementApi } from "../management-api.js";
import { useStickyState } from "../hooks/useStickyState.js";
const input =
  "w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md";
const empty = {
  name: "",
  location: "",
  purpose: "attendance",
  sourceType: "browser",
  departmentId: "",
  roomId: "",
  connectionUrl: "",
  username: "",
  password: "",
  sdkProvider: "",
  deviceIdentifier: "",
  enabled: true,
};
export default function CameraAdministration() {
  const [expanded, setExpanded] = useStickyState(false, "camera-admin-expanded");
  const [data, setData] = useState(null);
  const [form, setForm] = useState(empty);
  const [state, setState] = useState({
    pending: false,
    error: "",
    success: "",
  });
  const load = useCallback(
    () =>
      managementApi
        .listCameras()
        .then((value) => {
          setData(value);
          if (!value.canManageOrganization && value.departments.length === 1)
            setForm((old) => ({
              ...old,
              departmentId: value.departments[0].id,
            }));
        })
        .catch((e) => setState((s) => ({ ...s, error: e.message }))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  const rooms = useMemo(
    () =>
      (data?.rooms || []).filter((r) => r.departmentId === form.departmentId),
    [data, form.departmentId],
  );
  const change = (e) =>
    setForm((o) => ({
      ...o,
      [e.target.name]:
        e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));
  const submit = async (e) => {
    e.preventDefault();
    setState({ pending: true, error: "", success: "" });
    try {
      await managementApi.createCamera({
        ...form,
        departmentId: form.departmentId || null,
        roomId: form.purpose === "attendance" ? form.roomId : null,
      });
      setForm((old) => ({
        ...empty,
        departmentId: data.canManageOrganization ? "" : old.departmentId,
      }));
      setState({
        pending: false,
        error: "",
        success:
          "Camera configuration saved. Credentials are encrypted and will not be displayed again.",
      });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const toggle = async (camera) => {
    try {
      await managementApi.setCameraState(camera.id, !camera.enabled);
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const archive = async (camera) => {
    if (!window.confirm(`Archive ${camera.name}?`)) return;
    try {
      await managementApi.archiveCamera(camera.id);
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  if (!data)
    return (
      <p role="status" className="text-body-sm text-on-surface-muted">
        Loading cameras…
      </p>
    );
  const purposes = data.canManageOrganization
    ? [
        ["entrance", "Main entrance security"],
        ["exit", "Exit security"],
        ["interior", "Interior security"],
        ["attendance", "Classroom attendance"],
      ]
    : [
        ["interior", "Department interior"],
        ["attendance", "Classroom attendance"],
      ];
  return (
    <section
      className="space-y-md"
      aria-labelledby="camera-admin-title"
    >
      <button type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded} aria-controls="camera-administration-content" className="flat-card flex w-full items-start justify-between gap-md p-lg text-left transition-colors hover:border-primary hover:bg-surface-hover">
        <span className="flex items-start gap-md"><Camera className="mt-xs h-5 w-5 shrink-0 text-primary" aria-hidden="true" /><span><span id="camera-admin-title" className="block text-headline-md text-on-surface">Camera configuration</span><span className="mt-xs block text-body-sm text-on-surface-muted">Configure camera roles, classrooms, connection adapters, and operating status.</span></span></span>
        <ChevronDown className={`h-5 w-5 shrink-0 text-on-surface-muted transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {expanded && <div id="camera-administration-content" className="flat-card space-y-lg p-lg">
      <p className="text-body-sm text-on-surface-muted">Security uses SCRFD detection without liveness; attendance uses SCRFD plus MiniFASNet and only runs inside an active class.</p>
      {state.error && <StatusBanner type="error" message={state.error} />}{" "}
      {state.success && <StatusBanner type="success" message={state.success} />}
      <form onSubmit={submit} className="grid gap-md sm:grid-cols-2">
        <label className="text-label-md space-y-xs">
          <span>Camera name</span>
          <input
            className={input}
            name="name"
            value={form.name}
            onChange={change}
            required
          />
        </label>
        <label className="text-label-md space-y-xs">
          <span>Location</span>
          <input
            className={input}
            name="location"
            value={form.location}
            onChange={change}
            required
          />
        </label>
        <label className="text-label-md space-y-xs">
          <span>Purpose</span>
          <select
            className={input}
            name="purpose"
            value={form.purpose}
            onChange={change}
          >
            {purposes.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="text-label-md space-y-xs">
          <span>Source</span>
          <select
            className={input}
            name="sourceType"
            value={form.sourceType}
            onChange={change}
          >
            <option value="browser">Browser-connected camera</option>
            <option value="rtsp">RTSP network camera</option>
            <option value="http">HTTP/MJPEG or snapshot camera</option>
            <option value="sdk">Vendor SDK camera</option>
          </select>
        </label>
        <label className="text-label-md space-y-xs">
          <span>Department</span>
          <select
            className={input}
            name="departmentId"
            value={form.departmentId}
            onChange={change}
            required={
              form.purpose === "attendance" || !data.canManageOrganization
            }
          >
            <option value="">Organization-wide</option>
            {data.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </label>
        {form.purpose === "attendance" && (
          <label className="text-label-md space-y-xs">
            <span>Classroom</span>
            <select
              className={input}
              name="roomId"
              value={form.roomId}
              onChange={change}
              required
            >
              <option value="">Select room…</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} — {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {["rtsp", "http"].includes(form.sourceType) && (
          <>
            <label className="text-label-md space-y-xs sm:col-span-2">
              <span>{form.sourceType === "rtsp" ? "RTSP URL" : "HTTP stream or snapshot URL"}</span>
              <input
                className={input}
                name="connectionUrl"
                value={form.connectionUrl}
                onChange={change}
                placeholder={form.sourceType === "rtsp" ? "rtsp://camera-address/stream" : "https://camera-address/stream"}
                required
              />
            </label>
            <label className="text-label-md space-y-xs">
              <span>Username (optional)</span>
              <input
                className={input}
                name="username"
                value={form.username}
                onChange={change}
              />
            </label>
            <label className="text-label-md space-y-xs">
              <span>Password (optional)</span>
              <input
                type="password"
                className={input}
                name="password"
                value={form.password}
                onChange={change}
              />
            </label>
          </>
        )}
        {form.sourceType === "sdk" && (
          <>
            <label className="text-label-md space-y-xs">
              <span>SDK provider</span>
              <input className={input} name="sdkProvider" value={form.sdkProvider} onChange={change} placeholder="For example: Hikvision" required />
            </label>
            <label className="text-label-md space-y-xs">
              <span>Device identifier</span>
              <input className={input} name="deviceIdentifier" value={form.deviceIdentifier} onChange={change} required />
            </label>
            <label className="text-label-md space-y-xs sm:col-span-2">
              <span>SDK endpoint (optional)</span>
              <input className={input} name="connectionUrl" value={form.connectionUrl} onChange={change} />
            </label>
            <label className="text-label-md space-y-xs"><span>Username (optional)</span><input className={input} name="username" value={form.username} onChange={change} /></label>
            <label className="text-label-md space-y-xs"><span>Password/token (optional)</span><input type="password" className={input} name="password" value={form.password} onChange={change} /></label>
          </>
        )}
        <p className="text-body-sm text-on-surface-muted sm:col-span-2">
          {form.sourceType === "browser"
            ? "Ready for immediate testing with a laptop webcam, USB camera, or a mobile browser camera. Mobile access requires HTTPS (or localhost)."
            : "The adapter configuration is saved securely. Background ingestion becomes Ready only when its deployment worker or vendor connector is installed."}
        </p>
        <label className="flex items-center gap-sm text-body-sm">
          <input
            type="checkbox"
            name="enabled"
            checked={form.enabled}
            onChange={change}
          />
          Enable after saving
        </label>
        <div className="sm:col-span-2">
          <button
            disabled={state.pending}
            className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center gap-sm"
          >
            {state.pending && <Loader2 className="w-4 h-4 animate-spin" />}Configure camera
          </button>
        </div>
      </form>
      <div>
        <h3 className="text-label-lg">Configured cameras</h3>
        {!data.cameras.length ? (
          <p className="text-body-sm text-on-surface-muted mt-sm">
            No cameras configured in your scope.
          </p>
        ) : (
          <div className="overflow-x-auto mt-sm">
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b">
                  <th className="py-sm">Camera</th>
                  <th>Purpose</th>
                  <th>Scope</th>
                  <th>Source</th>
                  <th>Pipeline</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.cameras.map((c) => (
                  <tr key={c.id} className="border-b border-border-subtle">
                    <td className="py-sm">
                      <strong>{c.name}</strong>
                      <br />
                      <span className="text-caption text-on-surface-muted">
                        {c.location}
                      </span>
                    </td>
                    <td>{c.purpose}</td>
                    <td>{c.roomName || c.departmentName || "Organization"}</td>
                    <td>
                      {c.sourceType}
                      {c.credentialsConfigured ? " · secured" : ""}
                    </td>
                    <td>{c.processingProfile === "scrfd_minifasnet" ? "SCRFD + MiniFASNet" : "SCRFD security"}</td>
                    <td>{c.enabled ? `${c.adapterState === "ready" ? "Ready" : "Configured — worker required"}` : "Disabled"}</td>
                    <td className="text-right whitespace-nowrap">
                      <button
                        onClick={() => toggle(c)}
                        aria-label={`${c.enabled ? "Disable" : "Enable"} ${c.name}`}
                        className="p-sm text-primary"
                      >
                        <Power className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => archive(c)}
                        aria-label={`Archive ${c.name}`}
                        className="p-sm text-error"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>}
    </section>
  );
}
