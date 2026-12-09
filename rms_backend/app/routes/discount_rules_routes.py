"""Criteria-based bulk discounts -- "put 20% off every shirt in Division X
priced between 500-1000" instead of opening each product one at a time in
Discount Manager.

A rule does NOT live-evaluate like promotions_routes.py's engine does.
It snapshots: at create/reapply time, it finds every currently-matching
product/variant and writes the SAME discount_* fields Discount Manager's
single-barcode editor already writes (products.py's set_discount), via the
identical fields/shape so POS pricing (discount_utils.discounted_price)
needs no changes at all to pick these up. The rule document just remembers
its own criteria + which barcodes it last touched, so it can be edited,
reapplied (pick up newly added matching products, drop ones that no longer
match), or deleted (cleanly clearing the discount off exactly those
barcodes, nothing else).

CSV/Excel bulk import is a separate, simpler path: an explicit list of
article codes with their own discount -- no criteria matching involved.
"""
from datetime import datetime
from typing import Any, Dict, List, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..db import discount_rules_collection, product_collection, stores_collection
from ..discount_utils import _parse_dt
from .deps import get_hq_or_discount_manager_tenant

router = APIRouter(prefix="/api/discount-rules", tags=["Discount Rules"])

PRICE_BASES = {"mrp", "selling_price", "cost_price"}


class DiscountRuleCriteria(BaseModel):
    division_match: str = ""
    section_match: str = ""
    department_match: str = ""
    brand_match: str = ""   # matches the product's own "brand" field, or category2 when blank -- see inventory_product_routes.py's /types/labels, where category2 is always "Brand" across every product type (garment/fmcg/general)
    category1_match: str = ""   # meaning varies by product type: Design No. (garment), Item Code (fmcg/general)
    category3_match: str = ""   # Style (garment), Pack Type (fmcg), Type/Model (general)
    category4_match: str = ""   # Pattern (garment), Weight/Volume (fmcg), Specification (general)
    category5_match: str = ""   # Size Range (garment), Flavour/Variant (fmcg), Unit (general)
    category6_match: str = ""   # Ageing/Season (garment), Shelf Life (fmcg), Warranty/Expiry (general)
    created_from: str = ""
    created_to: str = ""
    price_basis: str = "mrp"   # "mrp" | "selling_price" | "cost_price"
    price_from: Optional[float] = None
    price_to: Optional[float] = None
    any_article: bool = True
    article_codes: List[str] = Field(default_factory=list)


class DiscountRulePayload(DiscountRuleCriteria):
    name: str
    discount_type: str = "percent"
    discount_value: float = 0.0
    starts_at: str = ""
    ends_at: str = ""
    store_ids: List[str] = Field(default_factory=list)


def _validate(payload: DiscountRuleCriteria) -> None:
    if payload.price_basis not in PRICE_BASES:
        raise HTTPException(status_code=400, detail=f"price_basis must be one of {sorted(PRICE_BASES)}.")
    if not payload.any_article and not [c.strip() for c in payload.article_codes if c.strip()]:
        raise HTTPException(status_code=400, detail="Provide at least one article code, or choose 'Any article'.")


