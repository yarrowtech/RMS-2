"""Customer loyalty -- three things, deliberately kept separate:

1. Settings (per tenant): the earn rate (points earned per rupee of a
   paid bill) and the redeem rate (rupee value of one point when spent at
   billing). HQ-only to change; readable by anyone with a tenant token so
   Cashier POS can show "earns X points" / "1 point = Rs Y" without a
   second round trip.
2. A customer_loyalty doc per (tenant_id, mobile) -- the VIP flag (a
   simple manual tag any cashier can set, no points math) and the points
   balance (earned automatically on every paid bill, spent by redeeming at
   billing time -- see cashier_routes.py's save_bill, which calls
   earn_points/redeem_points below as part of the same bill-save request,
   not a separate endpoint, so a balance update can never happen without
   the bill it belongs to actually being saved).
3. bill_count -- not stored here at all. Computed on read from
   sales_collection, the same source of truth customer_crm_routes.py's
   own repeat-customer stat already uses, so the two can never disagree.

Both "VIP" and "repeat customer" promotion types (promotions_routes.py)
read this module's get_customer_loyalty_context() to decide whether a
bill qualifies -- loyalty data lives here once, promotions only consume
it.
"""
from datetime import datetime
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..db import customer_loyalty_collection, loyalty_settings_collection, sales_collection
from .deps import get_hq_tenant, get_any_tenant

router = APIRouter(prefix="/api/loyalty", tags=["Loyalty"])

DEFAULT_SETTINGS = {
    "enabled": True,
    # "Earn 1 point for every Rs 100 paid" -- 0 disables earning entirely.
    "earn_rupees_per_point": 100.0,
    # "Each point is worth Rs 1 when redeemed" -- 0 disables redemption.
    "redeem_rupees_per_point": 1.0,
}


class LoyaltySettingsPayload(BaseModel):
    enabled: bool = True
    earn_rupees_per_point: float = 100.0
    redeem_rupees_per_point: float = 1.0


def _clean_mobile(mobile: str) -> str:
    return "".join(ch for ch in str(mobile or "") if ch.isdigit())


async def get_loyalty_settings(tenant_id: str) -> Dict[str, Any]:
    doc = await loyalty_settings_collection.find_one({"tenant_id": tenant_id})
    if not doc:
        return {**DEFAULT_SETTINGS, "tenant_id": tenant_id}
    return {**DEFAULT_SETTINGS, **{k: doc.get(k) for k in DEFAULT_SETTINGS if k in doc}}


@router.get("/settings")
async def read_settings(ctx: Dict[str, Any] = Depends(get_any_tenant)):
    return {"data": await get_loyalty_settings(ctx["tenant_id"])}


@router.put("/settings")
async def write_settings(payload: LoyaltySettingsPayload, ctx: Dict[str, Any] = Depends(get_hq_tenant)):
    if payload.earn_rupees_per_point < 0 or payload.redeem_rupees_per_point < 0:
        raise HTTPException(status_code=400, detail="Rates cannot be negative.")
    now = datetime.utcnow()
    await loyalty_settings_collection.update_one(
        {"tenant_id": ctx["tenant_id"]},
        {"$set": {**payload.dict(), "tenant_id": ctx["tenant_id"], "updated_at": now}},
        upsert=True,
    )
    return {"data": await get_loyalty_settings(ctx["tenant_id"])}


async def get_customer_loyalty_context(tenant_id: str, mobile: str) -> Dict[str, Any]:
    """Everything a promotion rule or the POS screen needs about one
    customer -- used by both the read endpoint below and
    promotions_routes.evaluate_promotions (so "is this customer VIP / how
    many times have they billed here" is answered identically in both
    places)."""
    mobile = _clean_mobile(mobile)
    if not mobile:
        return {"mobile": "", "is_vip": False, "points_balance": 0.0, "bill_count": 0}
    doc = await customer_loyalty_collection.find_one({"tenant_id": tenant_id, "mobile": mobile})
    bill_count = await sales_collection.count_documents(
        {"tenant_id": tenant_id, "mobile": mobile, "is_return": {"$ne": True}}
    )
    return {
        "mobile": mobile,
        "is_vip": bool((doc or {}).get("is_vip")),
        "points_balance": float((doc or {}).get("points_balance") or 0),
        "bill_count": bill_count,
    }


@router.get("/customer/{mobile}")
async def read_customer_loyalty(mobile: str, ctx: Dict[str, Any] = Depends(get_any_tenant)):
    return {"data": await get_customer_loyalty_context(ctx["tenant_id"], mobile)}


class VipPayload(BaseModel):
    is_vip: bool


@router.put("/customer/{mobile}/vip")
async def set_customer_vip(mobile: str, payload: VipPayload, ctx: Dict[str, Any] = Depends(get_any_tenant)):
    """Any authenticated POS/admin login can tag a customer VIP -- same
    trust level as entering their name/mobile on a bill today. A tenant
    that wants this gated tighter (e.g. manager-only) can be revisited
    once this is in use; not adding an unrequested approval step now."""
    mobile = _clean_mobile(mobile)
    if not mobile:
        raise HTTPException(status_code=400, detail="A valid mobile number is required.")
    await customer_loyalty_collection.update_one(
        {"tenant_id": ctx["tenant_id"], "mobile": mobile},
        {"$set": {"is_vip": payload.is_vip, "updated_at": datetime.utcnow()},
         "$setOnInsert": {"points_balance": 0.0}},
        upsert=True,
    )
    return {"data": await get_customer_loyalty_context(ctx["tenant_id"], mobile)}


async def redeem_points(tenant_id: str, mobile: str, points: float) -> None:
    """Deduct `points` from the customer's balance. Caller
    (cashier_routes.save_bill) is responsible for validating points <=
    balance and the rupee value <= what's left of the bill BEFORE calling
    this -- this just performs the deduction once a bill is confirmed
    saved, atomically via $inc so two concurrent bills for the same
    customer can't both read-then-write a stale balance."""
    mobile = _clean_mobile(mobile)
    if not mobile or points <= 0:
        return
    await customer_loyalty_collection.update_one(
        {"tenant_id": tenant_id, "mobile": mobile},
        {"$inc": {"points_balance": -abs(points)}, "$set": {"updated_at": datetime.utcnow()}},
        upsert=True,
    )


async def earn_points(tenant_id: str, mobile: str, net_payable: float, settings: Optional[Dict[str, Any]] = None) -> float:
    """Credits points for a just-saved bill, floor-rounded (no fractional
    points) -- returns how many were actually credited (0 if disabled, or
    the bill was too small to earn even 1). settings can be passed in by
    the caller to avoid a second DB read when it already fetched them for
    the same bill (e.g. to decide redemption eligibility)."""
    mobile = _clean_mobile(mobile)
    if not mobile:
        return 0.0
    settings = settings or await get_loyalty_settings(tenant_id)
    if not settings.get("enabled") or not settings.get("earn_rupees_per_point"):
        return 0.0
    points = float(int(net_payable / settings["earn_rupees_per_point"]))
    if points <= 0:
        return 0.0
    await customer_loyalty_collection.update_one(
        {"tenant_id": tenant_id, "mobile": mobile},
        {"$inc": {"points_balance": points}, "$set": {"updated_at": datetime.utcnow()}},
        upsert=True,
    )
    return points
