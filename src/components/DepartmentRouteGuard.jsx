import { API_BASE_URL as APP_API_URL } from "../config/api.js";
import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { clearAuthData } from "../utils/authRedirect";

const API_BASE = APP_API_URL;

const DEPARTMENT_PATHS = {
  "HQ": "/admin",
  "HR": "/dashboard/hr",
  "Cashier": "/dashboard/cashier",
  "Finance": "/dashboard/finance",
  "IT": "/dashboard/it",
  "Logistics": "/dashboard/logistics",
  "Design & Pattern": "/dashboard/design",
  "Inventory": "/dashboard/inventory",
  "Forecast & Analytics": "/dashboard/forecast-analytics",
  "Third Party": "/dashboard/third-party",
  "Production & Job Work": "/dashboard/production",
  "Merchandiser Buyer": "/dashboard/merchandiser-buyer",
  "Marketing": "/dashboard/marketing",
  "Customer CRM": "/dashboard/customer-crm",
  "Store Owner": "/dashboard/store-owner",
  "Store Ops": "/citimart-store-ops",
  "Visual Merchandising": "/visual-merchandising",
};

function getToken() {
  return localStorage.getItem("admin_token") || localStorage.getItem("access_token") || localStorage.getItem("token") || "";
}

const LAST_AUTH_CHECK_KEY = "admin_last_auth_check_at";
// Bounds how long a device can keep working purely on a cached login once
// the server becomes unreachable — e.g. a lost/stolen device offline for
// days shouldn't stay usable indefinitely just because its token hasn't
// technically expired yet. A real shift-length window (not the token's own
// expiry) is what actually matters here.
const OFFLINE_FALLBACK_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

/** Decodes a JWT's payload without verifying its signature — enough to read
 * its own `exp` claim locally, with no network. Returns null if it can't be
 * read, which the caller treats as "don't trust this token offline". */