async def _iter_units(tenant_id: str):
    """Every priceable barcode (plain product, or one row per variant) for
    this tenant, each carrying its own taxonomy + price fields flattened up
    from the parent product where the unit itself doesn't have them --
    mirrors products.py's /discounts/active iteration exactly, so a rule
    matches the same set of things that screen already shows as
    discountable."""
    async for p in product_collection.find({"tenant_id": tenant_id}):
        # category2 is "Brand" for every product type (see
        # inventory_product_routes.py's /types/labels) -- fall back to it
        # exactly like inventoryroutes.py's own brand resolution does, so a
        # brand filter still works for products that only ever had category2
        # filled in and never a separate literal "brand" field.
        brand = p.get("brand") or p.get("category2", "")
        categories = {f"category{i}": p.get(f"category{i}", "") for i in (1, 3, 4, 5, 6)}
        if not p.get("has_variants"):
            if not (p.get("barcode") or "").strip():
                continue
            yield {
                "barcode": p.get("barcode", ""), "sku": p.get("sku", ""),
                "product_name": p.get("product_name", ""),
                "division": p.get("division", ""), "section": p.get("section", ""),
                "department": p.get("department", ""), "brand": brand, **categories,
                "created_at": p.get("created_at"),
                "mrp": float(p.get("mrp") or 0),
                "selling_price": float(p.get("selling_price") or p.get("mrp") or 0),
                "cost_price": float(p.get("cost_price") or 0),
            }
        else:
            for v in p.get("variants", []):
                if not (v.get("barcode") or "").strip():
                    continue
                name = " | ".join(filter(None, [p.get("product_name", ""), v.get("size_label", ""), v.get("color", "")]))
                yield {
                    "barcode": v.get("barcode", ""), "sku": v.get("sku", ""),
                    "product_name": name,
                    "division": p.get("division", ""), "section": p.get("section", ""),
                    "department": p.get("department", ""), "brand": brand, **categories,
                    "created_at": p.get("created_at"),
                    "mrp": float(v.get("mrp") or p.get("mrp") or 0),
                    "selling_price": float(v.get("selling_price") or v.get("mrp") or p.get("mrp") or 0),
                    "cost_price": float(v.get("cost_price") or 0),
                }


def _matches(unit: dict, c: DiscountRuleCriteria) -> bool:
    def contains(field: str, needle: str) -> bool:
        if not needle.strip():
            return True
        return needle.strip().lower() in (unit.get(field) or "").lower()

    if not contains("division", c.division_match):
        return False
    if not contains("section", c.section_match):
        return False
    if not contains("department", c.department_match):
        return False
    if not contains("brand", c.brand_match):
        return False
    for i in (1, 3, 4, 5, 6):
        if not contains(f"category{i}", getattr(c, f"category{i}_match")):
            return False

    if not c.any_article:
        codes = {x.strip().lower() for x in c.article_codes if x.strip()}
        if (unit.get("barcode") or "").strip().lower() not in codes and (unit.get("sku") or "").strip().lower() not in codes:
            return False

    created_from, created_to = _parse_dt(c.created_from), _parse_dt(c.created_to)
    if created_from or created_to:
        created_at = unit.get("created_at")
        if not isinstance(created_at, datetime):
            return False
        if created_from and created_at < created_from:
            return False
        if created_to and created_at > created_to.replace(hour=23, minute=59, second=59):
            return False

    if c.price_from is not None or c.price_to is not None:
        price = float(unit.get(c.price_basis) or 0)
        if c.price_from is not None and price < c.price_from:
            return False
        if c.price_to is not None and price > c.price_to:
            return False

    return True


async def _matching_units(tenant_id: str, c: DiscountRuleCriteria) -> List[dict]:
    out = []
    async for unit in _iter_units(tenant_id):
        if _matches(unit, c):
            out.append(unit)
    return out


