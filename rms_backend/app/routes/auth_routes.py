
from fastapi import APIRouter, HTTPException, status, Depends, Request
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel, EmailStr
from datetime import datetime
from typing import Any, Dict, List, Optional
from jose import jwt, JWTError

from ..auth import decode_token, create_access_token, create_reset_token, decode_reset_token
from ..db import admins_collection, vendors_collection, active_sessions_collection, staff_users_collection
from ..utils import hash_password, verify_password
from ..models import TokenResponse
from ..config import settings
from bson import ObjectId
from ..email_utils import send_reset_password_email, send_password_changed_email
from ..activity_log import log_activity
from fastapi import Header
from ..rate_limit import limiter
from ..session_utils import start_session, describe_device

router = APIRouter(prefix="/auth", tags=["auth"])

CurrentAdmin = Dict[str, Any]

DEPARTMENT_ROUTES: Dict[str, str] = {
    "HR":                             "/hr",
    "Cashier":                        "/cashier",
    "Finance":                        "/finance",
    "IT":                             "/admin",
    "Logistics":                      "/logistics",
    "Design & Pattern":               "/design",
    "Inventory":                      "/inventory",
    "Forecast & Analytics":           "/dashboard/forecast-analytics",
    "Third Party":                    "/third-party",
    "Production & Job Work":          "/production",
    "Merchandiser Buyer":             "/merchandiser-buyer",
    "Marketing":                       "/marketing",
    "Customer CRM":                    "/dashboard/customer-crm",
    "Store Ops":                      "/citimart-store-ops",
    "Vendor":                         "/merchandiser-seller",
    "Store Owner":                    "/dashboard/store-owner",
}
# NOTE: "Inventory", "Finance", "HR" are shared department names now (see
# hq_store_routes.py) — the SAME route ("/inventory", "/finance", "/hr") is
# correct for both an HQ-scoped and a store-scoped admin with that
# department, since the page component itself branches on
# localStorage.store_id to show central vs store data. This map does not
# need a scope-specific variant and should not get one — that was the
# earlier bug (department strings like "Inventory (Store)") already fixed
# elsewhere. Do not reintroduce it here.


def get_redirect_for_departments(departments: List[str]) -> Dict[str, Any]:
    if not departments:
        return {
            "redirect_type": "direct",
            "redirect_url":  "/admin/login",
            "departments":   [],
            "routes":        {},
        }
    routes = {dept: DEPARTMENT_ROUTES.get(dept, "/admin") for dept in departments}
    # "HQ" is a true HQ admin — they have (or can see) every department
    # anyway, so making them pick a tile on the Department Selector is
    # pure friction, not a real choice. They land straight on their own
    # Admin Panel regardless of how many other departments are also on
    # their account; Department Reports inside that Panel is where they
    # actually look at any individual department's dashboard.
    if "HQ" in departments:
        return {"redirect_type": "direct", "redirect_url": routes.get("HQ", "/admin"), "departments": departments, "routes": routes}
    if len(departments) == 1:
        return {"redirect_type": "direct",   "redirect_url": routes[departments[0]], "departments": departments, "routes": routes}
    return     {"redirect_type": "selector", "redirect_url": "/dashboard/select",   "departments": departments, "routes": routes}


# ── JWT Auth Setup ────────────────────────────────────────────────────────────
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="superadmin/login")


