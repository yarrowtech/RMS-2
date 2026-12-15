
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt, JWTError
from typing import Any, Dict, Optional
from bson import ObjectId

from ..config import settings
from ..db import admins_collection, tenants_collection, staff_users_collection
from ..session_utils import session_is_active, touch_session

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="auth/login")


# â”€â”€ Core tenant context extractor â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def get_tenant(token: str = Depends(oauth2_scheme)) -> Dict[str, Any]:
    """
    Extracts tenant context from JWT token.
    Works for ALL admin roles â€” HQ and Store.

    Returns:
        {
            "tenant_id": "citimart",
            "scope":     "hq" | "store",
            "store_id":  None | "store_001",
            "store_name": None | "New Market",
            "store_type": None | "store" | "branch",
            "admin_id":  "64abc...",
            "department": "Inventory",
        }

    Raises:
        401 â€” invalid/expired token
        403 â€” admin has no tenant_id assigned yet, OR admin is suspended
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    try:
        payload = jwt.decode(
            token,
            settings.secret_key,
            algorithms=[settings.jwt_algorithm],
        )
    except JWTError:
        raise credentials_exception

    role    = payload.get("role")
    user_id = payload.get("sub")

    if not user_id or role not in ("ADMIN", "admin", "STAFF"):
        raise credentials_exception

    # -- STAFF tokens: separate collection, separate branch ------------------
    # Staff logins (username+password, no email) are never stored in
    # admins_collection -- resolving one here means every route already
    # gated with require_permission()/require_department() works for a
    # staff login too, with zero changes to those routes. The ADMIN branch
    # below is untouched.
    if role == "STAFF":
        try:
            staff = await staff_users_collection.find_one({"_id": ObjectId(user_id)})
        except Exception:
            staff = None

        if not staff:
            raise credentials_exception

        if staff.get("status") == "SUSPENDED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This account has been suspended. Contact your administrator.",
            )

        session_id = payload.get("sid")
        if session_id and not await session_is_active(session_id):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="This session has been signed out from another device. Please log in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if session_id:
            await touch_session(session_id)

        tenant_id = payload.get("tenant_id") or staff.get("tenant_id")
        if not tenant_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tenant assigned to this staff login. Contact your admin.",
            )

        secondary_department = staff.get("secondary_department") or ""
        primary_department = staff.get("department") or ""
        return {
            "tenant_id":   tenant_id,
            "scope":       payload.get("scope") or staff.get("scope", "store"),
            "store_id":    payload.get("store_id") or staff.get("store_id"),
            "store_name":  payload.get("store_name") or staff.get("store_name"),
            "store_type":  payload.get("store_type") or staff.get("store_type"),
            "admin_id":    user_id,
            "admin_name":  staff.get("name") or staff.get("username", ""),
            "admin_email": "",
            "department":  payload.get("department") or primary_department,
            "_permissions": staff.get("permissions", []),
            "_managed_departments": [d for d in (primary_department, secondary_department) if d],
            "_is_staff": True,
        }

    # -- ALWAYS look up the live admin record --------------------------------
    # Previously this only happened as a fallback when tenant_id was missing
    # from the token. Now it happens every request, because status
    # (ACTIVE/SUSPENDED) and permissions must be checked fresh â€” a JWT
    # issued before an admin was suspended, or before their permissions
    # were changed, must not keep working until it naturally expires.
    # This trades a small amount of latency (one indexed _id lookup) for
    # suspension/permission changes taking effect immediately.
    try:
        admin = await admins_collection.find_one({"_id": ObjectId(user_id)})
    except Exception:
        admin = None

    if not admin:
        raise credentials_exception

    if admin.get("status") == "SUSPENDED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been suspended. Contact your administrator.",
        )

    # â”€â”€ Session revocation check â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # Lets an admin (or Super Admin, on their behalf) remote-log-out a
    # specific device. A token minted before this feature existed has no
    # "sid" claim, so session_is_active() treats it as always-valid â€”
    # nobody already logged in gets kicked out by this rollout.
    session_id = payload.get("sid")
    if session_id and not await session_is_active(session_id):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This session has been signed out from another device. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if session_id:
        await touch_session(session_id)

    tenant_id = payload.get("tenant_id") or admin.get("tenant_id")

    if not tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tenant assigned to this admin. Contact your Super Admin.",
        )

    return {
        "tenant_id":   tenant_id,
        "scope":       payload.get("scope") or admin.get("scope", "hq"),
        "store_id":    payload.get("store_id") or admin.get("store_id"),
        "store_name":  payload.get("store_name") or admin.get("store_name"),
        "store_type":  payload.get("store_type") or admin.get("store_type"),
        "admin_id":    user_id,
        "admin_name":  admin.get("name") or admin.get("full_name") or admin.get("email", ""),
        "admin_email": admin.get("email") or "",
        "department":  payload.get("department") or admin.get("department", ""),
        # Carried through so require_permission() below doesn't need a
        # second DB round-trip â€” this dict already reflects the live record.
        "_permissions": admin.get("permissions", []),
        "_managed_departments": admin.get("managedDepartments", []),
    }


# â”€â”€ HQ Admin only â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def get_hq_tenant(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
    """
    HQ-level routes only.
    Blocks store admins from accessing central operations.

    NOTE: this checks scope only, same as before â€” it does NOT check
    permissions. A route gated only by get_hq_tenant is reachable by ANY
    HQ-scoped admin regardless of department/permissions. Use
    require_permission(...) (below) instead of, or layered with, this
    dependency for anything that should be restricted to specific
    departments (e.g. only Inventory admins touching /grn, only Finance
    admins touching finance reports).
    """
    if ctx["scope"] != "hq":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="HQ access only. Store admins cannot access this resource.",
        )
    return ctx


async def get_hq_or_store_hr_tenant(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
    """
    HQ admins, plus a store's own HR admin, may manage staff for that store.
    Route handlers must still lock a store-scoped caller to their own
    store_id — this dependency only decides who gets past the door.
    """
    if ctx["scope"] == "hq":
        return ctx
    if ctx["scope"] in ("store", "branch") and ctx.get("store_id"):
        departments = set(ctx.get("_managed_departments") or [])
        permissions = set(ctx.get("_permissions") or [])
        if "HR" in departments or "hr" in permissions:
            return ctx
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="HQ access, or store HR access, is required to manage staff.",
    )


def _hq_or_permission_tenant_factory(permission: str):
    """Discount Manager and Promotions are two separate, independently
    grantable permissions -- HQ may grant one, both, or neither to a given
    store admin. Both tools are tenant-wide by design (a change applies at
    every store in the tenant, not just the caller's own store), so each
    grant is a deliberate, per-admin HQ decision, not a department-wide
    unlock. This factory keeps both dependencies' logic identical and only
    the permission id they check apart."""
    async def _dep(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
        # A true HQ ADMIN (not a staff login) always passes -- but an
        # HQ-scoped STAFF login also has scope=="hq" (store_id: None) now
        # that those exist, so it must NOT get this auto-bypass too; it
        # needs the permission explicitly ticked, same as a store admin.
        if ctx["scope"] == "hq" and not ctx.get("_is_staff"):
            return ctx
        permissions = set(ctx.get("_permissions") or [])
        if permission in permissions:
            return ctx
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="HQ access only. Store admins cannot access this resource.",
        )
    return _dep


get_hq_or_discount_manager_tenant = _hq_or_permission_tenant_factory("discount_manager")
get_hq_or_promotions_manager_tenant = _hq_or_permission_tenant_factory("promotions_manager")


async def get_receiving_tenant(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
    """Allow receiving at HQ, plus the Inventory role of a single-store tenant.

    Multi-store receiving remains HQ-controlled and continues to use the
    central-allocation model. A single-store Inventory user needs GRC/GRN
    access because their GRN posts directly to their only store.
    """
    if ctx["scope"] == "hq":
        return ctx

    tenant = await tenants_collection.find_one(
        {"tenant_id": ctx["tenant_id"]}, {"account_type": 1}
    )
    has_inventory_role = "Inventory" in (ctx.get("_managed_departments") or [])
    permissions = set(ctx.get("_permissions") or [])
    if (
        (tenant or {}).get("account_type") == "single_store"
        and has_inventory_role
        and {"grc", "grn"}.issubset(permissions)
        and ctx.get("store_id")
    ):
        return ctx

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Receiving is available to HQ users or the Inventory staff of a single-store tenant.",
    )


# â”€â”€ Store Admin only â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def get_store_tenant(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
    """
    Store-level routes only.
    Blocks HQ admins from accessing store-specific endpoints directly.

    Same caveat as get_hq_tenant: this only checks scope + store_id, not
    permissions. A "Cashier" store admin and an "Inventory (Store)" store
    admin both pass this check identically today â€” pair with
    require_permission(...) to actually differentiate them.
    """
    if ctx["scope"] not in ("store", "branch") or not ctx["store_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Store access only. Please log in as a store admin.",
        )
    return ctx


# â”€â”€ Either HQ or Store (shared routes) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def get_any_tenant(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
    """
    Both HQ and Store admins can access.
    Use for: stock transfers, reports (with scope-based filtering)

    The route itself checks ctx["scope"] to decide what to return:
        if ctx["scope"] == "hq":    â†’ return all stores' data
        if ctx["scope"] == "store": â†’ return only their store's data
    """
    return ctx


# â”€â”€ Permission enforcement â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

# Every id a staff login's permissions array can hold to narrow which
# Inventory tabs it sees -- must match InventoryManagement.jsx's own
# INVENTORY_TAB_IDS and StaffLoginsPanel.jsx's INVENTORY_TAB_PERMISSIONS
# exactly, since the same strings are what HQ ticks on the staff-creation
# form and what the sidebar/page-switch already check client-side.
INVENTORY_TAB_PERMISSION_IDS = {
    "stock.storeStock", "stock.ledger", "stock.adjustment", "stock.stockTake", "stock.transfer",
    "grn.grc", "grn.grn", "grn.supplierReturn",
    # HQ-level tabs -- only ever reachable at all by an HQ-scoped staff
    # login (get_hq_tenant/the HQ fast-path in get_receiving_tenant), but
    # must still be in this set or an HQ-scoped login that only ticked one
    # of these would compute an EMPTY granted_tabs intersection below and
    # be treated as "every tab allowed" instead of actually narrowed.
    "stock.currentList", "stock.allocation", "reports.hierarchySales", "reports.salesReport",
    "stock.reorderLevel", "stock.damagedReturned", "reports.valuation", "reports.itemAging",
    "reports.dailyMovement", "reports.warehouseWise", "reports.poGrnVariance", "reports.stockVarianceTrend",
    "dashboard.summary", "dashboard.aging",
}


def require_staff_tab(tab_id: str):
    """
    Backend half of the Inventory staff-tab permission feature -- the
    frontend (InventoryManagementSidebar.jsx, InventoryManagement.jsx) only
    HIDES a tab a staff login wasn't granted; without this, a staff login
    could still call that tab's write endpoints directly by URL. This is
    the enforcement layer that closes that gap.

    Deliberately does NOT affect admin accounts (HQ or store) at all -- only
    a STAFF-role login (ctx["_is_staff"]) is ever narrowed this way; an
    admin's access stays purely scope/department-based, unchanged. A staff
    login with none of INVENTORY_TAB_PERMISSION_IDS in its own permissions
    means "every Inventory tab" (the default, same convention the frontend
    already uses) -- only narrows once at least one tab id has actually
    been ticked for that login.
    """
    async def checker(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
        if not ctx.get("_is_staff"):
            return ctx
        # Inventory may be this login's PRIMARY department (bare tab ids,
        # unchanged since before secondary departments existed) or its
        # SECONDARY one (tab ids namespaced "sec::..." -- see
        # staffTabAccess.js for why). ctx["department"] is always the
        # primary department (the JWT's own department claim never changes
        # when a login later switches to a secondary department from
        # DepartmentSelector -- that's a frontend-only routing concept).
        is_secondary = ctx.get("department") != "Inventory"
        prefix = "sec::" if is_secondary else ""
        raw = set(ctx.get("_permissions") or [])
        granted_tabs = {
            p[len(prefix):] for p in raw
            if (p.startswith(prefix) if prefix else not p.startswith("sec::"))
        } & INVENTORY_TAB_PERMISSION_IDS
        if granted_tabs and tab_id not in granted_tabs:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This login does not have access to '{tab_id}'. Contact your admin.",
            )
        return ctx
    return checker


def require_permission(permission: str):
    """
    Dependency factory â€” returns a dependency that requires BOTH a valid
    tenant context AND the given permission string present in the admin's
    `permissions` array, checked live against admins_collection (via the
    ctx["_permissions"] already fetched in get_tenant, so no extra query).

    This is the piece that was previously missing entirely: the Add Admin
    modal lets HQ tick boxes like "Inventory", "Purchase Orders",
    "Stock Transfer" â€” those were saved to the DB and displayed back in the
    admin table, but no route ever read them. Every route was reachable by
    any admin with the right scope (hq/store), regardless of which
    permission checkboxes were ticked.

    Usage â€” layer on top of scope, don't replace it:
        @router.post("/{id}/receive")
        async def receive(ctx: dict = Depends(require_permission("stock_transfer"))):
            ...

    This does NOT separately re-check scope â€” it depends on get_tenant,
    which any admin (hq or store) satisfies as long as they're authenticated
    and active. If a route should ALSO be HQ-only or store-only regardless
    of permission, compose explicitly:

        async def route(
            ctx: dict = Depends(get_hq_tenant),
            _perm: dict = Depends(require_permission("vendors")),
        ):
            ...

    (FastAPI dedupes the underlying get_tenant call across both
    dependencies in the same request, so this isn't a double DB hit.)
    """
    async def checker(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
        perms = ctx.get("_permissions") or []
        if permission not in perms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Missing required permission: '{permission}'. "
                       f"Contact your admin to have this permission granted.",
            )
        return ctx
    return checker


def require_department(department: str):
    """
    Same idea as require_permission, but checks managedDepartments instead.
    Useful when access should be gated by department membership rather than
    (or in addition to) a specific permission â€” e.g. only admins with
    "Inventory (Store)" in their managedDepartments can touch store-level
    GRN receiving, regardless of which individual permission checkboxes
    were set.
    """
    async def checker(ctx: Dict[str, Any] = Depends(get_tenant)) -> Dict[str, Any]:
        depts = ctx.get("_managed_departments") or []
        if department not in depts:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This action requires the '{department}' department assignment.",
            )
        return ctx
    return checker