@router.get("/filter-options")
async def get_filter_options(ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    """Distinct brand/category1/3/4/5/6 values actually present on this
    tenant's catalog -- same "type or pick" treatment the rule form's
    Division/Section/Department fields already get from /inventory/filter-tree,
    for the free-text Brand/Category fields that were still plain inputs
    with no backing data, so someone has to remember/retype the exact
    spelling a product was tagged with instead of picking it."""
    fields = ("brand", "category1", "category3", "category4", "category5", "category6")
    values: Dict[str, set] = {f: set() for f in fields}
    async for unit in _iter_units(tenant_id=ctx["tenant_id"]):
        for f in fields:
            v = (unit.get(f) or "").strip()
            if v:
                values[f].add(v)
    return {"data": {f: sorted(v) for f, v in values.items()}}


async def _resolve_store_ids(tenant_id: str, store_ids: List[str]) -> List[str]:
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


async def _write_discount(tenant_id: str, barcode: str, discount_fields: dict, store_ids: List[str], ctx: Dict[str, Any]) -> bool:
    """Same write shape as products.py's set_discount -- either the
    "all stores" default fields, or (with store_ids) only a per-store
    override, leaving everything else on the product untouched."""
    meta_fields = {"discount_set_by_admin_id": ctx.get("admin_id"), "discount_set_by_scope": ctx.get("scope")}
    fields = {f"store_discounts.{sid}": {**discount_fields, **meta_fields} for sid in store_ids} if store_ids else {**discount_fields, **meta_fields}
    # Same leftover-override fix as products.py's set_discount: an "all
    # stores" write (no store_ids) must clear any OLDER per-store override,
    # or resolve_discount_doc() keeps picking that stale override (even a
    # disabled one) over this new default forever at that one store.
    unset_fields = {} if store_ids else {"store_discounts": ""}

    p = await product_collection.find_one({"barcode": barcode, "tenant_id": tenant_id}, {"_id": 1})
    if p:
        update = {"$set": fields}
        if unset_fields:
            update["$unset"] = unset_fields
        await product_collection.update_one({"_id": p["_id"]}, update)
        return True

    p = await product_collection.find_one({"variants.barcode": barcode, "tenant_id": tenant_id})
    if not p:
        return False
    idx = next((i for i, v in enumerate(p.get("variants", [])) if (v.get("barcode") or "").strip() == barcode), None)
    if idx is None:
        return False
    patch = {f"variants.{idx}.{k}": v for k, v in fields.items()}
    update = {"$set": patch}
    if unset_fields:
        update["$unset"] = {f"variants.{idx}.{k}": "" for k in unset_fields}
    await product_collection.update_one({"_id": p["_id"]}, update)
    return True


def _clear_fields() -> dict:
    return {"discount_enabled": False, "discount_type": "percent", "discount_value": 0.0, "discount_starts_at": "", "discount_ends_at": ""}


def _public(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]), "name": doc.get("name", ""), "source": doc.get("source", "rule"),
        "discount_type": doc.get("discount_type", "percent"), "discount_value": doc.get("discount_value", 0.0),
        "starts_at": doc.get("starts_at", ""), "ends_at": doc.get("ends_at", ""),
        "division_match": doc.get("division_match", ""), "section_match": doc.get("section_match", ""),
        "department_match": doc.get("department_match", ""), "brand_match": doc.get("brand_match", ""),
        **{f"category{i}_match": doc.get(f"category{i}_match", "") for i in (1, 3, 4, 5, 6)},
        "created_from": doc.get("created_from", ""), "created_to": doc.get("created_to", ""),
        "price_basis": doc.get("price_basis", "mrp"), "price_from": doc.get("price_from"), "price_to": doc.get("price_to"),
        "any_article": doc.get("any_article", True), "article_codes": doc.get("article_codes", []),
        "store_ids": doc.get("store_ids", []),
        "matched_barcodes": doc.get("matched_barcodes", []), "matched_count": len(doc.get("matched_barcodes", [])),
        "created_at": doc.get("created_at"), "updated_at": doc.get("updated_at"),
    }