async def get_current_superadmin(token: str = Depends(oauth2_scheme)) -> CurrentAdmin:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm])
        user_id: str = payload.get("sub")
        role: str    = payload.get("role")
        if user_id is None or role != "super_admin":
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    admin = await admins_collection.find_one({"_id": ObjectId(user_id), "department": "SUPERADMIN"})
    if not admin:
        raise credentials_exception
    return admin  # type: ignore[return-value]


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _store_info(admin: dict) -> Dict[str, Any]:
    """
    Extract store/scope context from an admin document.

    ⚠️ FIXED BUG: this function used to independently RE-DERIVE `scope`
    from store_id/store_type:

        "scope": "hq" if not admin.get("store_id") else (admin.get("store_type") or "store")

    That duplicated the scope decision hq_store_routes.py's
    hq_create_admin already makes explicitly and stores directly on the
    admin document as admin["scope"] ("hq" or "store", chosen by the Level
    toggle in the Add Admin modal — not inferred from department or
    store_id). Two independent computations of the same fact is the exact
    pattern that caused an earlier department-routing bug in this codebase:
    they can silently disagree, and this one WAS disagreeing — it also
    conflated store_type ("store" vs "branch", i.e. which kind of physical
    location) with scope ("hq" vs "store", i.e. which level of admin
    access), which are different axes entirely. A branch admin would get
    scope="branch" here, which nothing downstream consistently treats as
    equivalent to "store".

    Fix: trust admin["scope"] directly — it's the single source of truth
    written at creation time. Fall back to the old store_id-based inference
    ONLY for legacy admin records created before the scope field existed,
    so old accounts don't break, but every new admin uses the authoritative
    field.
    """
    stored_scope = admin.get("scope")
    if stored_scope in ("hq", "store"):
        scope = stored_scope
    else:
        # Legacy fallback — pre-migration admin record with no scope field.
        scope = "hq" if not admin.get("store_id") else "store"

    return {
        "tenant_id":  admin.get("tenant_id")  or None,
        "store_id":   admin.get("store_id")   or None,
        "store_name": admin.get("store_name") or None,
        "store_type": admin.get("store_type") or None,   # "store" | "branch" | None — location kind, NOT scope
        "scope":      scope,
    }


# ─── 1. Set Password ──────────────────────────────────────────────────────────

class SetPasswordRequest(BaseModel):
    token:        str
    new_password: str


@router.post("/set-password")
async def set_password(req: SetPasswordRequest):
    try:
        payload = decode_token(req.token)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid or expired token")

    if payload.get("type") != "password_setup":
        raise HTTPException(status_code=400, detail="Invalid token type")

    email = payload.get("email")
    if not email:
        raise HTTPException(status_code=400, detail="Invalid token payload")

    admin = await admins_collection.find_one({"email": email})
    if not admin:
        raise HTTPException(status_code=404, detail="Admin not found")

    hashed = hash_password(req.new_password)
    await admins_collection.update_one(
        {"email": email},
        {"$set": {"hashed_password": hashed, "status": "ACTIVE", "password_set": True, "updated_at": datetime.utcnow()}},
    )

    managed: List[str] = admin.get("managedDepartments", [admin["department"]] if admin.get("department") else [])
    redirect_info = get_redirect_for_departments(managed)
    store = _store_info(admin)
    access_token = create_access_token(
        str(admin["_id"]),
        admin.get("department", ""),
        role="ADMIN",
        extra={
            "tenant_id":  store["tenant_id"],
            "store_id":   store["store_id"],
            "store_name": store["store_name"],
            "store_type": store["store_type"],
            "scope":      store["scope"],
        },
    )

    return {
        "message":    "Password set successfully.",
        "access_token": access_token,
        "role":       "ADMIN",
        "email":      email,
        "name":       admin.get("name", ""),
        "account_type": admin.get("account_type", "department_retailer"),
        **store,          # ← store_id, store_name, store_type, scope
        **redirect_info,
    }


# Lucky Draw / Coupons counter accounts stay signed in for a whole shift
# instead of the normal 60 minutes; the page itself signs them out after
# COUNTER_IDLE_MINUTES of no activity. Applies ONLY to store-side admins whose
# Customer CRM access is limited to those two tabs — nobody else changes.
COUNTER_SESSION_MINUTES = 12 * 60
COUNTER_IDLE_MINUTES = 120
_CRM_TAB_PERMS = {"crm_customers", "crm_followups", "crm_feedback", "crm_segments", "crm_lucky_draw", "crm_coupons"}
_COUNTER_TAB_PERMS = {"crm_lucky_draw", "crm_coupons"}


def _is_counter_account(admin: dict, scope: str) -> bool:
    if scope == "hq":
        return False
    permissions = set(admin.get("permissions") or [])
    granted = permissions & _CRM_TAB_PERMS
    if not granted or not granted <= _COUNTER_TAB_PERMS:
        return False
    # Strictly counter-only: no department or permission beyond Customer CRM.
    departments = set(admin.get("managedDepartments") or []) | ({admin["department"]} if admin.get("department") else set())
    if not departments <= {"Customer CRM"}:
        return False
    return permissions <= (_CRM_TAB_PERMS | {"customer_crm", "crm"})


# ─── 2. Admin Login ───────────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    email:    str
    password: str


