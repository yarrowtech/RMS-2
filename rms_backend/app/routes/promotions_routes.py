"""Automatic promotional pricing rules -- BOGO / Buy X Get Y, bundle/combo
pricing, and bill-level minimum-purchase / tiered discounts.

Distinct from products.py's per-barcode Discount Manager (a flat manual
%/amount markdown on one item) and from CashierPOS's "Promotion type"
dropdown (a free-text label on a manually-entered discount, no
calculation). This is the only place in RMS that actually computes a
promotional discount automatically from cart contents.

Management (create/edit/delete rules) is HQ-scoped by default -- plus an
optional per-admin exception: a store admin HQ has explicitly granted the
"promotions_manager" permission to can also manage these rules. This is a
SEPARATE permission from Discount Manager's own "discount_manager" -- HQ
can grant one, both, or neither to a given admin. Since this tool is
tenant-wide (a rule applies at every store in the tenant, not just the
admin's own store), granting it is deliberately a per-admin HQ decision,
not a department-wide unlock -- see deps.get_hq_or_promotions_manager_tenant.
The /active and /evaluate endpoints are read-only and open to any
authenticated store context (HQ or store token) since Cashier POS runs on
a store-scoped login.
"""

from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional
from datetime import datetime
from bson import ObjectId

from .deps import get_hq_or_promotions_manager_tenant
from .store_helper import get_store_context
from ..db import promotions_collection
from ..discount_utils import _parse_dt

router = APIRouter(prefix="/api/promotions", tags=["Promotions"])

RULE_TYPES = {"bogo", "buy_x_get_y", "bundle", "min_purchase", "tiered"}
PRICE_BASES = {"mrp", "selling_price"}


async def _require_tenant_context(authorization: Optional[str] = Header(None)) -> dict:
    """Either an HQ or a store-scoped token works -- Cashier POS (store
    token) needs to read active rules to apply them; HQ needs both read and
    write access to manage them."""
    ctx = await get_store_context(authorization)
    if not ctx.get("tenant_id"):
        raise HTTPException(status_code=401, detail="Valid tenant authentication is required.")
    return ctx


class PromotionTier(BaseModel):
    min_amount: float = 0.0
    discount_type: str = "percent"   # "percent" | "flat"
    discount_value: float = 0.0


class PromotionPayload(BaseModel):
    name: str
    rule_type: str
    enabled: bool = True
    starts_at: str = ""
    ends_at: str = ""

    # bogo / buy_x_get_y scope -- an explicit barcode list, AND/OR a set of
    # taxonomy/category filters (same contains-match + category1..6 model
    # Discount Manager's bulk rules use -- see discount_rules_routes.py).
    # Barcodes are matched as their own alternative (so an old rule that
    # only ever set barcodes keeps working exactly as before); when one or
    # more of the filters below is set, an item must satisfy ALL of them
    # (division AND brand AND price range AND ..., not just any one).
    barcodes: List[str] = Field(default_factory=list)
    division_match: str = ""
    section_match: str = ""
    department_match: str = ""
    brand_match: str = ""   # falls back to category2 at evaluation time, same as Discount Manager
    category1_match: str = ""
    category3_match: str = ""
    category4_match: str = ""
    category5_match: str = ""
    category6_match: str = ""
    created_from: str = ""
    created_to: str = ""
    price_basis: str = "mrp"   # "mrp" | "selling_price"
    price_from: Optional[float] = None
    price_to: Optional[float] = None
    buy_qty: int = 1
    get_qty: int = 1
    get_discount_pct: float = 100.0   # 100 = free

    # bundle
    bundle_barcodes: List[str] = Field(default_factory=list)
    bundle_price: float = 0.0

    # min_purchase / tiered -- min_purchase is just a single-tier list
    tiers: List[PromotionTier] = Field(default_factory=list)


