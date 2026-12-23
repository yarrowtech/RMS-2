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

import re

from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional
from datetime import datetime
from bson import ObjectId

from .deps import get_hq_or_promotions_manager_tenant
from .store_helper import get_store_context
from ..db import promotions_collection, stores_collection
from ..discount_utils import _parse_dt
from .loyalty_routes import get_customer_loyalty_context

router = APIRouter(prefix="/api/promotions", tags=["Promotions"])

RULE_TYPES = {"bogo", "buy_x_get_y", "bundle", "quantity_tiers", "fixed_price", "min_purchase", "tiered", "vip_discount", "repeat_customer"}
# Rules that target specific cart items (by barcode and/or taxonomy
# filter), as opposed to the rules below that apply to the bill/customer
# as a whole -- this split drives evaluate_promotions()'s overlap handling
# (see its docstring).
ITEM_SCOPED_RULE_TYPES = {"bogo", "buy_x_get_y", "bundle", "quantity_tiers", "fixed_price"}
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


class QuantityTier(BaseModel):
    """quantity_tiers only -- e.g. {min_qty: 2, discount_type: 'percent',
    discount_value: 10} + {min_qty: 3, discount_value: 15} = "buy 2 of
    this item/group get 10% off, buy 3+ get 15% off" -- a per-item
    graduated quantity-break, as opposed to PromotionTier's min_amount
    which is a bill-subtotal threshold."""
    min_qty: int = 1
    discount_type: str = "percent"   # "percent" | "flat"
    discount_value: float = 0.0


class PromotionPayload(BaseModel):
    name: str
    rule_type: str
    enabled: bool = True
    starts_at: str = ""
    ends_at: str = ""

    # Empty = every store in the tenant (unchanged default behavior).
    # Non-empty = only those stores -- same store_ids pattern/UI as
    # Discount Rules (discount_rules_routes.py), resolved the same way via
    # _resolve_store_ids below.
    store_ids: List[str] = Field(default_factory=list)

    # bogo / buy_x_get_y scope -- an explicit barcode list, OR a set of
    # taxonomy/category filters (same contains-match + category1..6 model
    # Discount Manager's bulk rules use -- see discount_rules_routes.py).
    # A non-empty barcode list is authoritative -- it narrows scope to
    # exactly those items and the filters below are ignored (see
    # _item_in_promo_scope); the filters are only used as the matching
    # method when barcodes is left empty, in which case an item must
    # satisfy ALL of them (division AND brand AND price range AND ...,
    # not just any one).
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

    # fixed_price -- "any matching item rings up at this flat price"
    # (e.g. a "₹99 rack"), as opposed to bundle's "this SET of specific
    # items together costs X". Reuses the same barcodes/filters fields
    # above for scope. Multiple flat-price buckets (₹99, ₹299, ₹699 ...)
    # are multiple separate promotions, each scoped to its own items.
    fixed_price: float = 0.0

    # min_purchase / tiered -- min_purchase is just a single-tier list
    tiers: List[PromotionTier] = Field(default_factory=list)

    # quantity_tiers -- reuses the same barcodes/filters fields above to
    # decide which cart items count toward the quantity, then picks the
    # highest min_qty tier the matching quantity qualifies for.
    qty_tiers: List[QuantityTier] = Field(default_factory=list)

    # vip_discount / repeat_customer -- bill-level, keyed off the
    # customer attached to the bill (loyalty_routes.get_customer_loyalty_context)
    # rather than cart contents. A flat % or amount off the bill, applied
    # only when the customer qualifies.
    discount_type: str = "percent"   # "percent" | "flat"
    discount_value: float = 0.0
    min_bill_count: int = 2   # repeat_customer only -- "this is their Nth+ visit"