@router.post("/login", response_model=TokenResponse)
@limiter.limit("10/minute")
async def login(request: Request, req: LoginRequest):
    admin = await admins_collection.find_one({"email": req.email})
    if not admin:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if admin.get("status") not in ("ACTIVE", "Active"):
        raise HTTPException(status_code=403, detail="Admin is not active")

    hashed = admin.get("hashed_password")
    if not hashed or not verify_password(req.password, hashed):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    store = _store_info(admin)

    if not store["tenant_id"]:
        raise HTTPException(
            status_code=403,
            detail="Admin has no tenant assigned. Contact your Super Admin."
        )

    counter = _is_counter_account(admin, store["scope"])
    expires_minutes = max(COUNTER_SESSION_MINUTES, int(settings.access_token_expire_minutes)) if counter else int(settings.access_token_expire_minutes)

    session_id = await start_session(request, str(admin["_id"]), store["tenant_id"], expires_minutes)

    # ── JWT now carries store context ─────────────────────────────────────────
    token = create_access_token(
        str(admin["_id"]),
        admin.get("department", ""),
        role="ADMIN",
        extra={
            "tenant_id":  store["tenant_id"],
            "store_id":   store["store_id"],
            "store_name": store["store_name"],
            "store_type": store["store_type"],
            "scope":      store["scope"],
            "sid":        session_id,
        },
        expires_minutes=expires_minutes,
    )

    managed: List[str] = admin.get("managedDepartments", [admin["department"]] if admin.get("department") else [])
    redirect_info = get_redirect_for_departments(managed)

    await admins_collection.update_one({"_id": admin["_id"]}, {"$set": {"last_login": datetime.utcnow()}})
    await log_activity(
        admin.get("name") or admin.get("email", ""),
        f"Logged in ({admin.get('department', '') or store['scope']})",
        type="info",
        tenant_id=store["tenant_id"],
        tenant_name=store["store_name"],
        actor_email=admin.get("email"),
        actor_role=admin.get("department") or "Retailer Admin",
    )

    return {
        "access_token": token,
        "role":         "ADMIN",
        "department":   admin.get("department"),
        "account_type": admin.get("account_type", "department_retailer"),
        "name":         admin.get("name", ""),
        **({"idle_timeout_minutes": COUNTER_IDLE_MINUTES} if counter else {}),
        **store,          # ← store_id, store_name, store_type, scope
        **redirect_info,
    }


# ─── Google Sign-In (admin) ───────────────────────────────────────────────────
# Additive alternative to /login: verifies a Google ID token, then only signs
# in an EXISTING admin whose email matches. Never creates an account, never
# grants access beyond what that admin record already has. The checks and
# response mirror /login exactly (kept as a separate function so /login
# itself stays untouched).
@router.post("/google-login", response_model=TokenResponse)
async def google_login(payload: dict, request: Request):
    import re
    from google.oauth2 import id_token as google_id_token
    from google.auth.transport import requests as google_requests

    if not settings.google_client_id:
        raise HTTPException(status_code=404, detail="Google sign-in is not enabled.")
    credential = payload.get("credential") or ""
    try:
        info = google_id_token.verify_oauth2_token(credential, google_requests.Request(), settings.google_client_id)
    except Exception:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified.")
    if not info.get("email_verified"):
        raise HTTPException(status_code=401, detail="Google account email is not verified.")

    email = (info.get("email") or "").strip().lower()
    admin = await admins_collection.find_one({"email": {"$regex": f"^{re.escape(email)}$", "$options": "i"}})
    if not admin:
        raise HTTPException(status_code=401, detail="No RMS account is linked to this Google account.")
    if admin.get("status") not in ("ACTIVE", "Active"):
        raise HTTPException(status_code=403, detail="Admin is not active")

    store = _store_info(admin)
    if not store["tenant_id"]:
        raise HTTPException(status_code=403, detail="Admin has no tenant assigned. Contact your Super Admin.")

    counter = _is_counter_account(admin, store["scope"])
    expires_minutes = max(COUNTER_SESSION_MINUTES, int(settings.access_token_expire_minutes)) if counter else int(settings.access_token_expire_minutes)
    session_id = await start_session(request, str(admin["_id"]), store["tenant_id"], expires_minutes)
    token = create_access_token(
        str(admin["_id"]),
        admin.get("department", ""),
        role="ADMIN",
        extra={
            "tenant_id": store["tenant_id"], "store_id": store["store_id"], "store_name": store["store_name"],
            "store_type": store["store_type"], "scope": store["scope"], "sid": session_id,
        },
        expires_minutes=expires_minutes,
    )
    managed: List[str] = admin.get("managedDepartments", [admin["department"]] if admin.get("department") else [])
    redirect_info = get_redirect_for_departments(managed)

    await admins_collection.update_one({"_id": admin["_id"]}, {"$set": {"last_login": datetime.utcnow()}})
    await log_activity(
        admin.get("name") or admin.get("email", ""),
        f"Logged in with Google ({admin.get('department', '') or store['scope']})",
        type="info",
        tenant_id=store["tenant_id"],
        tenant_name=store["store_name"],
        actor_email=admin.get("email"),
        actor_role=admin.get("department") or "Retailer Admin",
    )
    return {
        "access_token": token,
        "role": "ADMIN",
        "department": admin.get("department"),
        "account_type": admin.get("account_type", "department_retailer"),
        "name": admin.get("name", ""),
        **({"idle_timeout_minutes": COUNTER_IDLE_MINUTES} if counter else {}),
        **store,
        **redirect_info,
    }