function decodeJwtExpiryMs(token) {
  try {
    const payload = token.split(".")[1];
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const data = JSON.parse(json);
    return typeof data.exp === "number" ? data.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Only true when: the token itself (decoded locally) hasn't expired, AND
 * the server was successfully reached within the allowed offline window.
 * Both conditions matter — a technically-unexpired token from a device that
 * has been offline for a week is exactly the case this refuses. */
function canTrustCachedLoginOffline(token) {
  const exp = decodeJwtExpiryMs(token);
  if (!exp || exp <= Date.now()) return false;
  const lastCheck = Number(localStorage.getItem(LAST_AUTH_CHECK_KEY) || 0);
  if (!lastCheck) return false;
  return Date.now() - lastCheck <= OFFLINE_FALLBACK_MAX_AGE_MS;
}

export default function DepartmentRouteGuard({ department, children }) {
  const location = useLocation();
  const [state, setState] = useState({ loading: true, allowed: false, redirect: "/admin/login" });

  // A browser can restore a protected dashboard from its back-forward cache
  // after logout. Re-check local auth on pageshow so Back never reopens a
  // Store Owner or department workspace from an old visual snapshot.
  useEffect(() => {
    const redirectLoggedOutSession = () => {
      if (!getToken()) window.location.replace("/admin/login");
    };
    window.addEventListener("pageshow", redirectLoggedOutSession);
    return () => window.removeEventListener("pageshow", redirectLoggedOutSession);
  }, []);

  // How often to silently re-touch LAST_AUTH_CHECK_KEY while a tab stays
  // open and online. Without this, that timestamp was only ever written
  // once, at the moment a route first mounted — so the 8-hour offline-trust
  // window above was really anchored to "whenever this page happened to
  // load," not "the last time we actually know this device was online." A
  // cashier mid-shift whose browser tab gets suspended/resumed (common on
  // phones) could reload well after that single stale check and get bounced
  // to login even though they'd been working fine minutes before the
  // connection dropped.
  const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

  useEffect(() => {
    let cancelled = false;
    const token = getToken();
    if (!token) {
      setState({ loading: false, allowed: false, redirect: "/admin/login" });
      return undefined;
    }

    const verify = async ({ silent = false } = {}) => {
      // Known-offline up front (navigator.onLine) is a cleaner signal than
      // waiting on fetch to fail — some networks (flaky wifi, captive
      // portals, certain mobile carriers) return SOME response instead of
      // throwing, which would otherwise skip the offline-trust fallback
      // entirely and log a cashier out mid-shift for a connectivity blip
      // rather than a real "this login is invalid" answer from the server.
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        handleUnreachable(silent);
        return;
      }
      try {
        const response = await fetch(`${API_BASE}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          // A real "no" from the server (suspended/invalid token) — not a
          // connectivity issue, so this always logs out, heartbeat or not.
          clearAuthData();
          if (!cancelled) setState({ loading: false, allowed: false, redirect: "/admin/login" });
          return;
        }

        const profile = await response.json();
        localStorage.setItem(LAST_AUTH_CHECK_KEY, String(Date.now()));
        const departments = Array.isArray(profile.managedDepartments)
          ? profile.managedDepartments.filter(Boolean)
          : profile.department ? [profile.department] : [];
        const activeDepartment = localStorage.getItem("admin_active_department") || "";
        const allowedDepartments = Array.isArray(department) ? department : [department];
        const assignedDepartment = departments.find(item => allowedDepartments.includes(item)) || "";
        const assigned = Boolean(assignedDepartment);
        const selected = allowedDepartments.includes(activeDepartment);

        localStorage.setItem("admin_login_data", JSON.stringify({
          ...(JSON.parse(localStorage.getItem("admin_login_data") || "{}")),
          name: profile.name || "",
          email: profile.email || "",
          departments,
          routes: Object.fromEntries(departments.map((item) => [item, DEPARTMENT_PATHS[item] || "/admin"])),
          // Cached here, not fetched separately, so any module (e.g. the
          // Inventory sidebar deciding whether to show Discount Manager /
          // Promotions to a store admin) can read the current permission
          // set synchronously instead of each needing its own /auth/me call.
          permissions: Array.isArray(profile.permissions) ? profile.permissions : [],
        }));

        if (!cancelled) {
          // "HQ" always skips department selection, same rule as the backend's
          // get_redirect_for_departments() and DepartmentSelector.jsx's own
          // HQ-skip branch — an admin with HQ + many other real departments
          // (e.g. the default for every tenant's primary admin) must not be
          // required to have "HQ" sitting in admin_active_department first,
          // or this guard and DepartmentSelector's own redirect bounce off
          // each other forever (selected stays false, length > 1 sends them
          // to the selector, the selector's HQ-skip sends them right back).
          if (departments.includes("HQ") && allowedDepartments.includes("HQ")) {
            localStorage.setItem("admin_active_department", "HQ");
            setState({ loading: false, allowed: true, redirect: "" });
          } else if (assigned) {
            // Unambiguous: assignedDepartment above is the one (and only
            // possible) department this login has that this route allows —
            // auto-switch into it instead of bouncing to the picker just
            // because the account happens to manage other departments too.
            if (!selected) localStorage.setItem("admin_active_department", assignedDepartment);
            setState({ loading: false, allowed: true, redirect: "" });
          } else if (departments.length > 1) {
            setState({ loading: false, allowed: false, redirect: "/dashboard/select" });
          } else if (departments.length === 1) {
            const onlyDepartment = departments[0];
            localStorage.setItem("admin_active_department", onlyDepartment);
            setState({ loading: false, allowed: false, redirect: DEPARTMENT_PATHS[onlyDepartment] || "/admin" });
          } else {
            setState({ loading: false, allowed: false, redirect: "/admin/login" });
          }
        }
      } catch {
        // The server couldn't be reached at all (offline/outage) — distinct
        // from the response.ok branch above, which means the server WAS
        // reached and said the login is invalid. Only here is it safe to
        // fall back to the cached login instead of forcing a logout, and
        // only within the bounds canTrustCachedLoginOffline checks. This is
        // what lets a cashier already logged in before an outage keep using
        // offline billing without needing the tab to have stayed open.
        handleUnreachable(silent);
      }
    };

    // Shared by both the navigator.onLine-false early exit above and the
    // fetch's own catch block — the server is unreachable either way, so
    // both need the exact same offline-trust decision.
    const handleUnreachable = (silent) => {
      if (cancelled) return;
      // Scoped to Cashier only — it's the one department with an actual
      // offline-capable workflow (offline billing). Every other route
      // keeps today's behavior: a network failure here still forces a
      // real login, same as before this fallback existed.
      const allowedDepartmentsForOfflineCheck = Array.isArray(department) ? department : [department];
      const offlineCapable = allowedDepartmentsForOfflineCheck.includes("Cashier");

      if (offlineCapable && canTrustCachedLoginOffline(token)) {
        let cached = {};
        try { cached = JSON.parse(localStorage.getItem("admin_login_data") || "{}"); } catch { cached = {}; }
        const departments = Array.isArray(cached.departments) ? cached.departments.filter(Boolean) : [];
        const activeDepartment = localStorage.getItem("admin_active_department") || "";
        const allowedDepartments = Array.isArray(department) ? department : [department];
        const assignedDepartment = departments.find(item => allowedDepartments.includes(item)) || "";
        const assigned = Boolean(assignedDepartment);
        const selected = allowedDepartments.includes(activeDepartment);

        if (departments.includes("HQ") && allowedDepartments.includes("HQ")) {
          setState({ loading: false, allowed: true, redirect: "", offline: true });
          return;
        }
        if (assigned && (selected || departments.length === 1)) {
          setState({ loading: false, allowed: true, redirect: "", offline: true });
          return;
        }
      }

      // Can't confirm, and can't safely fall back either (not Cashier,
      // token/window expired, or ambiguous without the server e.g. would
      // need the selector). A background heartbeat going silent on a blip
      // must never evict someone already working on an already-allowed
      // page — only a fresh/initial load (not silent) gets to force a real
      // login here.
      if (silent) return;
      setState({ loading: false, allowed: false, redirect: "/admin/login" });
    };

    verify();
    const heartbeat = setInterval(() => verify({ silent: true }), HEARTBEAT_INTERVAL_MS);
    return () => { cancelled = true; clearInterval(heartbeat); };
  }, [JSON.stringify(department), location.pathname]);

  if (state.loading) {
    return <div className="grid min-h-screen place-items-center bg-slate-50 text-sm font-semibold text-slate-500">Verifying access…</div>;
  }
  if (!state.allowed) return <Navigate to={state.redirect} replace />;
  return (
    <>
      {state.offline && (
        <div className="fixed inset-x-0 top-0 z-[2000] bg-amber-500 px-4 py-1.5 text-center text-xs font-bold text-white shadow">
          Working offline — using your cached login. Reconnect when possible to confirm it's still valid.
        </div>
      )}
      {children}
    </>
  );
}