@router.post("/preview")
async def preview_rule(payload: DiscountRuleCriteria, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    """No write -- just shows what a rule with these criteria would hit,
    so a mistyped brand/division match doesn't silently apply to 0 or
    5000 products."""
    _validate(payload)
    units = await _matching_units(ctx["tenant_id"], payload)
    return {
        "count": len(units),
        "sample": [{"barcode": u["barcode"], "sku": u["sku"], "product_name": u["product_name"],
                    "division": u["division"], "section": u["section"], "department": u["department"],
                    "brand": u["brand"], "mrp": u["mrp"], "selling_price": u["selling_price"]} for u in units[:50]],
    }


@router.get("")
async def list_rules(ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    docs = [d async for d in discount_rules_collection.find({"tenant_id": ctx["tenant_id"]}).sort("created_at", -1)]
    return {"data": [_public(d) for d in docs]}


@router.post("", status_code=201)
async def create_rule(payload: DiscountRulePayload, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    _validate(payload)
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Name is required.")
    if payload.discount_type not in ("percent", "flat"):
        raise HTTPException(status_code=400, detail="discount_type must be 'percent' or 'flat'.")
    tenant_id = ctx["tenant_id"]
    store_ids = await _resolve_store_ids(tenant_id, payload.store_ids)

    units = await _matching_units(tenant_id, payload)
    discount_fields = {
        "discount_enabled": True, "discount_type": payload.discount_type, "discount_value": payload.discount_value,
        "discount_starts_at": payload.starts_at.strip(), "discount_ends_at": payload.ends_at.strip(),
    }
    matched_barcodes = []
    for u in units:
        if await _write_discount(tenant_id, u["barcode"], discount_fields, store_ids, ctx):
            matched_barcodes.append(u["barcode"])

    now = datetime.utcnow()
    doc = {
        **payload.dict(exclude={"name"}), "name": payload.name.strip(), "source": "rule",
        "store_ids": store_ids, "matched_barcodes": matched_barcodes,
        "tenant_id": tenant_id, "created_at": now, "updated_at": now,
        "created_by": ctx.get("admin_id"), "created_by_scope": ctx.get("scope"),
    }
    result = await discount_rules_collection.insert_one(doc)
    doc["_id"] = result.inserted_id
    return {"status": "success", "data": _public(doc)}


@router.patch("/{rule_id}")
async def update_rule(rule_id: str, payload: DiscountRulePayload, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    """Updates the rule's own settings AND reapplies it: clears the
    discount off whatever it previously matched, then recomputes matches
    against its (possibly changed) criteria and writes the (possibly
    changed) discount onto exactly that fresh set -- so a rule narrowed
    or widened never leaves a stale discount behind on a product that no
    longer qualifies."""
    _validate(payload)
    if payload.discount_type not in ("percent", "flat"):
        raise HTTPException(status_code=400, detail="discount_type must be 'percent' or 'flat'.")
    try:
        oid = ObjectId(rule_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid rule ID.")
    tenant_id = ctx["tenant_id"]
    existing = await discount_rules_collection.find_one({"_id": oid, "tenant_id": tenant_id})
    if not existing:
        raise HTTPException(status_code=404, detail="Discount rule not found.")

    old_store_ids = existing.get("store_ids", [])
    for bc in existing.get("matched_barcodes", []):
        await _write_discount(tenant_id, bc, _clear_fields(), old_store_ids, ctx)

    store_ids = await _resolve_store_ids(tenant_id, payload.store_ids)
    units = await _matching_units(tenant_id, payload)
    discount_fields = {
        "discount_enabled": True, "discount_type": payload.discount_type, "discount_value": payload.discount_value,
        "discount_starts_at": payload.starts_at.strip(), "discount_ends_at": payload.ends_at.strip(),
    }
    matched_barcodes = []
    for u in units:
        if await _write_discount(tenant_id, u["barcode"], discount_fields, store_ids, ctx):
            matched_barcodes.append(u["barcode"])

    update = {
        **payload.dict(exclude={"name"}), "name": payload.name.strip(),
        "store_ids": store_ids, "matched_barcodes": matched_barcodes,
        "updated_at": datetime.utcnow(), "updated_by": ctx.get("admin_id"), "updated_by_scope": ctx.get("scope"),
    }
    await discount_rules_collection.update_one({"_id": oid}, {"$set": update})
    doc = await discount_rules_collection.find_one({"_id": oid})
    return {"status": "success", "data": _public(doc)}


@router.post("/{rule_id}/reapply")
async def reapply_rule(rule_id: str, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    """Re-runs the rule's existing criteria/settings unchanged -- for
    picking up newly added products that now match (new stock arrived in
    that division/price band) and dropping ones that no longer do,
    without having to re-type the whole rule."""
    try:
        oid = ObjectId(rule_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid rule ID.")
    tenant_id = ctx["tenant_id"]
    doc = await discount_rules_collection.find_one({"_id": oid, "tenant_id": tenant_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Discount rule not found.")
    payload = DiscountRulePayload(**{k: doc.get(k) for k in DiscountRulePayload.__fields__ if k in doc})
    return await update_rule(rule_id, payload, ctx)


@router.delete("/{rule_id}")
async def delete_rule(rule_id: str, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    try:
        oid = ObjectId(rule_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid rule ID.")
    tenant_id = ctx["tenant_id"]
    doc = await discount_rules_collection.find_one({"_id": oid, "tenant_id": tenant_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Discount rule not found.")
    for bc in doc.get("matched_barcodes", []):
        await _write_discount(tenant_id, bc, _clear_fields(), doc.get("store_ids", []), ctx)
    await discount_rules_collection.delete_one({"_id": oid})
    return {"status": "success", "deleted": True, "cleared_barcodes": len(doc.get("matched_barcodes", []))}


class CsvImportRow(BaseModel):
    article_code: str
    discount_type: str = "percent"
    discount_value: float = 0.0
    starts_at: str = ""
    ends_at: str = ""


class CsvImportPayload(BaseModel):
    name: str = "CSV import"
    rows: List[CsvImportRow]
    store_ids: List[str] = Field(default_factory=list)


@router.post("/import-csv")
async def import_csv(payload: CsvImportPayload, ctx: Dict[str, Any] = Depends(get_hq_or_discount_manager_tenant)):
    """Bulk apply by an explicit article-code list (one discount per row,
    not a single criteria match) -- the sheet IS the targeting, so each
    row is looked up by barcode or SKU and written with its own discount
    the same way a single Discount Manager edit would be."""
    tenant_id = ctx["tenant_id"]
    store_ids = await _resolve_store_ids(tenant_id, payload.store_ids)
    applied, not_found = [], []

    for row in payload.rows:
        code = row.article_code.strip()
        if not code:
            continue
        if row.discount_type not in ("percent", "flat"):
            not_found.append(code)
            continue
        p = await product_collection.find_one(
            {"tenant_id": tenant_id, "$or": [{"barcode": code}, {"sku": code}, {"variants.barcode": code}, {"variants.sku": code}]},
            {"barcode": 1, "sku": 1, "variants": 1},
        )
        barcode = None
        if p:
            if (p.get("barcode") or "") == code or (p.get("sku") or "") == code:
                barcode = p.get("barcode")
            else:
                v = next((v for v in p.get("variants", []) if v.get("barcode") == code or v.get("sku") == code), None)
                barcode = v.get("barcode") if v else None
        if not barcode:
            not_found.append(code)
            continue
        discount_fields = {
            "discount_enabled": row.discount_value > 0, "discount_type": row.discount_type, "discount_value": row.discount_value,
            "discount_starts_at": row.starts_at.strip(), "discount_ends_at": row.ends_at.strip(),
        }
        if await _write_discount(tenant_id, barcode, discount_fields, store_ids, ctx):
            applied.append(barcode)
        else:
            not_found.append(code)

    now = datetime.utcnow()
    await discount_rules_collection.insert_one({
        "name": payload.name.strip() or "CSV import", "source": "csv_import",
        "store_ids": store_ids, "matched_barcodes": applied,
        "tenant_id": tenant_id, "created_at": now, "updated_at": now,
        "created_by": ctx.get("admin_id"), "created_by_scope": ctx.get("scope"),
    })
    return {"status": "success", "applied": len(applied), "not_found": not_found}