# ─── 3. /admin/me ─────────────────────────────────────────────────────────────
@router.get("/me")
async def get_admin_me(authorization: str = Header(None)):
    """
    Returns current admin's profile including updated managedDepartments.
    Used by DepartmentSelector to get fresh dept list after SuperAdmin edits.
    """
    from fastapi import Header
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token missing")

    token = authorization.split(" ")[1]
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm])
        user_id = payload.get("sub")
    except:
        raise HTTPException(status_code=401, detail="Invalid token")

    # -- STAFF tokens: DepartmentRouteGuard.jsx calls this on every
    # protected route to confirm department access, same as it does for a
    # full admin. A staff login lives in staff_users_collection, not
    # admins_collection -- without this branch, every department route
    # 404s for a staff login (clearAuthData() wipes the token, kicking
    # them back to /admin/login) the instant they land on it.
    if payload.get("role") == "STAFF":
        staff = await staff_users_collection.find_one({"_id": ObjectId(user_id)})
        if not staff:
            raise HTTPException(status_code=404, detail="Staff login not found")
        department = staff.get("department", "")
        secondary_department = staff.get("secondary_department", "")
        return {
            "id":                 str(staff["_id"]),
            "name":               staff.get("name", ""),
            "email":              "",
            "department":         department,
            "managedDepartments": [d for d in (department, secondary_department) if d],
            "permissions":        staff.get("permissions", []),
            "store_id":           staff.get("store_id"),
            "store_name":         staff.get("store_name"),
            "store_type":         staff.get("store_type"),
            # ⚠️ FIXED: hardcoded regardless of the staff doc's own scope --
            # same bug as staff_login's token claim and StaffLogin.jsx's
            # localStorage write (both already fixed); this is the third
            # copy of the same mistake, for an HQ-scoped staff login.
            "scope":              staff.get("scope", "store"),
            "account_type":       "department_retailer",
        }

    admin = await admins_collection.find_one({"_id": ObjectId(user_id)})
    if not admin:
        raise HTTPException(status_code=404, detail="Admin not found")

    return {
        "id":                 str(admin["_id"]),
        "name":               admin.get("name", ""),
        "email":              admin.get("email", ""),
        "department":         admin.get("department"),
        "managedDepartments": admin.get("managedDepartments", [admin.get("department")] if admin.get("department") else []),
        "permissions":        admin.get("permissions", []),
        "store_id":           admin.get("store_id"),
        "store_name":         admin.get("store_name"),
        "store_type":         admin.get("store_type"),
        "scope":              _store_info(admin)["scope"],
        "account_type":       admin.get("account_type", "department_retailer"),
    }


