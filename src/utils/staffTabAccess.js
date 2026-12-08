// Shared by every department component that narrows a staff login down to
// specific tabs (InventoryManagement.jsx, Cashier.jsx, Marketing.jsx, hr.jsx,
// ProductionJobWork.jsx, dnp.jsx, FinanceWorkspace.jsx, ForecastAnalytics.jsx).
//
// A staff login can now be assigned a SECOND department (see
// StaffLoginsPanel.jsx's "Secondary department" picker) on top of its
// primary one. Both departments' tab ids live in the same flat
// `permissions` array, so without namespacing, two departments that happen
// to reuse the same tab id (e.g. "dashboard" is used by HR, Finance,
// Design & Pattern AND Forecast & Analytics) would collide -- ticking one
// department's "dashboard" tab would wrongly also look ticked for the
// other. To avoid that without touching every already-saved staff login's
// existing (bare, unprefixed) permission ids, only ever the SECONDARY
// department's tab ids get a constant "sec::" prefix; the primary
// department's ids stay exactly as before. Because a login only ever has
// at most one secondary department, the prefix never needs to encode which
// department it is -- "am I this login's primary or secondary department"
// is enough context, and this file's caller (one specific department
// component) already knows which department it itself represents.
const SECONDARY_PREFIX = "sec::";

function isStaffLogin() {
  return localStorage.getItem("auth_kind") === "staff";
}

function cachedLogin() {
  try {
    return JSON.parse(localStorage.getItem("admin_login_data") || "{}");
  } catch {
    return {};
  }
}

/** `department`: the name of the department the calling component renders
 * (e.g. "HR"). `knownTabIds`: every tab id that department can gate.
 * Returns the ticked tab ids that belong to THIS department, de-prefixed --
 * an empty array for a non-staff login (never narrowed) or an unnarrowed
 * staff login (ticked none of this department's own tabs — "every tab",
 * the longstanding default). */
export function getStaffTabsFor(department, knownTabIds) {
  if (!isStaffLogin()) return [];

  const login = cachedLogin();
  // admin_login_data has no singular "department" field -- only the plural
  // "departments" array DepartmentRouteGuard writes fresh from /auth/me's
  // managedDepartments on every route verify. For a STAFF login that array
  // is always [primary, secondary?] (see deps.py's get_tenant and
  // auth_routes.py's /auth/me -- both put the primary department first).
  // The component only ever mounts if DepartmentRouteGuard already
  // confirmed this login's primary OR secondary department matches
  // `department`, so "not the primary" here safely means "it's the
  // secondary one".
  const primaryDepartment = Array.isArray(login.departments) ? login.departments[0] : undefined;
  const isSecondary = Boolean(primaryDepartment) && primaryDepartment !== department;
  const prefix = isSecondary ? SECONDARY_PREFIX : "";

  const raw = Array.isArray(login.permissions) ? login.permissions : [];
  return raw
    .filter((p) => (prefix ? p.startsWith(prefix) : !p.startsWith(SECONDARY_PREFIX)))
    .map((p) => p.slice(prefix.length))
    .filter((p) => knownTabIds.includes(p));
}

/** Same inputs as getStaffTabsFor -- returns a `hasTab(tabId)` function
 * instead: always `true` for a non-staff login, and for a staff login,
 * `true` when unnarrowed (see getStaffTabsFor) or when tabId was ticked. */
export function makeStaffTabChecker(department, knownTabIds) {
  if (!isStaffLogin()) return () => true;
  const mine = getStaffTabsFor(department, knownTabIds);
  return (tabId) => mine.length === 0 || mine.includes(tabId);
}