def _public(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]), "name": doc.get("name", ""), "rule_type": doc.get("rule_type", ""),
        "enabled": bool(doc.get("enabled")), "starts_at": doc.get("starts_at", ""), "ends_at": doc.get("ends_at", ""),
        "store_ids": doc.get("store_ids", []),
        "barcodes": doc.get("barcodes", []), "division_match": doc.get("division_match", ""),
        "department_match": doc.get("department_match", ""),
        "section_match": doc.get("section_match", ""), "brand_match": doc.get("brand_match", ""),
        **{f"category{i}_match": doc.get(f"category{i}_match", "") for i in (1, 3, 4, 5, 6)},
        "created_from": doc.get("created_from", ""), "created_to": doc.get("created_to", ""),
        "price_basis": doc.get("price_basis", "mrp"), "price_from": doc.get("price_from"), "price_to": doc.get("price_to"),
        "buy_qty": doc.get("buy_qty", 1), "get_qty": doc.get("get_qty", 1),
        "get_discount_pct": doc.get("get_discount_pct", 100.0),
        "bundle_barcodes": doc.get("bundle_barcodes", []), "bundle_price": doc.get("bundle_price", 0.0),
        "fixed_price": doc.get("fixed_price", 0.0),
        "tiers": doc.get("tiers", []),
        "qty_tiers": doc.get("qty_tiers", []),
        "discount_type": doc.get("discount_type", "percent"), "discount_value": doc.get("discount_value", 0.0),
        "min_bill_count": doc.get("min_bill_count", 2),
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
    if payload.rule_type in ("bogo", "buy_x_get_y", "quantity_tiers", "fixed_price"):
        has_filter = any([
            payload.division_match, payload.section_match, payload.department_match, payload.brand_match,
            payload.category1_match, payload.category3_match, payload.category4_match,
            payload.category5_match, payload.category6_match,
            payload.created_from, payload.created_to, payload.price_from is not None, payload.price_to is not None,
        ])
        if not payload.barcodes and not has_filter:
            raise HTTPException(status_code=400, detail="Specify barcodes, or at least one filter (division/section/department/brand/category/price/date), for this rule to apply to.")
    if payload.rule_type in ("bogo", "buy_x_get_y"):
        if payload.buy_qty < 1 or payload.get_qty < 1:
            raise HTTPException(status_code=400, detail="Buy quantity and get quantity must be at least 1.")
    if payload.rule_type == "fixed_price":
        if payload.fixed_price <= 0:
            raise HTTPException(status_code=400, detail="Fixed price must be greater than 0.")
    if payload.rule_type == "quantity_tiers":
        if not payload.qty_tiers:
            raise HTTPException(status_code=400, detail="At least one quantity tier (min qty + discount) is required.")
        for t in payload.qty_tiers:
            if t.min_qty < 1:
                raise HTTPException(status_code=400, detail="Each tier's minimum quantity must be at least 1.")
            if t.discount_type not in ("percent", "flat"):
                raise HTTPException(status_code=400, detail="Tier discount_type must be 'percent' or 'flat'.")
            if t.discount_value <= 0:
                raise HTTPException(status_code=400, detail="Each tier's discount value must be greater than 0.")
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
    if payload.rule_type in ("vip_discount", "repeat_customer"):
        if payload.discount_type not in ("percent", "flat"):
            raise HTTPException(status_code=400, detail="discount_type must be 'percent' or 'flat'.")
        if payload.discount_value <= 0:
            raise HTTPException(status_code=400, detail="discount_value must be greater than 0.")
        if payload.rule_type == "repeat_customer" and payload.min_bill_count < 1:
            raise HTTPException(status_code=400, detail="min_bill_count must be at least 1.")


async def _resolve_store_ids(tenant_id: str, store_ids: List[str]) -> List[str]:
    """Same validation discount_rules_routes.py's _resolve_store_ids does --
    every id must actually belong to a store in this tenant, so a typo'd
    or stale store id never silently makes a promotion apply nowhere."""
    store_ids = [s.strip() for s in store_ids if s.strip()]
    if not store_ids:
        return []
    valid_ids = {
        str(s["_id"]) async for s in stores_collection.find(
            {"tenant_id": tenant_id, "_id": {"$in": [ObjectId(s) for s in store_ids if ObjectId.is_valid(s)]}},
            {"_id": 1},
        )
    }
    unknown = [s for s in store_ids if s not in valid_ids]
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unknown store id(s) for this tenant: {', '.join(unknown)}")
    return store_ids


def _promo_applies_to_store(doc: dict, store_id: Optional[str]) -> bool:
    """Empty store_ids = every store in the tenant (default, unchanged
    behavior). An HQ-scoped evaluation (store_id is None, e.g. HQ's own
    preview tools) always sees every promotion regardless of targeting --
    there's no single store to filter against, same as how HQ already
    sees every Discount Rule."""
    store_ids = doc.get("store_ids") or []
    if not store_ids or not store_id:
        return True
    return store_id in store_ids