@router.post("/logout")
async def logout(authorization: str = Header(None)):
    """
    JWTs here are still stateless for auth purposes, but the active_sessions
    doc created at login is real server-side state — this is what deletes
    it, so the session disappears from the account's "active sessions" list
    the moment this device logs out (not just when it naturally expires).
    Also records the logout in the activity log; resolves whichever actor
    type the token belongs to (admin/vendor/super admin) best-effort and
    always returns 200, even with a missing or expired token, so the
    frontend's logout flow never has to handle a failure here.
    """
    actor = "Unknown user"
    role_label = ""
    actor_email = None
    tenant_id = None
    tenant_name = None
    if authorization and authorization.startswith("Bearer "):
        try:
            payload = jwt.decode(authorization.split(" ", 1)[1], settings.secret_key, algorithms=[settings.jwt_algorithm])
            if payload.get("vendor_id") and ObjectId.is_valid(str(payload["vendor_id"])):
                vendor = await vendors_collection.find_one(
                    {"_id": ObjectId(str(payload["vendor_id"]))}, {"name": 1, "vendor_name": 1, "email": 1}
                )
                if vendor:
                    actor = vendor.get("name") or vendor.get("vendor_name") or vendor.get("email") or actor
                    actor_email = vendor.get("email")
                role_label = "Vendor"
            elif payload.get("role") == "super_admin" and payload.get("sub") and ObjectId.is_valid(str(payload["sub"])):
                admin = await admins_collection.find_one({"_id": ObjectId(str(payload["sub"]))}, {"name": 1, "email": 1})
                if admin:
                    actor = admin.get("name") or admin.get("email") or actor
                    actor_email = admin.get("email")
                role_label = "Super Admin"
            elif payload.get("role") in ("ADMIN", "admin") and payload.get("sub") and ObjectId.is_valid(str(payload["sub"])):
                admin = await admins_collection.find_one({"_id": ObjectId(str(payload["sub"]))}, {"name": 1, "email": 1, "department": 1})
                if admin:
                    actor = admin.get("name") or admin.get("email") or actor
                    actor_email = admin.get("email")
                    role_label = admin.get("department", "")
        except JWTError:
            pass

    if "payload" in locals():
        tenant_id = payload.get("tenant_id")
        tenant_name = payload.get("store_name")
        actor_email = actor_email or payload.get("email")
        if payload.get("sid"):
            await active_sessions_collection.delete_one({"session_id": payload["sid"]})
    await log_activity(
        actor, f"Logged out{f' ({role_label})' if role_label else ''}", type="info",
        tenant_id=tenant_id, tenant_name=tenant_name, actor_email=actor_email,
        actor_role=role_label or None,
    )
    return {"ok": True}