def _public(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]), "name": doc.get("name", ""), "rule_type": doc.get("rule_type", ""),
        "enabled": bool(doc.get("enabled")), "starts_at": doc.get("starts_at", ""), "ends_at": doc.get("ends_at", ""),
        "barcodes": doc.get("barcodes", []), "division_match": doc.get("division_match", ""),
        "department_match": doc.get("department_match", ""),
        "section_match": doc.get("section_match", ""), "brand_match": doc.get("brand_match", ""),
        **{f"category{i}_match": doc.get(f"category{i}_match", "") for i in (1, 3, 4, 5, 6)},
        "created_from": doc.get("created_from", ""), "created_to": doc.get("created_to", ""),
        "price_basis": doc.get("price_basis", "mrp"), "price_from": doc.get("price_from"), "price_to": doc.get("price_to"),
        "buy_qty": doc.get("buy_qty", 1), "get_qty": doc.get("get_qty", 1),
        "get_discount_pct": doc.get("get_discount_pct", 100.0),
        "bundle_barcodes": doc.get("bundle_barcodes", []), "bundle_price": doc.get("bundle_price", 0.0),
        "tiers": doc.get("tiers", []),
        "created_at": doc.get("created_at"), "updated_at": doc.get("updated_at"),
        "created_by_scope": doc.get("created_by_scope", ""),
    }


def _validate_payload(payload: PromotionPayload) -> None:
    if payload.rule_type not in RULE_TYPES:
        raise HTTPException(status_code=400, detail=f"rule_type must be one of {sorted(RULE_TYPES)}.")
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Name is required.")
    if payload.price_basis not in PRICE_BASES:
        raise HTTPException(status_code=400, detail=f"price_basis must be one of {sorted(PRICE_BASES)}.")
    if payload.rule_type in ("bogo", "buy_x_get_y"):
        has_filter = any([
            payload.division_match, payload.section_match, payload.department_match, payload.brand_match,
            payload.category1_match, payload.category3_match, payload.category4_match,
            payload.category5_match, payload.category6_match,
            payload.created_from, payload.created_to, payload.price_from is not None, payload.price_to is not None,
        ])
        if not payload.barcodes and not has_filter:
            raise HTTPException(status_code=400, detail="Specify barcodes, or at least one filter (division/section/department/brand/category/price/date), for this rule to apply to.")
        if payload.buy_qty < 1 or payload.get_qty < 1:
            raise HTTPException(status_code=400, detail="Buy quantity and get quantity must be at least 1.")
    if payload.rule_type == "bundle":
        if len(payload.bundle_barcodes) < 2:
            raise HTTPException(status_code=400, detail="A bundle needs at least 2 barcodes.")
        if payload.bundle_price <= 0:
            raise HTTPException(status_code=400, detail="Bundle price must be greater than 0.")
    if payload.rule_type in ("min_purchase", "tiered"):
        if not payload.tiers:
            raise HTTPException(status_code=400, detail="At least one tier (minimum amount + discount) is required.")
        for t in payload.tiers:
            if t.discount_type not in ("percent", "flat"):
                raise HTTPException(status_code=400, detail="Tier discount_type must be 'percent' or 'flat'.")