@router.get("")
async def list_promotions(ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    docs = [d async for d in promotions_collection.find({"tenant_id": ctx["tenant_id"]}).sort("created_at", -1)]
    return {"data": [_public(d) for d in docs]}


async def _create_promotion_doc(payload: PromotionPayload, tenant_id: str, ctx: Dict[str, Any]) -> dict:
    """Shared by the single-promotion POST endpoint and the bulk
    import-csv endpoint below, so a sheet row is created through the
    exact same validation + store-resolution + insert path as the manual
    form -- never a second, drifting copy of the same logic."""
    _validate_payload(payload)
    store_ids = await _resolve_store_ids(tenant_id, payload.store_ids)
    now = datetime.utcnow()
    doc = {
        **payload.dict(exclude={"tiers", "qty_tiers", "store_ids"}),
        "tiers": [t.dict() for t in payload.tiers],
        "qty_tiers": [t.dict() for t in payload.qty_tiers],
        "store_ids": store_ids,
        "tenant_id": tenant_id, "created_at": now, "updated_at": now,
        "created_by": ctx.get("admin_id"), "created_by_scope": ctx.get("scope"),
    }
    result = await promotions_collection.insert_one(doc)
    doc["_id"] = result.inserted_id
    return doc


@router.post("", status_code=201)
async def create_promotion(payload: PromotionPayload, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    doc = await _create_promotion_doc(payload, ctx["tenant_id"], ctx)
    return {"status": "success", "data": _public(doc)}


@router.patch("/{promo_id}")
async def update_promotion(promo_id: str, payload: PromotionPayload, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    _validate_payload(payload)
    try:
        oid = ObjectId(promo_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid promotion ID.")
    store_ids = await _resolve_store_ids(ctx["tenant_id"], payload.store_ids)
    update = {
        **payload.dict(exclude={"tiers", "qty_tiers", "store_ids"}),
        "tiers": [t.dict() for t in payload.tiers],
        "qty_tiers": [t.dict() for t in payload.qty_tiers],
        "store_ids": store_ids,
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
    return {"data": [_public(d) for d in docs if _within_window(d, now) and _promo_applies_to_store(d, ctx.get("store_id"))]}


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
    mobile: str = ""   # optional -- powers vip_discount / repeat_customer


def _item_matches_filters(it: dict, p: dict) -> bool:
    """True only when at least one taxonomy/price/date filter is set on the
    promotion AND the item satisfies every one of them (AND, not OR) --
    same contains-match + category1..6 model as discount_rules_routes.py's
    _matches. See _item_in_promo_scope below for how this combines with an
    explicit barcode list."""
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
        # Unlike contains()/the price check below, a passing date range has
        # no earlier default to fall back to -- it must explicitly append
        # True on success, or a promotion that sets ONLY a date filter (no
        # taxonomy/price filter) ends up with no positive check in `checks`
        # at all, and the empty-set_checks guard below then always rejects
        # it even though the date matched.
        if not created_at:
            checks.append(False)
        else:
            ok = True
            if created_from and created_at < created_from:
                ok = False
            if created_to and created_at > created_to.replace(hour=23, minute=59, second=59):
                ok = False
            checks.append(ok)

    price_from, price_to = p.get("price_from"), p.get("price_to")
    if price_from is not None or price_to is not None:
        # The cart item dict never carries a "selling_price" key (only
        # "price" -- its current, possibly-already-discounted selling
        # price -- and "mrp") -- so price_basis="selling_price" must read
        # "price", or it.get("selling_price") silently returns None/0 and
        # this filter wrongly excludes every item whenever that basis is
        # picked.
        basis = p.get("price_basis") or "mrp"
        price = float(it.get("price" if basis == "selling_price" else basis) or 0)
        # Same fix as the date check above: a passing price range must
        # append True, not nothing -- otherwise a promotion that only sets
        # price_from/price_to (the exact "price from/to in cashier POS"
        # case) never has a positive check to satisfy, and the
        # empty-set_checks guard below always returns False for it.
        ok = True
        if price_from is not None and price < price_from:
            ok = False
        if price_to is not None and price > price_to:
            ok = False
        checks.append(ok)

    set_checks = [c for c in checks if c is not None]
    if not set_checks:
        return False
    return all(set_checks)


def _item_in_promo_scope(it: dict, p: dict, barcodes: set) -> bool:
    """Whether a cart item is covered by this promotion's scope.

    FIXED 2026-12-23: barcodes and taxonomy/price/date filters used to be
    OR'd together unconditionally -- meant for a promo scoped PURELY by
    filters (no barcode list at all). But several live Raphaaa promotions
    set an explicit barcode list (e.g. "these 8 T-shirts") *and* a
    created_from/created_to window meant as that campaign's own validity
    period -- under the old OR logic, the date window alone became an
    alternate match path, so ANY product created in that window (including
    brand-new stock just transferred into a store) qualified for the
    discount, regardless of its actual barcode. An explicit barcode list is
    now authoritative once set -- it narrows scope to exactly those items,
    full stop. Filters are only used as the (sole) matching method when no
    barcode list is set at all, which is the only case they were ever
    meant to stand in for one."""
    if barcodes:
        return _norm_bc(it["barcode"]) in barcodes
    return _item_matches_filters(it, p)


def _compute_bogo_like(p: dict, items: List[dict]) -> Optional[tuple]:
    """Returns (discount_amount, matched_barcodes) or None if the rule
    doesn't fire at all. Pulled out of evaluate_promotions so its overlap
    pass can score every item-scoped candidate before committing any of
    them."""
    barcodes = {_norm_bc(bc) for bc in (p.get("barcodes") or [])}
    matching_qty = 0.0
    matching_value = 0.0
    matched_barcodes = set()
    for it in items:
        if _item_in_promo_scope(it, p, barcodes):
            matching_qty += it["qty"]
            matching_value += it["qty"] * it["price"]
            matched_barcodes.add(_norm_bc(it["barcode"]))
    if matching_qty <= 0:
        return None
    avg_price = matching_value / matching_qty if matching_qty else 0.0
    buy_qty, get_qty = max(1, p.get("buy_qty", 1)), max(1, p.get("get_qty", 1))
    set_size = buy_qty + get_qty
    num_sets = int(matching_qty // set_size)
    if num_sets <= 0:
        return None
    discount_units = num_sets * get_qty
    discount_amount = round(discount_units * avg_price * (p.get("get_discount_pct", 100.0) / 100.0), 2)
    if discount_amount <= 0:
        return None
    return discount_amount, matched_barcodes


def _norm_bc(bc: str) -> str:
    """Barcodes are compared case-insensitively everywhere in this file --
    same normalization discount_rules_routes.py already applies -- so a
    promotion typed/pasted as 'c885931' still matches a catalogue barcode
    stored as 'C885931' instead of silently never firing."""
    return (bc or "").strip().lower()


def _compute_bundle(p: dict, items: List[dict]) -> Optional[tuple]:
    bundle_barcodes = [_norm_bc(bc) for bc in (p.get("bundle_barcodes") or [])]
    if not bundle_barcodes:
        return None
    qty_by_barcode: Dict[str, float] = {}
    price_by_barcode: Dict[str, float] = {}
    for it in items:
        key = _norm_bc(it["barcode"])
        qty_by_barcode[key] = qty_by_barcode.get(key, 0) + it["qty"]
        price_by_barcode[key] = it["price"]
    if not all(bc in qty_by_barcode and qty_by_barcode[bc] > 0 for bc in bundle_barcodes):
        return None
    complete_sets = int(min(qty_by_barcode[bc] for bc in bundle_barcodes))
    if complete_sets <= 0:
        return None
    normal_total = sum(price_by_barcode[bc] for bc in bundle_barcodes) * complete_sets
    bundle_total = p.get("bundle_price", 0.0) * complete_sets
    discount_amount = round(max(0.0, normal_total - bundle_total), 2)
    if discount_amount <= 0:
        return None
    return discount_amount, set(bundle_barcodes)


def _compute_fixed_price(p: dict, items: List[dict]) -> Optional[tuple]:
    """Every matching item rings up at a flat fixed price regardless of its
    own MRP/selling price -- e.g. a "99 rack". Discount per unit is
    whatever the item's current price is above that fixed price (never
    negative -- an item already cheaper than the fixed price is left
    alone, not marked up)."""
    barcodes = {_norm_bc(bc) for bc in (p.get("barcodes") or [])}
    fixed_price = float(p.get("fixed_price") or 0)
    if fixed_price <= 0:
        return None
    discount_amount = 0.0
    matched_barcodes = set()
    for it in items:
        if _item_in_promo_scope(it, p, barcodes):
            per_unit = max(0.0, float(it["price"]) - fixed_price)
            if per_unit <= 0:
                continue
            discount_amount += per_unit * it["qty"]
            matched_barcodes.add(_norm_bc(it["barcode"]))
    if discount_amount <= 0:
        return None
    return round(discount_amount, 2), matched_barcodes


def _compute_quantity_tiers(p: dict, items: List[dict]) -> Optional[tuple]:
    """"Buy 2 get 10% off, buy 3+ get 15% off" on the same item/group --
    the highest min_qty tier the matching cart quantity reaches wins (not
    stacked with the other tiers of the same rule)."""
    barcodes = {_norm_bc(bc) for bc in (p.get("barcodes") or [])}
    matching_qty = 0.0
    matching_value = 0.0
    matched_barcodes = set()
    for it in items:
        if _item_in_promo_scope(it, p, barcodes):
            matching_qty += it["qty"]
            matching_value += it["qty"] * it["price"]
            matched_barcodes.add(_norm_bc(it["barcode"]))
    if matching_qty <= 0:
        return None
    qty_tiers = sorted((p.get("qty_tiers") or []), key=lambda t: t.get("min_qty", 0), reverse=True)
    best_tier = next((t for t in qty_tiers if matching_qty >= t.get("min_qty", 0)), None)
    if not best_tier:
        return None
    if best_tier.get("discount_type") == "flat":
        discount_amount = round(min(best_tier.get("discount_value", 0.0) * matching_qty, matching_value), 2)
    else:
        discount_amount = round(matching_value * best_tier.get("discount_value", 0.0) / 100.0, 2)
    if discount_amount <= 0:
        return None
    return discount_amount, matched_barcodes


def evaluate_promotions(promos: List[dict], items: List[dict], subtotal: float, customer: Optional[Dict[str, Any]] = None) -> dict:
    """Server-authoritative version of the same matching logic the POS
    frontend runs for live preview -- used at bill-save time so the final
    discount actually charged can't be tampered with client-side, the same
    way bill math already gets re-derived for exchange notes above.

    `customer` -- loyalty_routes.get_customer_loyalty_context()'s shape
    ({"is_vip": bool, "bill_count": int, ...}) -- powers vip_discount /
    repeat_customer below. Optional and defaulted to "no customer
    attached" so every existing caller (cart-only promos, no mobile number
    on the bill yet) keeps working unchanged.

    Overlap policy: item-scoped promotions (BOGO/Buy X Get Y, bundle,
    quantity tiers) each target specific barcodes. If two such rules both
    match the same barcode, applying both would double-discount that same
    unit -- so only the single highest-value one is kept per overlapping
    barcode; every other rule that would have touched that barcode is
    skipped entirely for this cart (not partially blended with it).
    Bill-scoped promotions (minimum purchase/tiered subtotal, VIP, repeat
    customer) aren't barcode-scoped at all -- they legitimately stack on
    top of whatever's left after the item-scoped pass above, same as
    before this function was split."""
    customer = customer or {"is_vip": False, "bill_count": 0}
    applied = []
    total_discount = 0.0

    candidates = []
    for p in promos:
        rtype = p.get("rule_type")
        if rtype in ("bogo", "buy_x_get_y"):
            result = _compute_bogo_like(p, items)
        elif rtype == "bundle":
            result = _compute_bundle(p, items)
        elif rtype == "quantity_tiers":
            result = _compute_quantity_tiers(p, items)
        elif rtype == "fixed_price":
            result = _compute_fixed_price(p, items)
        else:
            continue
        if result:
            discount_amount, matched_barcodes = result
            candidates.append((discount_amount, matched_barcodes, p, rtype))

    claimed_barcodes = set()
    for discount_amount, matched_barcodes, p, rtype in sorted(candidates, key=lambda c: c[0], reverse=True):
        if matched_barcodes & claimed_barcodes:
            continue
        claimed_barcodes |= matched_barcodes
        applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": discount_amount})
        total_discount += discount_amount

    for p in promos:
        rtype = p.get("rule_type")
        if rtype in ("min_purchase", "tiered"):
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

        elif rtype == "vip_discount":
            if not customer.get("is_vip"):
                continue
            effective_subtotal = subtotal - total_discount
            if best := _flat_or_percent_amount(p, effective_subtotal):
                applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": best})
                total_discount += best

        elif rtype == "repeat_customer":
            if int(customer.get("bill_count") or 0) < int(p.get("min_bill_count") or 1):
                continue
            effective_subtotal = subtotal - total_discount
            if best := _flat_or_percent_amount(p, effective_subtotal):
                applied.append({"promotion_id": str(p.get("_id", "")), "name": p.get("name", ""), "rule_type": rtype, "discount_amount": best})
                total_discount += best

    return {"applied": applied, "total_discount": round(total_discount, 2)}


def _flat_or_percent_amount(p: dict, effective_subtotal: float) -> float:
    if effective_subtotal <= 0:
        return 0.0
    if p.get("discount_type") == "flat":
        amount = min(float(p.get("discount_value", 0.0)), effective_subtotal)
    else:
        amount = effective_subtotal * float(p.get("discount_value", 0.0)) / 100.0
    return round(max(0.0, amount), 2)


@router.post("/evaluate")
async def evaluate_promotions_endpoint(payload: EvaluatePayload, ctx: Dict[str, Any] = Depends(_require_tenant_context)):
    now = datetime.utcnow()
    promos = [
        d async for d in promotions_collection.find({"tenant_id": ctx["tenant_id"], "enabled": True})
    ]
    active = [p for p in promos if _within_window(p, now) and _promo_applies_to_store(p, ctx.get("store_id"))]
    items = [i.dict() for i in payload.items]
    customer = await get_customer_loyalty_context(ctx["tenant_id"], payload.mobile) if payload.mobile else None
    result = evaluate_promotions(active, items, payload.subtotal, customer)
    return {"status": "success", **result}


# Bulk import -- one promotion per spreadsheet row, restricted to the
# barcode/cart-scoped rule types (BOGO, Buy X Get Y, Bundle, Quantity
# tiers). VIP/repeat-customer rules are tenant-wide customer rules, not
# barcode-based, so they don't fit a "one row = one item-targeted offer"
# sheet -- those stay manual-form-only.
IMPORT_RULE_TYPES = {"bogo", "buy_x_get_y", "bundle", "quantity_tiers", "fixed_price"}


class PromotionImportRow(BaseModel):
    """Every field is a plain string -- a spreadsheet cell -- parsed into
    the right type by _row_to_payload below, never trusted as already
    the right shape the way PromotionPayload's own fields are."""
    name: str = ""
    offer_type: str = ""
    enabled: str = "yes"
    starts_at: str = ""
    ends_at: str = ""
    barcodes: str = ""
    division: str = ""
    section: str = ""
    department: str = ""
    brand: str = ""
    category1: str = ""
    category3: str = ""
    category4: str = ""
    category5: str = ""
    category6: str = ""
    price_basis: str = "mrp"
    price_from: str = ""
    price_to: str = ""
    created_from: str = ""
    created_to: str = ""
    buy_qty: str = "1"
    get_qty: str = "1"
    get_discount_pct: str = "100"
    bundle_barcodes: str = ""
    bundle_price: str = "0"
    # "2:10,3:15" = buy>=2 get 10% off, buy>=3 get 15% off. A trailing "f"
    # on a tier's value means flat rupees instead of percent, e.g. "2:50f".
    qty_tiers: str = ""
    fixed_price: str = "0"


class PromotionImportPayload(BaseModel):
    rows: List[PromotionImportRow]
    store_ids: List[str] = Field(default_factory=list)   # applies to every row in this sheet


_OFFER_TYPE_ALIASES = {
    "bogo": "bogo", "buy1get1": "bogo", "buy 1 get 1": "bogo",
    "buy_x_get_y": "buy_x_get_y", "buy x get y": "buy_x_get_y", "buyxgety": "buy_x_get_y",
    "bundle": "bundle", "combo": "bundle",
    "quantity_tiers": "quantity_tiers", "quantity tiers": "quantity_tiers", "qty_tiers": "quantity_tiers", "qty tiers": "quantity_tiers",
    "fixed_price": "fixed_price", "fixed price": "fixed_price", "flat_price": "fixed_price", "flat price": "fixed_price",
}


def _num_or_none(text: str) -> Optional[float]:
    text = (text or "").strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _parse_qty_tiers(text: str) -> List[Dict[str, Any]]:
    tiers = []
    for chunk in (text or "").split(","):
        chunk = chunk.strip()
        if not chunk or ":" not in chunk:
            continue
        min_qty_part, value_part = chunk.split(":", 1)
        value_part = value_part.strip()
        is_flat = value_part.lower().endswith("f")
        value_part = value_part[:-1] if is_flat else value_part
        try:
            min_qty = int(float(min_qty_part.strip()))
            value = float(value_part)
        except ValueError:
            continue
        tiers.append({"min_qty": min_qty, "discount_type": "flat" if is_flat else "percent", "discount_value": value})
    return tiers


def _row_to_payload(row: PromotionImportRow) -> PromotionPayload:
    offer_type = _OFFER_TYPE_ALIASES.get(row.offer_type.strip().lower(), row.offer_type.strip().lower())
    if offer_type not in IMPORT_RULE_TYPES:
        raise HTTPException(status_code=400, detail=f"offer_type must be one of {sorted(IMPORT_RULE_TYPES)} (got '{row.offer_type}').")
    if not row.name.strip():
        raise HTTPException(status_code=400, detail="name is required.")
    return PromotionPayload(
        name=row.name.strip(), rule_type=offer_type,
        enabled=row.enabled.strip().lower() not in ("no", "false", "0", ""),
        starts_at=row.starts_at.strip(), ends_at=row.ends_at.strip(),
        barcodes=[b.strip() for b in re.split(r"[,\n\r]+", row.barcodes) if b.strip()],
        division_match=row.division.strip(), section_match=row.section.strip(), department_match=row.department.strip(),
        brand_match=row.brand.strip(),
        category1_match=row.category1.strip(), category3_match=row.category3.strip(), category4_match=row.category4.strip(),
        category5_match=row.category5.strip(), category6_match=row.category6.strip(),
        created_from=row.created_from.strip(), created_to=row.created_to.strip(),
        price_basis=row.price_basis.strip() or "mrp",
        price_from=_num_or_none(row.price_from), price_to=_num_or_none(row.price_to),
        buy_qty=int(_num_or_none(row.buy_qty) or 1), get_qty=int(_num_or_none(row.get_qty) or 1),
        get_discount_pct=_num_or_none(row.get_discount_pct) or 100.0,
        bundle_barcodes=[b.strip() for b in re.split(r"[,\n\r]+", row.bundle_barcodes) if b.strip()],
        bundle_price=_num_or_none(row.bundle_price) or 0.0,
        qty_tiers=_parse_qty_tiers(row.qty_tiers),
        fixed_price=_num_or_none(row.fixed_price) or 0.0,
    )


@router.post("/import-csv")
async def import_promotions_csv(payload: PromotionImportPayload, ctx: Dict[str, Any] = Depends(get_hq_or_promotions_manager_tenant)):
    """Bulk-create promotions from spreadsheet rows -- same store targeting
    for the whole sheet (picked once in the UI, like Discount Rules' own
    CSV import), but each row creates its OWN independent promotion
    through the exact same validation/creation path as the manual form,
    so a bad row never blocks the good ones in the same upload."""
    tenant_id = ctx["tenant_id"]
    created = []
    errors = []
    for idx, row in enumerate(payload.rows, start=1):
        try:
            row_payload = _row_to_payload(row)
            row_payload.store_ids = payload.store_ids
            doc = await _create_promotion_doc(row_payload, tenant_id, ctx)
            created.append({"row": idx, "name": doc.get("name", ""), "id": str(doc["_id"])})
        except HTTPException as exc:
            errors.append({"row": idx, "name": row.name, "error": exc.detail})
        except Exception as exc:
            errors.append({"row": idx, "name": row.name, "error": str(exc)})
    return {"status": "success", "created": created, "errors": errors}