@router.get("/sessions")
async def list_my_sessions(authorization: str = Header(None)):
    """Lists every device currently logged into THIS admin's account, so
    they can spot a login they don't recognize. Current device is tagged
    via the 'sid' claim on the token making this request."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token missing")
    try:
        payload = jwt.decode(authorization.split(" ", 1)[1], settings.secret_key, algorithms=[settings.jwt_algorithm])
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")

    admin_id = payload.get("sub")
    current_sid = payload.get("sid")
    if not admin_id:
        raise HTTPException(status_code=401, detail="Invalid token")

    sessions = []
    async for doc in active_sessions_collection.find({"admin_id": str(admin_id)}).sort("last_seen_at", -1):
        sessions.append({
            "session_id":   doc["session_id"],
            "device":       doc.get("device", "Unknown device"),
            "ip":           doc.get("ip", ""),
            "login_at":     doc.get("login_at"),
            "last_seen_at": doc.get("last_seen_at"),
            "is_current":   doc["session_id"] == current_sid,
        })
    return {"sessions": sessions}


@router.delete("/sessions/{session_id}")
async def revoke_my_session(session_id: str, authorization: str = Header(None)):
    """Remote log-out — removes one of THIS admin's own sessions. The
    device holding that token gets rejected on its next request (see
    deps.get_tenant's session_is_active check)."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token missing")
    try:
        payload = jwt.decode(authorization.split(" ", 1)[1], settings.secret_key, algorithms=[settings.jwt_algorithm])
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")

    admin_id = payload.get("sub")
    if not admin_id:
        raise HTTPException(status_code=401, detail="Invalid token")

    result = await active_sessions_collection.delete_one({"session_id": session_id, "admin_id": str(admin_id)})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Session not found.")
    return {"message": "Session signed out."}


@router.get("/superadmin/me")
async def get_superadmin_me(current_admin: CurrentAdmin = Depends(get_current_superadmin)):
    return {
        "id":    str(current_admin["_id"]),
        "name":  current_admin["name"],
        "email": current_admin["email"],
        "role":  "super_admin",
    }


# ─── 4. Forgot Password ───────────────────────────────────────────────────────

class ForgotPasswordRequest(BaseModel):
    email: EmailStr


@router.post("/forgot-password")
@limiter.limit("5/minute")
async def forgot_password(request: Request, req: ForgotPasswordRequest):
    user = await admins_collection.find_one({"email": req.email})
    if user:
        department = user.get("department")
        if department == "Administrator":
            await admins_collection.update_one(
                {"email": req.email},
                {"$set": {"reset_requested": True, "reset_approved": False, "reset_requested_at": datetime.utcnow()}},
            )
            return {"message": "Request sent to Super Admin for approval"}

        token = create_reset_token(str(user["_id"]), account_type="admin")
        await admins_collection.update_one({"_id": user["_id"]}, {"$set": {"reset_token": token}})

        reset_link = f"{settings.frontend_base_url}/reset-password?token={token}"
        try:
            await send_reset_password_email(
                email=req.email, name=user.get("name", "User"), link=reset_link,
                role="admin",
                account_type=user.get("account_type", "department_retailer"),
                store_name=user.get("store_name", ""),
            )
        except Exception as e:
            print("❌ EMAIL ERROR:", str(e))

        print("RESET LINK:", reset_link)
        return {"message": "Password reset link sent to email"}

    # Not an admin/retailer-side account — try vendors, a separate identity
    # collection (see vendor_routes.py). Same token shape, tagged
    # account_type="vendor" so /reset-password knows which collection to
    # write the new password into.
    vendor = await vendors_collection.find_one({"email": req.email})
    if vendor:
        token = create_reset_token(str(vendor["_id"]), account_type="vendor")
        await vendors_collection.update_one({"_id": vendor["_id"]}, {"$set": {"reset_token": token}})

        reset_link = f"{settings.frontend_base_url}/reset-password?token={token}"
        try:
            await send_reset_password_email(
                email=req.email, name=vendor.get("name") or vendor.get("vendor_name") or "Vendor", link=reset_link,
                role="vendor",
            )
        except Exception as e:
            print("❌ EMAIL ERROR:", str(e))

        print("RESET LINK:", reset_link)
        return {"message": "Password reset link sent to email"}

    raise HTTPException(status_code=404, detail="User not found")


# ─── 5. Reset Password ────────────────────────────────────────────────────────

class ResetPasswordRequest(BaseModel):
    token:        str
    new_password: str


@router.post("/reset-password")
@limiter.limit("10/minute")
async def reset_password(request: Request, req: ResetPasswordRequest):
    try:
        payload = decode_reset_token(req.token)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid or expired token")

    if payload.get("type") != "password_reset":
        raise HTTPException(status_code=400, detail="Invalid token")

    user_id = payload.get("sub")
    account_type = payload.get("account_type", "admin")

    if account_type == "vendor":
        vendor = await vendors_collection.find_one({"_id": ObjectId(user_id)})
        if not vendor:
            raise HTTPException(status_code=404, detail="User not found")
        if vendor.get("reset_token") != req.token:
            raise HTTPException(status_code=403, detail="Token already used or invalid")

        hashed = hash_password(req.new_password)
        await vendors_collection.update_one(
            {"_id": ObjectId(user_id)},
            {
                "$set":   {"password": hashed, "updated_at": datetime.utcnow()},
                "$unset": {"reset_token": ""},
            },
        )
        try:
            await send_password_changed_email(vendor.get("email"), vendor.get("name") or vendor.get("vendor_name") or "Vendor")
        except Exception as e:
            print("❌ EMAIL ERROR:", str(e))
        return {"message": "Password reset successful"}

    user = await admins_collection.find_one({"_id": ObjectId(user_id)})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.get("reset_token") != req.token:
        raise HTTPException(status_code=403, detail="Token already used or invalid")

    if user.get("department") == "Administrator":
        if not user.get("reset_approved"):
            raise HTTPException(status_code=403, detail="Waiting for approval")

    hashed = hash_password(req.new_password)
    await admins_collection.update_one(
        {"_id": ObjectId(user_id)},
        {
            "$set":   {"hashed_password": hashed, "updated_at": datetime.utcnow()},
            "$unset": {"reset_token": "", "reset_requested": "", "reset_approved": "", "reset_requested_at": ""},
        },
    )
    try:
        await send_password_changed_email(user.get("email"), user.get("name") or "there")
    except Exception as e:
        print("❌ EMAIL ERROR:", str(e))
    return {"message": "Password reset successful"}