@router.get("")
async def list_promotions(ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    docs = [d async for d in promotions_collection.find({"tenant_id": ctx["tenant_id"]}).sort("created_at", -1)]
    return {"data": [_public(d) for d in docs]}


@router.post("", status_code=201)
async def create_promotion(payload: PromotionPayload, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    _validate_payload(payload)
    now = datetime.utcnow()
    doc = {
        **payload.dict(exclude={"tiers"}),
        "tiers": [t.dict() for t in payload.tiers],
        "tenant_id": ctx["tenant_id"], "created_at": now, "updated_at": now,
        "created_by": ctx.get("admin_id"), "created_by_scope": ctx.get("scope"),
    }
    result = await promotions_collection.insert_one(doc)
    doc["_id"] = result.inserted_id
    return {"status": "success", "data": _public(doc)}


@router.patch("/{promo_id}")
async def update_promotion(promo_id: str, payload: PromotionPayload, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    _validate_payload(payload)
    try:
        oid = ObjectId(promo_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid promotion ID.")
    update = {
        **payload.dict(exclude={"tiers"}), "tiers": [t.dict() for t in payload.tiers],
        "updated_at": datetime.utcnow(), "updated_by": ctx.get("admin_id"), "updated_by_scope": ctx.get("scope"),
    }
    result = await promotions_collection.update_one({"_id": oid, "tenant_id": ctx["tenant_id"]}, {"$set": update})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Promotion not found.")
    doc = await promotions_collection.find_one({"_id": oid})
    return {"status": "success", "data": _public(doc)}


@router.delete("/{promo_id}")
async def delete_promotion(promo_id: str, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    try:
        oid = ObjectId(promo_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid promotion ID.")
    result = await promotions_collection.delete_one({"_id": oid, "tenant_id": ctx["tenant_id"]})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Promotion not found.")
    return {"status": "success", "deleted": True}


def _within_window(doc: dict, now: datetime) -> bool:
    starts_at, ends_at = doc.get("starts_at") or "", doc.get("ends_at") or ""
    if starts_at:
        try:
            if now < datetime.fromisoformat(starts_at):
                return False
        except ValueError:
            pass
    if ends_at:
        try:
            if now > datetime.fromisoformat(ends_at):
                return False
        except ValueError:
            pass
    return True


@router.get("/active")
async def list_active_promotions(ctx: Dict[str, Any] = Depends(_require_tenant_context)):
    """Everything Cashier POS needs to evaluate promotions client-side
    against the current cart, mirroring how it already reads per-barcode
    discount_enabled flags off the product/variant payload."""
    now = datetime.utcnow()
    docs = [
        d async for d in promotions_collection.find({"tenant_id": ctx["tenant_id"], "enabled": True})
    ]
    return {"data": [_public(d) for d in docs if _within_window(d, now)]}


class EvaluateItem(BaseModel):
    barcode: str
    qty: float
    price: float
    mrp: float = 0.0
    department: str = ""
    section: str = ""
    division: str = ""
    brand: str = ""
    category1: str = ""
    category3: str = ""
    category4: str = ""
    category5: str = ""
    category6: str = ""
    created_at: str = ""


class EvaluatePayload(BaseModel):
    items: List[EvaluateItem]
    subtotal: float = 0.0


def _item_matches_filters(it: dict, p: dict) -> bool:
    """True only when at least one taxonomy/price/date filter is set on the
    promotion AND the item satisfies every one of them (AND, not OR) --
    same contains-match + category1..6 model as discount_rules_routes.py's
    _matches, kept separate since promotions also has an independent
    barcodes-list alternative evaluate_promotions already OR's this with."""
    def contains(field: str, needle: str) -> bool:
        needle = (needle or "").strip().lower()
        if not needle:
            return None   # not set -- doesn't count toward has_filter either
        return needle in (it.get(field) or "").lower()

    checks = [
        contains("division", p.get("division_match", "")),
        contains("section", p.get("section_match", "")),
        contains("department", p.get("department_match", "")),
        contains("brand", p.get("brand_match", "")),
    ]
    for i in (1, 3, 4, 5, 6):
        checks.append(contains(f"category{i}", p.get(f"category{i}_match", "")))

    created_from, created_to = _parse_dt(p.get("created_from")), _parse_dt(p.get("created_to"))
    if created_from or created_to:
        created_at = _parse_dt(it.get("created_at"))
        if not created_at:
            checks.append(False)
        else:
            if created_from and created_at < created_from:
                checks.append(False)
            if created_to and created_at > created_to.replace(hour=23, minute=59, second=59):
                checks.append(False)

    price_from, price_to = p.get("price_from"), p.get("price_to")
    if price_from is not None or price_to is not None:
        price = float(it.get(p.get("price_basis") or "mrp") or 0)
        if price_from is not None and price < price_from:
            checks.append(False)
        if price_to is not None and price > price_to:
            checks.append(False)

    set_checks = [c for c in checks if c is not None]
    if not set_checks:
        return False
    return all(set_checks)


def evaluate_promotions(promos: List[dict], items: List[dict], subtotal: float) -> dict:
    """Server-authoritative version of the same matching logic the POS
    frontend runs for live preview -- used at bill-save time so the final
    discount actually charged can't be tampered with client-side, the same
    way bill math already gets re-derived for exchange notes above."""
    applied = []
    total_discount = 0.0

    for p in promos:
        rtype = p.get("rule_type")
        if rtype in ("bogo", "buy_x_get_y"):
            barcodes = set(p.get("barcodes") or [])
            matching_qty = 0.0
            matching_value = 0.0
            for it in items:
                if (barcodes and it["barcode"] in barcodes) or _item_matches_filters(it, p):
                    matching_qty += it["qty"]
                    matching_value += it["qty"] * it["price"]
            if matching_qty <= 0:
                continue
            avg_price = matching_value / matching_qty if matching_qty else 0.0
            buy_qty, get_qty = max(1, p.get("buy_qty", 1)), max(1, p.get("get_qty", 1))
            set_size = buy_qty + get_qty
            num_sets = int(matching_qty // set_size)
            if num_sets <= 0:
                continue
            discount_units = num_sets * get_qty
            discount_amount = round(discount_units * avg_price * (p.get("get_discount_pct", 100.0) / 100.0), 2)
            if discount_amount > 0:
                applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": discount_amount})
                total_discount += discount_amount

        elif rtype == "bundle":
            bundle_barcodes = p.get("bundle_barcodes") or []
            if not bundle_barcodes:
                continue
            qty_by_barcode = {it["barcode"]: it["qty"] for it in items}
            price_by_barcode = {it["barcode"]: it["price"] for it in items}
            if not all(bc in qty_by_barcode and qty_by_barcode[bc] > 0 for bc in bundle_barcodes):
                continue
            complete_sets = int(min(qty_by_barcode[bc] for bc in bundle_barcodes))
            if complete_sets <= 0:
                continue
            normal_total = sum(price_by_barcode[bc] for bc in bundle_barcodes) * complete_sets
            bundle_total = p.get("bundle_price", 0.0) * complete_sets
            discount_amount = round(max(0.0, normal_total - bundle_total), 2)
            if discount_amount > 0:
                applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": discount_amount})
                total_discount += discount_amount

        elif rtype in ("min_purchase", "tiered"):
            tiers = sorted((p.get("tiers") or []), key=lambda t: t.get("min_amount", 0), reverse=True)
            effective_subtotal = subtotal - total_discount
            best_tier = next((t for t in tiers if effective_subtotal >= t.get("min_amount", 0)), None)
            if not best_tier:
                continue
            if best_tier.get("discount_type") == "flat":
                discount_amount = round(min(best_tier.get("discount_value", 0.0), effective_subtotal), 2)
            else:
                discount_amount = round(effective_subtotal * best_tier.get("discount_value", 0.0) / 100.0, 2)
            if discount_amount > 0:
                applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": discount_amount})
                total_discount += discount_amount

    return {"applied": applied, "total_discount": round(total_discount, 2)}


@router.post("/evaluate")
async def evaluate_promotions_endpoint(payload: EvaluatePayload, ctx: Dict[str, Any] = Depends(_require_tenant_context)):
    now = datetime.utcnow()
    promos = [
        d async for d in promotions_collection.find({"tenant_id": ctx["tenant_id"], "enabled": True})
    ]
    active = [p for p in promos if _within_window(p, now)]
    items = [i.dict() for i in payload.items]
    result = evaluate_promotions(active, items, payload.subtotal)
    return {"status": "success", **result}
