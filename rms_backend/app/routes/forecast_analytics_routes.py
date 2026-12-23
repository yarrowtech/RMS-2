"""Forecast & Analytics department.

Real, tenant-scoped analytics over data the system already has —
sales_collection, vendor_catalogue_collection, purchaseorders_collection and
grn_collection — not mock/demo data. Deliberately does NOT include a
"footfall" feature: nothing in RMS captures raw store foot traffic today
(POS only records completed sales), so /dashboard says so honestly instead
of shipping another fake chart. Add real footfall wiring later if a data
source (sensor, WiFi counter, etc.) is ever connected.

Forecasting method is a simple moving average over weekly sales buckets,
not a trained ML model — deliberately, since there isn't yet enough
transaction volume per tenant to justify one, and a transparent, auditable
method is more useful for "why did the system suggest this" than a black
box would be at this stage.
"""
import hashlib
import json
import math
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel, Field

from .deps import get_hq_tenant
from .procurement_notification_routes import notify_vendor
from .internal_notification_routes import notify as notify_internal
from ..config import settings
from ..email_utils import send_demand_signal_email
from ..error_log import log_error
from ..product_identity import stock_identity
from ..raphaaa_product_enrichment import enrichment_patch, is_raphaaa_tenant, proposed_product_name
from ..raphaaa_design_performance import (
    best_tech_packs,
    decide_action,
    financial_year_label,
    financial_year_start,
    mark_good_sellers,
    tech_pack_hint,
    tech_pack_label,
    trend_of,
)
from ..raphaaa_purchase_plan import (
    RAPHAAA_FRESH_MAX_MONTHS,
    RAPHAAA_POLICY_CODE,
    RAPHAAA_STOCK_CREDIT_PCT,
    RAPHAAA_UPLIFT_PCT,
    build_purchase_math,
    completed_periods,
    period_for_date,
    promotion_label,
)
from ..db import (
    admins_collection, citimart_sales_import_collection, grn_collection, inventory_collection, product_collection,
    procurement_notifications_collection, purchaseorders_collection, sales_collection,
    stores_collection, store_stock_collection, tech_packs_collection, tenants_collection, unstitched_stock_collection,
    vendor_catalogue_collection, vendor_tenant_links_collection, vendors_collection,
    forecast_low_stock_alerts_collection, forecast_restock_drafts_collection,
    forecast_dashboard_cache_collection, forecast_param_cache_collection,
    internal_notifications_collection, production_batches_collection,
)
from .citimart_data_hub_routes import _build_location_lookup, _resolve_location

router = APIRouter(prefix="/api/forecast-analytics", tags=["Forecast & Analytics"])
TenantCtx = Dict[str, Any]


async def _require_forecast_context(ctx: TenantCtx = Depends(get_hq_tenant)) -> TenantCtx:
    """Forecast & Analytics department or forecast_analytics-permission admins only."""
    departments = set(ctx.get("_managed_departments") or [])
    permissions = set(ctx.get("_permissions") or [])
    if "Forecast & Analytics" not in departments and "forecast_analytics" not in permissions:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forecast & Analytics department access is required.")
    return ctx


# ═══════════════════════════════════════════════════════════════════════════
# DEMAND FORECAST — simple moving average over real sales history
# ═══════════════════════════════════════════════════════════════════════════

async def _barcode_identity_aliases(tenant_id: str) -> Dict[str, str]:
    """Map every known current/legacy catalogue barcode to a stable stock key."""
    aliases: Dict[str, str] = {}
    projection = {
        "barcode": 1, "sku": 1, "design_no": 1, "material_code": 1,
        "vendor_barcode": 1, "barcode_policy": 1, "variants": 1,
    }
    async for product in product_collection.find({"tenant_id": tenant_id}, projection).batch_size(2000):
        product_id = str(product.get("_id") or "")
        barcode = (product.get("barcode") or "").strip()
        if barcode:
            aliases[barcode] = stock_identity({**product, "product_id": product_id})
        for variant in product.get("variants") or []:
            variant_barcode = (variant.get("barcode") or "").strip()
            if not variant_barcode:
                continue
            variant_id = str(variant.get("id") or variant.get("_id") or variant.get("sku") or "")
            aliases[variant_barcode] = stock_identity({
                **product, **variant, "product_id": product_id, "variant_id": variant_id,
            })
    return aliases


async def _raphaaa_product_metadata(tenant_id: str) -> Dict[str, dict]:
    """Current Product Master metadata keyed by every base/variant barcode.

    Historical sales keep the values that existed when they were imported.
    Raphaaa's forecast display should instead use the corrected current Product
    Master name and hierarchy, without rewriting those immutable bill lines.
    """
    if not is_raphaaa_tenant(tenant_id):
        return {}

    by_barcode: Dict[str, dict] = {}
    projection = {
        "barcode": 1, "sku": 1, "base_sku": 1, "product_name": 1, "description": 1,
        "display_product_name": 1, "division": 1, "section": 1, "department": 1,
        "design_no": 1, "category1": 1, "brand": 1, "category2": 1,
        "style": 1, "category3": 1, "product_type": 1, "category4": 1,
        "size": 1, "category5": 1, "vendor_name": 1, "vendor_id": 1,
        "cost_price": 1, "variants": 1,
    }
    async for product in product_collection.find({"tenant_id": tenant_id}, projection).batch_size(2000):
        barcode = (product.get("barcode") or "").strip()
        if barcode:
            by_barcode[barcode] = product
        for variant in product.get("variants") or []:
            variant_barcode = (variant.get("barcode") or "").strip()
            if variant_barcode:
                by_barcode[variant_barcode] = {**product, **variant, "barcode": variant_barcode}
    return by_barcode


def _raphaaa_master_context(master: dict) -> dict:
    if not master:
        return {}
    enriched = enrichment_patch(master)
    return {
        "name": proposed_product_name(master),
        "sku": master.get("sku") or master.get("base_sku") or "",
        "division": master.get("division", ""),
        "section": master.get("section", ""),
        "department": master.get("department", ""),
        "design_no": master.get("design_no") or master.get("category1") or "",
        "brand": enriched.get("brand", ""),
        "style": enriched.get("style", ""),
        "product_type": enriched.get("product_type", ""),
        "size": enriched.get("size", ""),
        "vendor_name": master.get("vendor_name", ""),
        "vendor_linked": bool(master.get("vendor_id")),
    }


async def _compute_citimart_demand_forecast(tenant_id: str, store_id: Optional[str], lookback_days: int, limit: int) -> List[dict]:
    """Citimart's real sales history lives in citimart_sales_import (one
    flat row per bill line — Bill Date/Barcode/Bill Qty/Net Amt), imported
    through the isolated Citimart Data Hub, not in sales_collection (which
    only has real-time POS sales — effectively empty for a tenant that's
    just gone live). Same moving-average method and the same return-row
    shape as _compute_demand_forecast below, just sourced from this flat
    schema and enriched from the real citimart product_collection (not
    _raphaaa_product_metadata, which is gated to is_raphaaa_tenant)."""
    today = datetime.utcnow().date().isoformat()
    since_date = (datetime.utcnow() - timedelta(days=max(1, lookback_days))).date().isoformat()
    match: Dict[str, Any] = {"tenant_id": tenant_id, "bill_date": {"$gte": since_date, "$lte": today}}

    # Resolved through the exact same alias lookup the stock import uses
    # (Source Site spellings like "CITIMART - CHOWRINGHEE" or legacy ones
    # like "Megashop Stock" all need to match the one real store, same as
    # for stock) — a naive raw-text compare here would silently exclude
    # rows whose "store" text doesn't byte-match the Store document's name.
    location_lookup = None
    if store_id:
        stores_live = await stores_collection.find({"tenant_id": tenant_id, "active": True}).to_list(length=None)
        location_lookup = _build_location_lookup(stores_live)

    weekly: Dict[str, Dict[tuple, float]] = defaultdict(lambda: defaultdict(float))
    meta: Dict[str, Dict[str, Any]] = {}

    cursor = citimart_sales_import_collection.find(match, {
        "barcode": 1, "item_code": 1, "bill_date": 1, "bill_qty": 1, "net_amt": 1, "store": 1,
        "division": 1, "section": 1, "department": 1, "vendor": 1, "design_no": 1, "size": 1,
    })
    async for row in cursor:
        if location_lookup is not None:
            resolved, _errors = _resolve_location(row.get("store"), location_lookup)
            if not resolved or resolved.get("store_id") != store_id:
                continue
        bc = (row.get("barcode") or row.get("item_code") or "").strip()
        qty = float(row.get("bill_qty") or 0)
        if not bc or qty <= 0:
            continue
        bill_date = row.get("bill_date") or ""
        try:
            created = datetime.strptime(bill_date, "%Y-%m-%d")
        except ValueError:
            continue
        week_key = created.isocalendar()[:2]
        weekly[bc][week_key] += qty
        m = meta.setdefault(bc, {
            "barcode": bc, "design_no": row.get("design_no", ""), "size": row.get("size", ""),
            "division": row.get("division", ""), "section": row.get("section", ""), "department": row.get("department", ""),
            "vendor_name": row.get("vendor", ""), "total_qty": 0.0, "total_revenue": 0.0,
        })
        m["total_qty"] += qty
        m["total_revenue"] += float(row.get("net_amt") or 0)

    # The endpoint returns only the requested best sellers. Fetching all
    # Product Master rows and constructing every forecast row before slicing
    # made Purchase Plan time out on Citimart's one-vCPU server.
    selected_barcodes = sorted(
        weekly.keys(), key=lambda bc: meta[bc]["total_qty"], reverse=True
    )[:limit]
    product_metadata: Dict[str, dict] = {}
    if selected_barcodes:
        async for product in product_collection.find(
            {"tenant_id": tenant_id, "barcode": {"$in": selected_barcodes}},
            {"barcode": 1, "sku": 1, "product_name": 1, "division": 1, "section": 1, "department": 1, "vendor_name": 1, "cost_price": 1},
        ):
            bc = (product.get("barcode") or "").strip()
            if bc:
                product_metadata[bc] = product

    rows: List[dict] = []
    for bc in selected_barcodes:
        weeks = weekly[bc]
        m = meta[bc]
        master = product_metadata.get(bc) or {}
        ordered = [weeks[k] for k in sorted(weeks.keys())]
        weeks_active = len(ordered)
        avg_weekly_qty = m["total_qty"] / weeks_active if weeks_active else 0.0
        recent = ordered[-3:]
        forecast_next_period_qty = sum(recent) / len(recent) if recent else 0.0

        trend = "stable"
        if weeks_active >= 4:
            half = weeks_active // 2
            earlier_avg = sum(ordered[:half]) / half if half else 0.0
            later_avg = sum(ordered[half:]) / (weeks_active - half) if (weeks_active - half) else 0.0
            if later_avg > earlier_avg * 1.15:
                trend = "rising"
            elif later_avg < earlier_avg * 0.85:
                trend = "falling"

        avg_price = m["total_revenue"] / m["total_qty"] if m["total_qty"] else 0.0
        avg_cost = float(master.get("cost_price") or 0)
        display_name = master.get("product_name") or m["design_no"] or bc

        rows.append({
            "barcode": bc, "stock_identity": bc,
            "name": display_name, "source_name": m["design_no"],
            "sku": master.get("sku") or "",
            "division": master.get("division") or m["division"],
            "section": master.get("section") or m["section"],
            "department": master.get("department") or m["department"],
            "design_no": m["design_no"], "brand": "", "style": "", "product_type": "",
            "size": m["size"],
            "vendor_name": master.get("vendor_name") or m["vendor_name"],
            "vendor_linked": False,
            "weeks_active": weeks_active,
            "total_qty_sold": round(m["total_qty"], 2),
            "avg_weekly_qty": round(avg_weekly_qty, 2),
            "forecast_next_period_qty": round(forecast_next_period_qty, 2),
            "trend": trend,
            "avg_selling_price": round(avg_price, 2),
            "avg_cost_price": round(avg_cost, 2),
            "margin_per_unit": round(avg_price - avg_cost, 2),
        })

    return rows


async def _compute_demand_forecast(tenant_id: str, store_id: Optional[str], lookback_days: int, limit: int) -> List[dict]:
    if tenant_id == "citimart":
        return await _compute_citimart_demand_forecast(tenant_id, store_id, lookback_days, limit)
    since = datetime.utcnow() - timedelta(days=max(1, lookback_days))
    match: Dict[str, Any] = {"tenant_id": tenant_id, "type": "sale", "created_at": {"$gte": since}}
    if store_id:
        match["store_id"] = store_id

    barcode_aliases = await _barcode_identity_aliases(tenant_id)
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    async for inventory in inventory_collection.find({"tenant_id": tenant_id}, {"barcode": 1, "stock_identity": 1, "product_id": 1, "variant_id": 1, "design_no": 1, "material_code": 1, "sku": 1, "vendor_barcode": 1, "barcode_policy": 1}).batch_size(2000):
        barcode = (inventory.get("barcode") or "").strip()
        identity = inventory.get("stock_identity") or barcode_aliases.get(barcode) or stock_identity(inventory)
        if barcode and identity:
            barcode_aliases[barcode] = identity

    # Same GRN-first vendor attribution Purchase Plan/Vendor Ranking already
    # use — without this, a product whose real vendor is only recorded on a
    # posted GRN (not the Product Master's own vendor_name field) shows up
    # there but not here, so the two tabs' vendor filter lists disagree.
    grn_vendor_by_identity: Dict[str, str] = {}
    if is_raphaaa_tenant(tenant_id):
        grn_costs = await _latest_grn_costs(tenant_id, barcode_aliases)
        grn_vendor_by_identity = {identity: info["vendor_name"] for identity, info in grn_costs.items() if info.get("vendor_name")}

    weekly: Dict[str, Dict[tuple, float]] = defaultdict(lambda: defaultdict(float))
    meta: Dict[str, Dict[str, Any]] = {}

    async for doc in sales_collection.find(match, {"items": 1, "created_at": 1}).sort("created_at", 1).batch_size(2000):
        created = doc.get("created_at")
        if not isinstance(created, datetime):
            continue
        week_key = created.isocalendar()[:2]  # (iso_year, iso_week) — sorts correctly as a tuple
        for item in doc.get("items", []):
            bc = (item.get("barcode") or "").strip()
            if not bc:
                continue
            identity = item.get("stock_identity") or barcode_aliases.get(bc) or stock_identity(item) or f"barcode:{bc.lower()}"
            qty = float(item.get("qty") or 0)
            price = float(item.get("price") or 0)
            cost = float(item.get("cost_price") or 0)
            weekly[identity][week_key] += qty
            m = meta.setdefault(identity, {
                "barcode": bc, "stock_identity": identity,
                "name": item.get("name", ""), "sku": item.get("sku", ""),
                "division": item.get("division", ""), "total_qty": 0.0,
                "total_revenue": 0.0, "total_cost": 0.0,
            })
            m["total_qty"] += qty
            m["total_revenue"] += qty * price
            m["total_cost"] += qty * cost

    rows: List[dict] = []
    for identity, weeks in weekly.items():
        m = meta[identity]
        bc = m["barcode"]
        master = product_metadata.get(bc) or {}
        ordered = [weeks[k] for k in sorted(weeks.keys())]
        weeks_active = len(ordered)
        avg_weekly_qty = m["total_qty"] / weeks_active if weeks_active else 0.0
        recent = ordered[-3:]
        forecast_next_period_qty = sum(recent) / len(recent) if recent else 0.0

        trend = "stable"
        if weeks_active >= 4:
            half = weeks_active // 2
            earlier_avg = sum(ordered[:half]) / half if half else 0.0
            later_avg = sum(ordered[half:]) / (weeks_active - half) if (weeks_active - half) else 0.0
            if later_avg > earlier_avg * 1.15:
                trend = "rising"
            elif later_avg < earlier_avg * 0.85:
                trend = "falling"

        avg_price = m["total_revenue"] / m["total_qty"] if m["total_qty"] else 0.0
        avg_cost = m["total_cost"] / m["total_qty"] if m["total_qty"] else 0.0
        if not avg_cost and master:
            avg_cost = float(master.get("cost_price") or 0)
        if not avg_cost:
            product = await product_collection.find_one({"barcode": bc, "tenant_id": tenant_id}, {"cost_price": 1})
            avg_cost = float((product or {}).get("cost_price") or 0)

        display_name = m["name"]
        master_context = {}
        if master:
            master_context = _raphaaa_master_context(master)
            display_name = master_context["name"]

        rows.append({
            "barcode": bc, "stock_identity": identity,
            "name": display_name,
            "source_name": m["name"],
            "sku": master_context.get("sku") or m["sku"],
            "division": master_context.get("division") or m["division"],
            "section": master_context.get("section", ""),
            "department": master_context.get("department", ""),
            "design_no": master_context.get("design_no", ""),
            "brand": master_context.get("brand", ""),
            "style": master_context.get("style", ""),
            "product_type": master_context.get("product_type", ""),
            "size": master_context.get("size", ""),
            "vendor_name": grn_vendor_by_identity.get(identity) or master_context.get("vendor_name", ""),
            "vendor_linked": master_context.get("vendor_linked", False),
            "weeks_active": weeks_active,
            "total_qty_sold": round(m["total_qty"], 2),
            "avg_weekly_qty": round(avg_weekly_qty, 2),
            "forecast_next_period_qty": round(forecast_next_period_qty, 2),
            "trend": trend,
            "avg_selling_price": round(avg_price, 2),
            "avg_cost_price": round(avg_cost, 2),
            "margin_per_unit": round(avg_price - avg_cost, 2),
        })

    rows.sort(key=lambda r: r["total_qty_sold"], reverse=True)
    return rows[:limit]


@router.get("/demand-forecast")
async def get_demand_forecast(
    store_id: Optional[str] = Query(None),
    lookback_days: int = Query(90, ge=7, le=365),
    limit: int = Query(50, ge=1, le=1000),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    rows = await _compute_demand_forecast(ctx["tenant_id"], store_id, lookback_days, limit)
    return {
        "status": "success", "lookback_days": lookback_days, "store_id": store_id,
        "count": len(rows), "method": "simple_moving_average_last_3_weeks",
        "data": rows,
    }


# ═══════════════════════════════════════════════════════════════════════════
# VENDOR RANKING — price + MOQ + this tenant's own order history with them
# ═══════════════════════════════════════════════════════════════════════════

async def _fulfillment_stats(tenant_id: str, vendor_id_str: str) -> dict:
    """Real fulfillment signal from this tenant's own PO -> GRN history with
    the vendor — not a generic vendor rating. po_id/vendor_id are stored as
    strings on purchaseorders_collection (not ObjectId), matched as-is."""
    pos = await purchaseorders_collection.find(
        {"tenant_id": tenant_id, "vendor_id": vendor_id_str}, {"createdAt": 1}
    ).to_list(length=500)
    if not pos:
        return {"po_count": 0, "avg_fulfillment_days": None, "has_history": False}

    po_created = {str(po["_id"]): po.get("createdAt") for po in pos}
    grns = await grn_collection.find(
        {"tenant_id": tenant_id, "po_id": {"$in": list(po_created.keys())}}, {"po_id": 1, "createdAt": 1}
    ).to_list(length=500)

    lead_times = []
    for grn in grns:
        po_date = po_created.get(grn.get("po_id"))
        grn_date = grn.get("createdAt")
        if isinstance(po_date, datetime) and isinstance(grn_date, datetime) and grn_date >= po_date:
            lead_times.append((grn_date - po_date).days)

    return {
        "po_count": len(pos),
        "avg_fulfillment_days": round(sum(lead_times) / len(lead_times), 1) if lead_times else None,
        "has_history": True,
    }


def _normalize_low_is_better(value: float, values: List[float]) -> float:
    """0-100, 100 = lowest (best) in the candidate set."""
    lo, hi = min(values), max(values)
    if hi == lo:
        return 100.0
    return 100.0 * (hi - value) / (hi - lo)


@router.get("/vendor-ranking/citimart")
async def get_citimart_vendor_ranking(
    days: int = Query(90, ge=7, le=365),
    limit: int = Query(100, ge=1, le=500),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    """Rank Citimart's imported vendors by actual full-price sell-through.

    Citimart's vendor names come from its Day-wise Sales file; they are not
    vendor catalogue listings. Sending Citimart through the generic catalogue
    search therefore returned nothing even with tens of thousands of sales.
    """
    if ctx["tenant_id"] != "citimart":
        raise HTTPException(status_code=404, detail="This sales ranking is available only for the Citimart tenant.")

    today = datetime.utcnow().date().isoformat()
    cutoff = (datetime.utcnow() - timedelta(days=days)).date().isoformat()
    by_vendor: Dict[str, dict] = {}
    cursor = citimart_sales_import_collection.find(
        {
            "tenant_id": "citimart",
            "bill_date": {"$gte": cutoff, "$lte": today},
            "bill_qty": {"$gt": 0},
            "vendor": {"$nin": ["", None]},
        },
        {"vendor": 1, "bill_qty": 1, "gr_amt": 1, "net_amt": 1, "barcode": 1, "item_code": 1, "design_no": 1},
    )
    async for sale in cursor:
        vendor_name = (sale.get("vendor") or "").strip()
        if not vendor_name:
            continue
        qty = float(sale.get("bill_qty") or 0)
        gross = float(sale.get("gr_amt") or 0)
        net = float(sale.get("net_amt") or 0)
        is_promo = gross > 0 and max(0.0, gross - net) > 0.5
        row = by_vendor.setdefault(vendor_name, {
            "vendor_name": vendor_name, "full_price_qty": 0.0, "full_price_sales": 0.0,
            "promo_qty": 0.0, "promo_sales": 0.0, "items": set(), "designs": set(),
        })
        if is_promo:
            row["promo_qty"] += qty
            row["promo_sales"] += net
        else:
            row["full_price_qty"] += qty
            row["full_price_sales"] += net
        identity = (sale.get("barcode") or sale.get("item_code") or "").strip()
        if identity:
            row["items"].add(identity)
        design = (sale.get("design_no") or "").strip()
        if design:
            row["designs"].add(design)

    ranked = []
    for row in by_vendor.values():
        total_qty = row["full_price_qty"] + row["promo_qty"]
        ranked.append({
            "vendor_name": row["vendor_name"],
            "full_price_qty": round(row["full_price_qty"], 2),
            "full_price_sales": round(row["full_price_sales"], 2),
            "promo_qty": round(row["promo_qty"], 2),
            "promo_sales": round(row["promo_sales"], 2),
            "total_qty": round(total_qty, 2),
            "total_sales": round(row["full_price_sales"] + row["promo_sales"], 2),
            "promo_share_pct": round(row["promo_qty"] / total_qty * 100, 1) if total_qty else 0.0,
            "item_count": len(row["items"]), "design_count": len(row["designs"]),
        })
    ranked.sort(key=lambda row: (-row["full_price_qty"], -row["full_price_sales"], row["vendor_name"].lower()))
    for index, row in enumerate(ranked[:limit], start=1):
        row["rank"] = index
    return {
        "status": "success", "days": days, "from_date": cutoff, "to_date": today,
        "count": min(len(ranked), limit), "total_vendors": len(ranked), "data": ranked[:limit],
        "ranking_basis": "Full-price quantity sold; promotion quantity is displayed but excluded from rank.",
    }


@router.get("/vendor-ranking")
async def get_vendor_ranking(
    q: Optional[str] = Query(None, description="Match against item_name or category"),
    limit: int = Query(20, ge=1, le=100),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not q or not q.strip():
        raise HTTPException(status_code=400, detail="Provide a product name or category to rank vendors for (q).")
    tenant_id = ctx["tenant_id"]
    pattern = {"$regex": q.strip(), "$options": "i"}
    candidates = await vendor_catalogue_collection.find({
        "active": True, "$or": [{"item_name": pattern}, {"category": pattern}],
    }).to_list(length=200)
    if not candidates:
        return {"status": "success", "query": q, "count": 0, "data": []}

    vendor_ids = {str(c["vendor_id"]) for c in candidates}
    approved_links = await vendor_tenant_links_collection.find({
        "tenant_id": tenant_id, "status": "Approved", "vendor_id": {"$in": [ObjectId(v) for v in vendor_ids]},
    }).to_list(length=200)
    approved_ids = {str(link["vendor_id"]) for link in approved_links}

    # Only vendors with an Approved relationship to this tenant are ranked —
    # same gate every other purchasing flow in RMS enforces (PO creation,
    # WhatsApp order resolution). A cheaper unapproved vendor is not a
    # purchasing option yet, so it doesn't belong in a purchase ranking.
    approved_candidates = [c for c in candidates if str(c["vendor_id"]) in approved_ids]
    if not approved_candidates:
        return {
            "status": "success", "query": q, "count": 0, "data": [],
            "note": f"{len(candidates)} matching catalogue item(s) found, but none from a vendor with an Approved relationship to your business yet.",
        }

    prices = [c.get("price_range_min", 0) or 0 for c in approved_candidates]
    moqs = [c.get("moq", 0) or 0 for c in approved_candidates]

    # Bug fix: rows only ever carried vendor_id (an ObjectId string), never
    # a human-readable name — there was no way to tell from the UI which
    # vendor a ranked row actually belonged to. vendor_catalogue_collection
    # doesn't store the vendor's name itself, only vendor_id, so it has to
    # be looked up from vendors_collection.
    vendor_oids = [ObjectId(v) for v in approved_ids]
    vendor_docs = await vendors_collection.find(
        {"_id": {"$in": vendor_oids}}, {"name": 1, "vendor_name": 1, "email": 1}
    ).to_list(length=len(vendor_oids))
    vendor_info = {
        str(v["_id"]): {
            "name": v.get("name") or v.get("vendor_name") or "Unnamed vendor",
            "email": v.get("email", ""),
        }
        for v in vendor_docs
    }

    fulfillment_cache: Dict[str, dict] = {}
    rows = []
    for c in approved_candidates:
        vendor_id_str = str(c["vendor_id"])
        if vendor_id_str not in fulfillment_cache:
            fulfillment_cache[vendor_id_str] = await _fulfillment_stats(tenant_id, vendor_id_str)
        fulfillment = fulfillment_cache[vendor_id_str]

        price_score = _normalize_low_is_better(c.get("price_range_min", 0) or 0, prices)
        moq_score = _normalize_low_is_better(c.get("moq", 0) or 0, moqs)
        history_score = 50.0 if not fulfillment["has_history"] else min(fulfillment["po_count"] / 5, 1) * 100

        final_score = round(price_score * 0.5 + moq_score * 0.2 + history_score * 0.3, 1)
        info = vendor_info.get(vendor_id_str, {"name": "Unnamed vendor", "email": ""})
        rows.append({
            "catalogue_item_id": str(c["_id"]),
            "vendor_id": vendor_id_str,
            "vendor_name": info["name"],
            "vendor_email": info["email"],
            "item_name": c.get("item_name", ""),
            "category": c.get("category", ""),
            "price_range_min": c.get("price_range_min", 0),
            "price_range_max": c.get("price_range_max", 0),
            "moq": c.get("moq", 0),
            "po_count_with_you": fulfillment["po_count"],
            "avg_fulfillment_days": fulfillment["avg_fulfillment_days"],
            "has_order_history": fulfillment["has_history"],
            "score": final_score,
        })

    rows.sort(key=lambda r: r["score"], reverse=True)
    return {"status": "success", "query": q, "count": len(rows), "data": rows[:limit]}


# ═══════════════════════════════════════════════════════════════════════════
# PURCHASE PLAN — budget-constrained, ranked by expected ROI
# ═══════════════════════════════════════════════════════════════════════════

class PurchasePlanRequest(BaseModel):
    budget_inr: float = Field(gt=0)
    store_id: Optional[str] = None
    lookback_days: int = Field(90, ge=7, le=365)


class RaphaaaPurchasePlanRequest(BaseModel):
    history_periods: int = Field(2, ge=2, le=10)
    period_mode: Literal["calendar_year", "seasonal_window"] = "calendar_year"
    season_start_month: int = Field(10, ge=1, le=12)
    season_end_month: int = Field(2, ge=1, le=12)


async def _barcode_stock_map(
    tenant_id: str, store_id: Optional[str], barcodes: Optional[List[str]] = None
) -> Dict[str, float]:
    """Current on-hand qty per barcode (not stock_identity) — used to net
    forecasted demand against what's already in stock before recommending a
    purchase quantity, so the plan doesn't tell you to buy something that's
    already sitting on the shelf/warehouse."""
    stock: Dict[str, float] = defaultdict(float)
    barcode_filter = {"$in": list({bc for bc in (barcodes or []) if bc})} if barcodes is not None else None
    if store_id:
        match: Dict[str, Any] = {"tenant_id": tenant_id, "store_id": store_id}
        if barcode_filter is not None:
            match["barcode"] = barcode_filter
        async for doc in store_stock_collection.find(match, {"barcode": 1, "stockQty": 1}).batch_size(2000):
            bc = (doc.get("barcode") or "").strip()
            if bc:
                stock[bc] += float(doc.get("stockQty") or 0)
    else:
        for collection in (inventory_collection, store_stock_collection):
            match = {"tenant_id": tenant_id}
            if barcode_filter is not None:
                match["barcode"] = barcode_filter
            async for doc in collection.find(match, {"barcode": 1, "stockQty": 1}).batch_size(2000):
                bc = (doc.get("barcode") or "").strip()
                if bc:
                    stock[bc] += float(doc.get("stockQty") or 0)
    return dict(stock)


def _lines_from_forecast(rows: List[dict], stock_map: Optional[Dict[str, float]] = None) -> List[dict]:
    """Shared by the interactive /purchase-plan endpoint and the automated
    restock draft below — same ROI-ranked line shape either way, the only
    difference is whether a budget then constrains it. stock_map nets off
    current on-hand qty (by barcode) from the forecasted demand first, so an
    item that's already fully stocked doesn't get recommended for purchase."""
    stock_map = stock_map or {}
    lines = []
    for row in rows:
        unit_cost = row["avg_cost_price"]
        if unit_cost <= 0 or row["forecast_next_period_qty"] <= 0:
            continue
        on_hand_qty = stock_map.get(row["barcode"], 0.0)
        net_demand_qty = row["forecast_next_period_qty"] - on_hand_qty
        if net_demand_qty <= 0:
            continue
        recommended_qty = max(1, math.ceil(net_demand_qty))
        line_cost = round(recommended_qty * unit_cost, 2)
        expected_profit = round(recommended_qty * row["margin_per_unit"], 2)
        roi = round(expected_profit / line_cost, 3) if line_cost else 0.0
        lines.append({
            "barcode": row["barcode"], "stock_identity": row.get("stock_identity", ""),
            "name": row["name"], "sku": row["sku"],
            "division": row.get("division", ""), "section": row.get("section", ""),
            "department": row.get("department", ""), "design_no": row.get("design_no", ""),
            "brand": row.get("brand", ""), "style": row.get("style", ""),
            "product_type": row.get("product_type", ""), "size": row.get("size", ""),
            "vendor_name": row.get("vendor_name", ""), "vendor_linked": row.get("vendor_linked", False),
            "on_hand_qty": round(on_hand_qty, 2),
            "recommended_qty": recommended_qty, "unit_cost": unit_cost,
            "line_cost": line_cost, "expected_profit": expected_profit, "roi": roi,
            "trend": row["trend"],
        })
    lines.sort(key=lambda l: l["roi"], reverse=True)
    return lines


async def _vendor_contact_map(vendor_names: List[str]) -> Dict[str, dict]:
    """vendor_name on a Citimart/stock-imported product is free text from the
    uploaded file, not a vendor_id link — so the only way to find a phone/
    email for the purchaser to actually call is a name match against
    vendors_collection (the real onboarded-vendor identities). A vendor that
    was never onboarded to RMS simply has no contact on file; callers show
    that plainly rather than guessing."""
    names = {n.strip() for n in vendor_names if n and n.strip()}
    if not names:
        return {}
    docs = await vendors_collection.find(
        {"$or": [{"name": {"$in": list(names)}}, {"brandName": {"$in": list(names)}}]},
        {"name": 1, "brandName": 1, "contactName": 1, "contactMobile": 1, "email": 1},
    ).to_list(length=len(names) * 2)
    out: Dict[str, dict] = {}
    for d in docs:
        contact = {"contact_name": d.get("contactName", ""), "phone": d.get("contactMobile", ""), "email": d.get("email", "")}
        for key in (d.get("name"), d.get("brandName")):
            if key:
                out[key.strip().lower()] = contact
    return out


@router.post("/purchase-plan")
async def build_purchase_plan(payload: PurchasePlanRequest, ctx: TenantCtx = Depends(_require_forecast_context)):
    forecast_rows = await _compute_demand_forecast(ctx["tenant_id"], payload.store_id, payload.lookback_days, limit=200)
    stock_map = await _barcode_stock_map(
        ctx["tenant_id"], payload.store_id, [row["barcode"] for row in forecast_rows]
    )
    lines = _lines_from_forecast(forecast_rows, stock_map)
    contact_map = await _vendor_contact_map([line["vendor_name"] for line in lines])
    for line in lines:
        contact = contact_map.get((line["vendor_name"] or "").strip().lower())
        line["vendor_contact_name"] = contact["contact_name"] if contact else ""
        line["vendor_phone"] = contact["phone"] if contact else ""
        line["vendor_email"] = contact["email"] if contact else ""
        line["vendor_contact_on_file"] = bool(contact)

    plan, running_total, skipped = [], 0.0, 0
    for line in lines:
        remaining = round(payload.budget_inr - running_total, 2)
        if remaining <= 0:
            skipped += 1
            continue
        if line["line_cost"] <= remaining:
            plan.append({**line, "partial": False})
            running_total += line["line_cost"]
        else:
            affordable_qty = math.floor(remaining / line["unit_cost"])
            if affordable_qty >= 1:
                partial_cost = round(affordable_qty * line["unit_cost"], 2)
                plan.append({
                    **line, "recommended_qty": affordable_qty, "line_cost": partial_cost,
                    "expected_profit": round(affordable_qty * (line["expected_profit"] / line["recommended_qty"]), 2),
                    "partial": True,
                })
                running_total += partial_cost
            else:
                skipped += 1

    return {
        "status": "success",
        "budget_inr": payload.budget_inr,
        "allocated_total": round(running_total, 2),
        "remaining_budget": round(payload.budget_inr - running_total, 2),
        "line_count": len(plan),
        "skipped_count": skipped,
        "lines": plan,
    }


def _purchase_plan_export_response(plan: dict, fmt: str):
    """Excel/PDF handoff for the purchaser — lines grouped by vendor (with
    whatever contact info RMS has on file for that vendor name) so the
    purchaser can go vendor-by-vendor placing orders, plus the budget summary
    at the top. Same two-format pattern as PO/GRC/vendor-ledger exports."""
    from fastapi.responses import StreamingResponse
    from io import BytesIO

    by_vendor: Dict[str, List[dict]] = defaultdict(list)
    for line in plan["lines"]:
        by_vendor[line["vendor_name"] or "Unknown / not on file"].append(line)
    vendor_groups = sorted(by_vendor.items(), key=lambda kv: sum(l["line_cost"] for l in kv[1]), reverse=True)

    if fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        wb = Workbook(); ws = wb.active; ws.title = "Purchase Plan"
        ws.append(["PURCHASE PLAN"])
        ws.append(["Budget", plan["budget_inr"]])
        ws.append(["Allocated", plan["allocated_total"]])
        ws.append(["Remaining", plan["remaining_budget"]])
        ws.append(["Lines", plan["line_count"], "Skipped (budget exhausted)", plan["skipped_count"]])
        ws.append([])

        header = ["Vendor", "Contact name", "Phone", "Email", "Product", "SKU", "Design No", "On hand", "Qty to buy", "Unit cost", "Line cost", "Expected profit", "ROI", "Trend"]
        for vendor_name, vendor_lines in vendor_groups:
            on_file = vendor_lines[0]["vendor_contact_on_file"]
            vendor_total = sum(l["line_cost"] for l in vendor_lines)
            ws.append([f"VENDOR: {vendor_name}", "" if on_file else "No contact on file — vendor not onboarded to RMS yet", "", "", "", "", "", "", "", "", "Total:", round(vendor_total, 2)])
            vendor_row = ws.max_row
            ws.cell(vendor_row, 1).font = Font(bold=True, color="FFFFFF"); ws.cell(vendor_row, 1).fill = PatternFill("solid", fgColor="4F46E5")
            if not on_file:
                ws.cell(vendor_row, 2).font = Font(italic=True, color="B91C1C")
            ws.append(header)
            header_row = ws.max_row
            for cell in ws[header_row]:
                cell.font = Font(bold=True); cell.fill = PatternFill("solid", fgColor="E0E7FF")
            for l in vendor_lines:
                ws.append([
                    vendor_name, l["vendor_contact_name"], l["vendor_phone"], l["vendor_email"],
                    l["name"], l["sku"], l.get("design_no", ""), l["on_hand_qty"], l["recommended_qty"],
                    l["unit_cost"], l["line_cost"], l["expected_profit"], l["roi"], l["trend"],
                ])
            ws.append([])
        for column in ws.columns:
            ws.column_dimensions[column[0].column_letter].width = min(max((len(str(c.value or "")) for c in column), default=10) + 3, 42)
        buf = BytesIO(); wb.save(buf); buf.seek(0)
        return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": 'attachment; filename="purchase-plan.xlsx"'})

    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    buf = BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=15 * mm, rightMargin=15 * mm, topMargin=16 * mm, bottomMargin=16 * mm)
    styles = getSampleStyleSheet()
    title = ParagraphStyle("PurchasePlanTitle", parent=styles["Heading1"], textColor=colors.HexColor("#4F46E5"))
    elements = [
        Paragraph("Purchase Plan", title),
        Paragraph(
            f"Budget: {plan['budget_inr']:,.2f} &nbsp;|&nbsp; Allocated: {plan['allocated_total']:,.2f} &nbsp;|&nbsp; "
            f"Remaining: {plan['remaining_budget']:,.2f} &nbsp;|&nbsp; Lines: {plan['line_count']} &nbsp;|&nbsp; Skipped: {plan['skipped_count']}",
            styles["Normal"],
        ),
        Spacer(1, 6 * mm),
    ]
    for vendor_name, vendor_lines in vendor_groups:
        on_file = vendor_lines[0]["vendor_contact_on_file"]
        contact_bits = vendor_lines[0]
        contact_line = (
            f"Contact: {contact_bits['vendor_contact_name'] or '-'} &nbsp;|&nbsp; Phone: {contact_bits['vendor_phone'] or '-'} "
            f"&nbsp;|&nbsp; Email: {contact_bits['vendor_email'] or '-'}"
        ) if on_file else "No contact on file — this vendor has not been onboarded to RMS yet."
        elements.append(Paragraph(f"Vendor: {vendor_name}", styles["Heading3"]))
        elements.append(Paragraph(contact_line, styles["Normal"]))
        data = [["Product", "SKU", "On hand", "Qty", "Unit cost", "Line cost", "ROI", "Trend"]]
        for l in vendor_lines:
            data.append([l["name"][:40], l["sku"], l["on_hand_qty"], l["recommended_qty"], f"{l['unit_cost']:,.2f}", f"{l['line_cost']:,.2f}", l["roi"], l["trend"]])
        table = Table(data, repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#4F46E5")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTSIZE", (0, 0), (-1, -1), 8), ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
        ]))
        elements.append(table)
        elements.append(Spacer(1, 6 * mm))
    doc.build(elements)
    buf.seek(0)
    return StreamingResponse(buf, media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="purchase-plan.pdf"'})


@router.get("/purchase-plan/download")
async def download_purchase_plan(
    budget_inr: float = Query(..., gt=0),
    store_id: Optional[str] = Query(None),
    lookback_days: int = Query(90, ge=7, le=365),
    format: str = Query("xlsx", pattern="^(xlsx|pdf)$"),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    payload = PurchasePlanRequest(budget_inr=budget_inr, store_id=store_id, lookback_days=lookback_days)
    plan = await build_purchase_plan(payload, ctx)
    return _purchase_plan_export_response(plan, format)


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _promotion_names(document: dict, item: dict) -> List[str]:
    names: List[str] = []
    for source in (document, item):
        for key in (
            "promotion_name", "promo_name", "campaign_name", "offer_name",
            "coupon_code", "promotionName", "promoName", "offerName", "couponCode",
        ):
            value = source.get(key)
            if value not in (None, ""):
                names.append(str(value).strip())
    return [name for name in names if name]


def _promotion_type(document: dict, item: dict) -> str:
    for source in (item, document):
        for key in ("promotion_type", "promo_type", "promotionType", "promoType"):
            value = str(source.get(key) or "").strip()
            if value:
                return value
    return "Not specified"


async def _tenant_stock_map(tenant_id: str, aliases: Dict[str, str]) -> Dict[str, float]:
    """Recorded on-hand at central plus stores, without changing either ledger."""
    totals: Dict[str, float] = defaultdict(float)
    projection = {
        "barcode": 1, "stockQty": 1, "stock_identity": 1, "product_id": 1,
        "variant_id": 1, "design_no": 1, "material_code": 1, "sku": 1,
        "vendor_barcode": 1, "barcode_policy": 1,
    }
    for collection in (inventory_collection, store_stock_collection):
        async for doc in collection.find({"tenant_id": tenant_id}, projection).batch_size(2000):
            barcode = str(doc.get("barcode") or "").strip()
            identity = (
                doc.get("stock_identity") or aliases.get(barcode) or stock_identity(doc)
                or (f"barcode:{barcode.lower()}" if barcode else "")
            )
            if identity:
                totals[identity] += _number(doc.get("stockQty"))
    return dict(totals)


async def _tenant_stock_ageing_map(tenant_id: str, aliases: Dict[str, str]) -> Dict[str, tuple]:
    """Fresh vs aged on-hand, per stock identity — from the freshQty/agedQty/
    agedAvgMonths fields the Raphaaa Data Hub stock import writes (CATEGORY6/
    Ageing, parsed as an "MM/YY" receipt month). A stock doc without those
    fields yet (written before this shipped, or by a non-Data-Hub flow) is
    treated as entirely fresh — never labelled "aged" on data we don't
    actually have. Returns {identity: (fresh_qty, aged_qty, aged_avg_months)};
    aged_avg_months is a qty-weighted average across central+stores, None
    when there's no aged stock to average.
    """
    totals: Dict[str, list] = defaultdict(lambda: [0.0, 0.0, 0.0])
    projection = {
        "barcode": 1, "stockQty": 1, "freshQty": 1, "agedQty": 1, "agedAvgMonths": 1,
        "stock_identity": 1, "product_id": 1, "variant_id": 1, "design_no": 1,
        "material_code": 1, "sku": 1, "vendor_barcode": 1, "barcode_policy": 1,
    }
    for collection in (inventory_collection, store_stock_collection):
        async for doc in collection.find({"tenant_id": tenant_id}, projection).batch_size(2000):
            barcode = str(doc.get("barcode") or "").strip()
            identity = (
                doc.get("stock_identity") or aliases.get(barcode) or stock_identity(doc)
                or (f"barcode:{barcode.lower()}" if barcode else "")
            )
            if not identity:
                continue
            if "freshQty" in doc or "agedQty" in doc:
                fresh, aged = _number(doc.get("freshQty")), _number(doc.get("agedQty"))
                avg_months = _number(doc.get("agedAvgMonths"))
            else:
                fresh, aged, avg_months = _number(doc.get("stockQty")), 0.0, 0.0
            totals[identity][0] += fresh
            totals[identity][1] += aged
            totals[identity][2] += aged * avg_months
    return {
        identity: (values[0], values[1], round(values[2] / values[1], 1) if values[1] > 0 else None)
        for identity, values in totals.items()
    }


async def _latest_grn_costs(tenant_id: str, aliases: Dict[str, str]) -> Dict[str, dict]:
    """Latest posted receiving rate and supplier at the same stock identity."""
    result: Dict[str, dict] = {}
    cursor = grn_collection.find(
        {"tenant_id": tenant_id, "status": "Posted"},
        {"items": 1, "vendorName": 1, "createdAt": 1, "grnNo": 1},
    ).sort("createdAt", 1).batch_size(2000)
    async for grn in cursor:
        for item in grn.get("items") or []:
            barcode = str(item.get("barcode") or item.get("_effective_barcode") or "").strip()
            identity = (
                item.get("stock_identity") or aliases.get(barcode) or stock_identity(item)
                or (f"barcode:{barcode.lower()}" if barcode else "")
            )
            rate = _number(item.get("rate"))
            if identity and rate > 0:
                result[identity] = {
                    "unit_cost": rate, "cost_source": "Latest posted GRN",
                    "vendor_name": str(grn.get("vendorName") or "").strip(),
                    "grn_no": str(grn.get("grnNo") or "").strip(),
                }
    return result


async def _compute_raphaaa_purchase_plan(tenant_id: str, payload: RaphaaaPurchasePlanRequest) -> dict:
    now = datetime.utcnow()
    periods = completed_periods(
        now, payload.history_periods, payload.period_mode,
        payload.season_start_month, payload.season_end_month,
    )
    if len(periods) < 2:
        raise HTTPException(status_code=400, detail="At least two completed comparable periods are required.")

    aliases = await _barcode_identity_aliases(tenant_id)
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    stock_by_identity = await _tenant_stock_map(tenant_id, aliases)
    ageing_by_identity = await _tenant_stock_ageing_map(tenant_id, aliases)
    grn_costs = await _latest_grn_costs(tenant_id, aliases)
    period_keys = [period["key"] for period in periods]
    rows: Dict[str, dict] = {}
    match: Dict[str, Any] = {
        "tenant_id": tenant_id,
        "type": {"$in": ["sale", "return"]},
        "created_at": {"$gte": periods[0]["start"], "$lt": periods[-1]["end"]},
    }
    cursor = sales_collection.find(match, {
        "type": 1, "created_at": 1, "items": 1, "summary": 1,
        "applied_offer": 1, "discount_pct": 1, "appliedOffer": 1, "discount": 1,
        "promotion_name": 1, "promotion_type": 1, "promo_name": 1,
        "campaign_name": 1, "offer_name": 1, "coupon_code": 1,
    }).sort("created_at", 1).batch_size(2000)

    invoice_count = 0
    named_promotion_lines = 0
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        period_key = period_for_date(created_at, periods)
        if not period_key:
            continue
        invoice_count += 1
        sign = -1.0 if sale.get("type") == "return" else 1.0
        items = sale.get("items") or []
        item_gross_values = []
        for item in items:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            explicit_gross = _number(item.get("gross_amount") or item.get("grossAmount"))
            line_total = abs(_number(item.get("total")))
            item_gross_values.append(explicit_gross or line_total or qty * _number(item.get("price")))
        bill_gross = sum(item_gross_values)
        summary = sale.get("summary") or {}
        bill_discount = _number(summary.get("total_savings") or summary.get("totalSavings"))
        if bill_discount <= 0:
            summary_gross = _number(summary.get("total_sale") or summary.get("totalSale"))
            summary_net = _number(summary.get("net_payable") or summary.get("netPayable"))
            if summary_gross > summary_net > 0:
                bill_discount = summary_gross - summary_net
            else:
                bill_discount = _number(sale.get("applied_offer") or sale.get("appliedOffer"))
                bill_discount += bill_gross * _number(sale.get("discount_pct") or sale.get("discount")) / 100

        for index, item in enumerate(items):
            barcode = str(item.get("barcode") or "").strip()
            if not barcode:
                continue
            identity = (
                item.get("stock_identity") or aliases.get(barcode) or stock_identity(item)
                or f"barcode:{barcode.lower()}"
            )
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            gross = item_gross_values[index]
            explicit_net_raw = item.get("net_amount", item.get("netAmount"))
            if explicit_net_raw not in (None, ""):
                net = max(0.0, _number(explicit_net_raw))
                discount_amount = max(0.0, gross - net)
            else:
                allocated_discount = (bill_discount * gross / bill_gross) if bill_gross > 0 else 0.0
                discount_amount = min(gross, max(0.0, allocated_discount))
                net = max(0.0, gross - discount_amount)

            record = rows.setdefault(identity, {
                "stock_identity": identity, "barcode": barcode,
                "name": item.get("name") or barcode, "source_name": item.get("name") or "",
                "sku": item.get("sku") or "", "division": item.get("division") or "",
                "section": item.get("section") or "", "department": item.get("department") or "",
                "quantities_by_period": {key: 0.0 for key in period_keys},
                "gross_sales": 0.0, "net_sales": 0.0, "discount_amount": 0.0,
                "cost_total": 0.0, "cost_qty": 0.0, "promotion_names": set(),
                "promotion_breakdown": defaultdict(
                    lambda: {"qty": 0.0, "gross_sales": 0.0, "net_sales": 0.0, "discount_amount": 0.0}
                ),
            })
            record["quantities_by_period"][period_key] += sign * qty
            record["gross_sales"] += sign * gross
            record["net_sales"] += sign * net
            record["discount_amount"] += sign * discount_amount
            cost = _number(item.get("cost_price"))
            if cost > 0 and sign > 0:
                record["cost_total"] += qty * cost
                record["cost_qty"] += qty
            names = _promotion_names(sale, item)
            if names:
                named_promotion_lines += 1
                record["promotion_names"].update(names)
            label = promotion_label(names, discount_amount)
            promo_type = _promotion_type(sale, item)
            promo = record["promotion_breakdown"][(label, promo_type)]
            promo["qty"] += sign * qty
            promo["gross_sales"] += sign * gross
            promo["net_sales"] += sign * net
            promo["discount_amount"] += sign * discount_amount

    result_lines: List[dict] = []
    promotion_rows: List[dict] = []
    for identity, record in rows.items():
        barcode = record["barcode"]
        master = product_metadata.get(barcode) or {}
        context = _raphaaa_master_context(master) if master else {}
        grn = grn_costs.get(identity) or {}
        average_snapshot_cost = record["cost_total"] / record["cost_qty"] if record["cost_qty"] else 0.0
        master_cost = _number(master.get("cost_price"))
        unit_cost = _number(grn.get("unit_cost")) or master_cost or average_snapshot_cost
        cost_source = grn.get("cost_source") or (
            "Product Master" if master_cost else
            "Historical sales snapshot" if average_snapshot_cost else "Unavailable"
        )
        vendor_name = grn.get("vendor_name") or context.get("vendor_name") or master.get("vendor_name") or ""
        total_qty = sum(record["quantities_by_period"].values())
        avg_selling_price = (
            record["net_sales"] / total_qty if total_qty > 0
            else _number(master.get("selling_price") or master.get("mrp"))
        )
        fresh_qty, aged_qty, aged_avg_months = ageing_by_identity.get(
            identity, (stock_by_identity.get(identity, 0), 0.0, None)
        )
        calculation = build_purchase_math(
            record["quantities_by_period"], fresh_qty,
            unit_cost, avg_selling_price, aged_stock=aged_qty,
        )
        calculation["aged_avg_months"] = aged_avg_months
        quantities = {
            key: round(max(0.0, value), 2)
            for key, value in record["quantities_by_period"].items()
        }
        periods_with_sales = sum(1 for value in quantities.values() if value > 0)
        line = {
            "barcode": barcode, "stock_identity": identity,
            "name": context.get("name") or record["name"],
            "source_name": record["source_name"],
            "sku": context.get("sku") or record["sku"],
            "division": context.get("division") or record["division"],
            "section": context.get("section") or record["section"],
            "department": context.get("department") or record["department"],
            "design_no": context.get("design_no", ""), "brand": context.get("brand", ""),
            "style": context.get("style", ""), "product_type": context.get("product_type", ""),
            "size": context.get("size", ""), "vendor_name": vendor_name,
            "vendor_linked": context.get("vendor_linked", False),
            "quantities_by_period": quantities,
            "gross_sales": round(max(0.0, record["gross_sales"]), 2),
            "discount_amount": round(max(0.0, record["discount_amount"]), 2),
            "net_sales": round(max(0.0, record["net_sales"]), 2),
            "avg_selling_price": round(max(0.0, avg_selling_price), 2),
            "promotion": promotion_label(list(record["promotion_names"]), record["discount_amount"]),
            "periods_with_sales": periods_with_sales,
            "confidence": "High" if periods_with_sales >= 2 else "Limited history",
            "cost_source": cost_source, "cost_reference": grn.get("grn_no", ""),
            **calculation,
        }
        result_lines.append(line)
        for (promo_name, promo_type), promo in record["promotion_breakdown"].items():
            promotion_rows.append({
                "promotion": promo_name,
                "promotion_type": promo_type,
                "vendor_name": vendor_name or "Vendor unavailable",
                "name": line["name"], "design_no": line["design_no"], "barcode": barcode,
                "qty": round(max(0.0, promo["qty"]), 2),
                "gross_sales": round(max(0.0, promo["gross_sales"]), 2),
                "discount_amount": round(max(0.0, promo["discount_amount"]), 2),
                "net_sales": round(max(0.0, promo["net_sales"]), 2),
            })

    result_lines.sort(
        key=lambda line: (line["final_purchase_qty"], line["net_sales"]), reverse=True
    )
    vendor_map: Dict[str, dict] = {}
    for line in result_lines:
        vendor = line["vendor_name"] or "Vendor unavailable"
        row = vendor_map.setdefault(vendor, {
            "vendor_name": vendor, "product_count": 0, "units_sold": 0.0,
            "gross_sales": 0.0, "discount_amount": 0.0, "net_sales": 0.0,
            "final_purchase_qty": 0, "estimated_purchase_amount": 0.0,
        })
        row["product_count"] += 1
        row["units_sold"] += sum(line["quantities_by_period"].values())
        for field in ("gross_sales", "discount_amount", "net_sales", "estimated_purchase_amount"):
            row[field] += line[field]
        row["final_purchase_qty"] += line["final_purchase_qty"]

    vendor_performance = []
    for row in vendor_map.values():
        vendor_performance.append({
            **row,
            "units_sold": round(row["units_sold"], 2),
            "gross_sales": round(row["gross_sales"], 2),
            "discount_amount": round(row["discount_amount"], 2),
            "net_sales": round(row["net_sales"], 2),
            "estimated_purchase_amount": round(row["estimated_purchase_amount"], 2),
        })
    vendor_performance.sort(key=lambda row: row["net_sales"], reverse=True)

    return {
        "status": "success", "tenant_id": tenant_id, "generated_at": now,
        "policy": {
            "code": RAPHAAA_POLICY_CODE,
            "name": "Raphaaa peak-period purchase plan",
            "history_periods": payload.history_periods,
            "period_mode": payload.period_mode,
            "season_start_month": payload.season_start_month if payload.period_mode == "seasonal_window" else None,
            "season_end_month": payload.season_end_month if payload.period_mode == "seasonal_window" else None,
            "uplift_pct": RAPHAAA_UPLIFT_PCT,
            "stock_credit_pct": RAPHAAA_STOCK_CREDIT_PCT,
            "fresh_max_months": RAPHAAA_FRESH_MAX_MONTHS,
            "formula": "PQ = ceil(max(period sales) × 1.18); final = max(0, ceil(PQ − fresh on-hand × 0.50)). Aged stock (CATEGORY6/Ageing older than fresh_max_months) is reported but never credited.",
        },
        "periods": [
            {**period, "start": period["start"].isoformat(), "end_exclusive": period["end"].isoformat()}
            for period in periods
        ],
        "data_quality": {
            "invoice_count": invoice_count, "product_count": len(result_lines),
            "named_promotion_lines": named_promotion_lines,
            "promotion_name_available": named_promotion_lines > 0,
            "stock_basis": "Recorded on-hand: central inventory plus all store stock",
            "stock_caveat": "Damaged, quarantined and reserved stock can only be excluded when those quantities are recorded separately.",
            "vendor_caveat": "Historical vendor attribution uses latest posted GRN first, then current Product Master. Unlinked imported vendor names remain marked unlinked.",
        },
        "summary": {
            "recommended_products": sum(1 for line in result_lines if line["final_purchase_qty"] > 0),
            "final_purchase_qty": sum(line["final_purchase_qty"] for line in result_lines),
            "estimated_purchase_amount": round(sum(line["estimated_purchase_amount"] for line in result_lines), 2),
            "historical_net_sales": round(sum(line["net_sales"] for line in result_lines), 2),
            "historical_discount_amount": round(sum(line["discount_amount"] for line in result_lines), 2),
            "aged_stock_qty": round(sum(line["aged_stock_qty"] for line in result_lines), 2),
        },
        "lines": result_lines,
        "vendor_performance": vendor_performance,
        "promotion_performance": sorted(
            promotion_rows, key=lambda row: row["net_sales"], reverse=True
        ),
        # Old, slow-moving stock — surfaced separately instead of quietly
        "ageing_clearance": sorted(
            (
                {
                    "barcode": line["barcode"], "name": line["name"], "design_no": line["design_no"],
                    "vendor_name": line["vendor_name"], "aged_stock_qty": line["aged_stock_qty"],
                    "fresh_stock_qty": line["fresh_stock_qty"], "aged_avg_months": line["aged_avg_months"],
                }
                for line in result_lines if line["aged_stock_qty"] > 0
            ),
            key=lambda row: row["aged_stock_qty"], reverse=True,
        ),
    }


@router.post("/purchase-plan/raphaaa")
async def build_raphaaa_purchase_plan(
    payload: RaphaaaPurchasePlanRequest,
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(
            status_code=404,
            detail="This purchase policy is configured only for the Raphaaa tenant.",
        )
    tenant_id = ctx["tenant_id"]
    params = {
        "history_periods": payload.history_periods, "period_mode": payload.period_mode,
        "season_start_month": payload.season_start_month, "season_end_month": payload.season_end_month,
    }

    cached = await _get_param_cache(tenant_id, "purchase-plan-raphaaa", params)
    if cached:
        result = dict(cached["payload"])
        result["cached_at"] = cached["computed_at"].isoformat() + "Z"
        return result

    result = await _compute_raphaaa_purchase_plan(tenant_id, payload)
    await _set_param_cache(tenant_id, "purchase-plan-raphaaa", params, result)
    result = dict(result)
    result["cached_at"] = datetime.utcnow().isoformat() + "Z"
    return result


# ═══════════════════════════════════════════════════════════════════════════
# DESIGN PERFORMANCE (Raphaaa only) — sales by financial year per Design No.,
# stitched stock, unstitched pieces, and what to do about each design.
# Read-only: writes nothing. Purchase arithmetic reuses build_purchase_math so
# it always agrees with the Purchase Plan tab.
# ═══════════════════════════════════════════════════════════════════════════

_DESIGN_ACTION_ORDER = {"stitch_and_buy": 0, "stitch": 1, "buy": 2, "clear": 3, "hold": 4, "watch": 5, "none": 6}


def _design_key(value: Any) -> str:
    return " ".join(str(value or "").split()).lower()


async def _compute_design_performance(
    tenant_id: str, history_years: int, good_top_pct: float, max_decline_pct: float,
    date_from: Optional[str] = None, date_to: Optional[str] = None,
) -> dict:
    now = datetime.utcnow()
    current_fy = financial_year_start(now)
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    designs: Dict[str, dict] = {}
    # Day-level window, separate from (and additive to) the financial-year
    # buckets below -- those stay untouched so the existing
    # trend/good-seller math never changes. date_to is inclusive through
    # the END of that day, matching how a user picking "to 2026-12-10"
    # expects that whole day's sales counted.
    has_range = bool(date_from or date_to)

    def in_range(d: str) -> bool:
        if date_from and d < date_from:
            return False
        if date_to and d > date_to:
            return False
        return True

    def entry(key: str, design_no: str) -> dict:
        return designs.setdefault(key, {
            "design_key": key, "design_no": design_no, "name": "", "division": "", "section": "",
            "department": "", "vendor_name": "", "years": defaultdict(lambda: {"qty": 0.0, "net": 0.0}),
            "stitched_fresh": 0.0, "stitched_aged": 0.0, "unstitched_pcs": 0.0,
            "fabric_total": 0.0, "fabric_per_piece": 0.0, "fabric_unit": "",
            "range_qty": 0.0, "range_net": 0.0,
        })

    def fill_meta(row: dict, master: dict, fallback: Optional[dict] = None) -> None:
        fallback = fallback or {}
        if master:
            context = _raphaaa_master_context(master)
            row["name"] = row["name"] or context.get("name", "")
            row["division"] = row["division"] or context.get("division", "")
            row["section"] = row["section"] or context.get("section", "")
            row["department"] = row["department"] or context.get("department", "")
            row["vendor_name"] = row["vendor_name"] or context.get("vendor_name", "")
        row["name"] = row["name"] or str(fallback.get("name") or "").strip()
        row["division"] = row["division"] or str(fallback.get("division") or "").strip()
        row["section"] = row["section"] or str(fallback.get("section") or "").strip()
        row["department"] = row["department"] or str(fallback.get("department") or "").strip()

    bills_scanned = 0
    lines_without_design = 0
    cursor = sales_collection.find(
        {"tenant_id": tenant_id, "type": {"$in": ["sale", "return"]}},
        {"type": 1, "created_at": 1, "items": 1, "summary": 1},
    ).batch_size(2000)
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        bills_scanned += 1
        fy = financial_year_start(created_at)
        sale_date = created_at.strftime("%Y-%m-%d")
        sign = -1.0 if sale.get("type") == "return" else 1.0
        # Bill-level discount/promotion (overall % off, a flat offer, an
        # auto-promotion, loyalty points redeemed) only ever reduces
        # summary.net_payable -- it's never written back onto each item's
        # own stored price/total. Left alone, a design's "net" here would
        # be its gross pre-discount total, overstating real revenue on
        # every discounted bill. Same proration the receipt's own GST math
        # already does per item, reused here for revenue instead of tax.
        bill_summary = sale.get("summary") or {}
        bill_gross = _number(bill_summary.get("total_sale"))
        bill_net = _number(bill_summary.get("net_payable"))
        bill_discount_ratio = (bill_net / bill_gross) if bill_gross > 0 else 1.0
        for item in sale.get("items") or []:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            barcode = str(item.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            design_no = str(item.get("design_no") or master.get("design_no") or master.get("category1") or "").strip()
            key = _design_key(design_no)
            if not key:
                lines_without_design += 1
                continue
            net_raw = item.get("net_amount", item.get("netAmount"))
            if net_raw not in (None, ""):
                net = max(0.0, _number(net_raw))
            else:
                gross_line = abs(_number(item.get("total"))) or qty * _number(item.get("price"))
                net = gross_line * bill_discount_ratio
            row = entry(key, design_no)
            bucket = row["years"][fy]
            bucket["qty"] += sign * qty
            bucket["net"] += sign * net
            if has_range and in_range(sale_date):
                row["range_qty"] += sign * qty
                row["range_net"] += sign * net
            fill_meta(row, master, item)

    # "How many made" -- completed production batches, the only place a
    # cumulative stitched-quantity-by-design actually exists in RMS today
    # (Production & Job Work's Hybrid Production). planned_quantity on a
    # COMPLETED batch is what actually got produced; an in-progress/pending
    # batch hasn't made anything yet, so it's deliberately excluded rather
    # than counted as "made."
    made_qty_total: Dict[str, float] = defaultdict(float)
    made_qty_range: Dict[str, float] = defaultdict(float)
    async for batch in production_batches_collection.find(
        {"tenant_id": tenant_id, "status": "COMPLETED"},
        {"design_no": 1, "planned_quantity": 1, "completed_at": 1},
    ).batch_size(2000):
        key = _design_key(batch.get("design_no"))
        if not key:
            continue
        qty = _number(batch.get("planned_quantity"))
        if qty <= 0:
            continue
        made_qty_total[key] += qty
        completed_at = batch.get("completed_at")
        if has_range and isinstance(completed_at, datetime) and in_range(completed_at.strftime("%Y-%m-%d")):
            made_qty_range[key] += qty

    for collection in (inventory_collection, store_stock_collection):
        async for doc in collection.find(
            {"tenant_id": tenant_id},
            {"barcode": 1, "stockQty": 1, "freshQty": 1, "agedQty": 1, "design_no": 1},
        ).batch_size(2000):
            barcode = str(doc.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            design_no = str(master.get("design_no") or master.get("category1") or doc.get("design_no") or "").strip()
            key = _design_key(design_no)
            if not key:
                continue
            if "freshQty" in doc or "agedQty" in doc:
                fresh, aged = _number(doc.get("freshQty")), _number(doc.get("agedQty"))
            else:
                fresh, aged = _number(doc.get("stockQty")), 0.0
            if fresh <= 0 and aged <= 0:
                continue
            row = entry(key, design_no)
            row["stitched_fresh"] += max(0.0, fresh)
            row["stitched_aged"] += max(0.0, aged)
            fill_meta(row, master)

    async for doc in unstitched_stock_collection.find({"tenant_id": tenant_id}).batch_size(2000):
        key = _design_key(doc.get("design_key") or doc.get("design_no"))
        pcs = _number(doc.get("pcs"))
        if not key or pcs <= 0:
            continue
        row = entry(key, str(doc.get("design_no") or "").strip())
        row["unstitched_pcs"] += pcs
        row["fabric_total"] += _number(doc.get("fabric_total"))
        row["fabric_per_piece"] = _number(doc.get("fabric_per_piece")) or row["fabric_per_piece"]
        row["fabric_unit"] = row["fabric_unit"] or str(doc.get("fabric_unit") or "").strip()
        row["name"] = row["name"] or str(doc.get("description") or "").strip()
        row["department"] = row["department"] or str(doc.get("department") or "").strip()

    seen_years = sorted({fy for row in designs.values() for fy in row["years"]} | {current_fy})
    history_starts = [current_fy - offset for offset in range(history_years, 0, -1)]
    year_starts = sorted(set(seen_years) | set(history_starts))
    year_labels = [financial_year_label(fy) for fy in year_starts]

    rows: List[dict] = []
    for row in designs.values():
        by_year = {fy: max(0.0, row["years"][fy]["qty"]) for fy in row["years"]}
        net_by_year = {fy: max(0.0, row["years"][fy]["net"]) for fy in row["years"]}
        total_qty = sum(by_year.values())
        total_net = sum(net_by_year.values())
        made_qty = round(made_qty_total.get(row["design_key"], 0.0), 2)
        if total_qty <= 0 and row["unstitched_pcs"] <= 0 and row["stitched_fresh"] + row["stitched_aged"] <= 0 and made_qty <= 0:
            continue
        history ={financial_year_label(fy): by_year.get(fy, 0.0) for fy in history_starts}
        if not any(history.values()) and by_year.get(current_fy, 0.0) > 0:
            history = {financial_year_label(current_fy): by_year[current_fy]}
        latest_qty = by_year.get(current_fy - 1, 0.0)
        previous_qty = by_year.get(current_fy - 2, 0.0)
        if latest_qty <= 0 and previous_qty <= 0 and by_year.get(current_fy, 0.0) > 0:
            latest_qty = by_year[current_fy]
        trend_label, growth_pct = trend_of(latest_qty, previous_qty)
        avg_price = total_net / total_qty if total_qty > 0 else 0.0
        math_result = build_purchase_math(history, row["stitched_fresh"], 0.0, avg_price, aged_stock=row["stitched_aged"])
        rows.append({
            "design_key": row["design_key"], "design_no": row["design_no"], "name": row["name"],
            "division": row["division"], "section": row["section"], "department": row["department"],
            "vendor_name": row["vendor_name"],
            "years": {
                financial_year_label(fy): {"qty": round(by_year.get(fy, 0.0), 2), "net": round(net_by_year.get(fy, 0.0), 2)}
                for fy in year_starts
            },
            "total_qty": round(total_qty, 2), "total_net": round(total_net, 2),
            "latest_qty": latest_qty, "previous_qty": previous_qty,
            "trend": trend_label, "growth_pct": growth_pct,
            "stitched_fresh": round(row["stitched_fresh"], 2), "stitched_aged": round(row["stitched_aged"], 2),
            "stitched_total": round(row["stitched_fresh"] + row["stitched_aged"], 2),
            "unstitched_pcs": round(row["unstitched_pcs"], 2),
            "fabric_total": round(row["fabric_total"], 3), "fabric_per_piece": round(row["fabric_per_piece"], 3),
            "fabric_unit": row["fabric_unit"] or "Unspecified",
            "expected_qty": math_result["purchase_qty_before_stock"],
            "stock_credit_qty": math_result["stock_credit_qty"],
            "need_qty": math_result["final_purchase_qty"],
            "made_qty": made_qty,
            "extra_qty": round(made_qty - total_qty, 2),
            **({
                "range_qty": round(max(0.0, row["range_qty"]), 2), "range_net": round(max(0.0, row["range_net"]), 2),
                "made_qty_range": round(made_qty_range.get(row["design_key"], 0.0), 2),
                "extra_qty_range": round(made_qty_range.get(row["design_key"], 0.0) - max(0.0, row["range_qty"]), 2),
            } if has_range else {}),
        })

    mark_good_sellers(rows, good_top_pct, max_decline_pct)
    tech_packs = best_tech_packs([
        pack async for pack in tech_packs_collection.find(
            {"tenant_id": tenant_id},
            {"design_no": 1, "tech_pack_no": 1, "version": 1, "status": 1, "updated_at": 1, "created_at": 1},
        ).batch_size(2000)
    ])
    for row in rows:
        decision = decide_action(
            is_good=row["is_good"], total_qty=row["total_qty"],
            stitched_fresh=row["stitched_fresh"], stitched_aged=row["stitched_aged"],
            unstitched_pcs=row["unstitched_pcs"], need_qty=row["need_qty"],
        )
        row.update(decision)
        pack = tech_packs.get(row["design_key"])
        row["tech_pack_no"] = pack["tech_pack_no"] if pack else ""
        row["tech_pack_version"] = pack["version"] if pack else ""
        row["tech_pack_status"] = pack["status"] if pack else ""
        row["tech_pack_label"] = tech_pack_label(pack["state"] if pack else None)
        row["tech_pack_hint"] = tech_pack_hint(decision["action"], pack)
        row["fabric_needed"] = round(decision["stitch_qty"] * row["fabric_per_piece"], 3)
        if not row.get("dept_rank"):
            row["dept_rank"] = None
            row["dept_designs_selling"] = None
    rows.sort(key=lambda r: (_DESIGN_ACTION_ORDER.get(r["action"], 9), -r["total_qty"]))

    section_map: Dict[tuple, dict] = {}
    for row in rows:
        group = section_map.setdefault((row["section"], row["department"]), {
            "section": row["section"], "department": row["department"], "designs": 0, "good_designs": 0,
            "total_qty": 0.0, "stitched_total": 0.0, "unstitched_pcs": 0.0,
            "need_qty": 0, "stitch_qty": 0, "buy_qty": 0, "clear_qty": 0.0,
        })
        group["designs"] += 1
        group["good_designs"] += 1 if row["is_good"] else 0
        group["total_qty"] += row["total_qty"]
        group["stitched_total"] += row["stitched_total"]
        group["unstitched_pcs"] += row["unstitched_pcs"]
        group["need_qty"] += row["need_qty"] if row["is_good"] else 0
        group["stitch_qty"] += row["stitch_qty"]
        group["buy_qty"] += row["buy_qty"]
        group["clear_qty"] += row["stitched_total"] if row["action"] == "clear" else 0.0
    section_summary = sorted(
        ({**g, "total_qty": round(g["total_qty"], 2), "stitched_total": round(g["stitched_total"], 2),
          "unstitched_pcs": round(g["unstitched_pcs"], 2), "clear_qty": round(g["clear_qty"], 2)}
         for g in section_map.values()),
        key=lambda g: (g["section"], g["department"]),
    )

    action_counts: Dict[str, int] = defaultdict(int)
    for row in rows:
        action_counts[row["action"]] += 1
    fabric_needed_by_unit: Dict[str, float] = defaultdict(float)
    for row in rows:
        if row["fabric_needed"] > 0:
            fabric_needed_by_unit[row["fabric_unit"]] += row["fabric_needed"]

    range_summary = None
    if has_range:
        in_range_rows = [r for r in rows if r.get("range_qty", 0) > 0]
        best = max(in_range_rows, key=lambda r: r["range_qty"], default=None)
        range_summary = {
            "date_from": date_from, "date_to": date_to,
            "designs_sold": len(in_range_rows),
            "total_qty": round(sum(r["range_qty"] for r in rows), 2),
            "total_net": round(sum(r["range_net"] for r in rows), 2),
            "total_made": round(sum(r.get("made_qty_range", 0.0) for r in rows), 2),
            "total_extra": round(sum(r.get("extra_qty_range", 0.0) for r in rows), 2),
            "best_design": ({"design_no": best["design_no"], "name": best["name"], "qty": best["range_qty"], "net": best["range_net"]} if best else None),
        }
    return {
        "status": "success", "tenant_id": tenant_id, "generated_at": now,
        "years": year_labels, "current_year": financial_year_label(current_fy),
        "policy": {
            "history_years": history_years, "good_top_pct": good_top_pct, "max_decline_pct": max_decline_pct,
            "uplift_pct": RAPHAAA_UPLIFT_PCT, "stock_credit_pct": RAPHAAA_STOCK_CREDIT_PCT,
            "formula": "Expected demand = peak completed-year sales x 1.18; need = expected - 50% of fresh stitched stock (same as the Purchase Plan tab). Need is met from unstitched pieces first, the rest is bought/made. Old stock is never counted.",
        },
        "summary": {
            "designs": len(rows), "good_designs": sum(1 for r in rows if r["is_good"]),
            "stitch_designs": action_counts["stitch"] + action_counts["stitch_and_buy"],
            "stitch_pcs": sum(r["stitch_qty"] for r in rows),
            "buy_designs": action_counts["buy"] + action_counts["stitch_and_buy"],
            "buy_qty": sum(r["buy_qty"] for r in rows),
            "clear_designs": action_counts["clear"],
            "clear_pcs": round(sum(r["stitched_total"] for r in rows if r["action"] == "clear"), 2),
            "unstitched_pcs": round(sum(r["unstitched_pcs"] for r in rows), 2),
            "fabric_needed_by_unit": {unit: round(value, 3) for unit, value in fabric_needed_by_unit.items()},
            "stitch_waiting_on_tech_pack": sum(
                1 for r in rows if r["action"] in ("stitch", "stitch_and_buy") and r["tech_pack_label"] != "Released"
            ),
            "tech_pack_counts": {
                label: sum(1 for r in rows if r["tech_pack_label"] == label)
                for label in ("Released", "Not released", "Missing")
            },
            "action_counts": dict(action_counts),
        },
        "data_quality": {
            "bills_scanned": bills_scanned, "sales_lines_without_design_no": lines_without_design,
            "unstitched_designs_without_sales": sum(
                1 for r in rows if r["unstitched_pcs"] > 0 and r["total_qty"] <= 0
            ),
        },
        "section_summary": section_summary,
        "range_summary": range_summary,
        "rows": rows,
    }


def _param_cache_key(endpoint: str, params: Dict[str, Any]) -> str:
    normalized = json.dumps(params, sort_keys=True, default=str)
    return f"{endpoint}:{hashlib.sha256(normalized.encode()).hexdigest()[:16]}"


async def _get_param_cache(tenant_id: str, endpoint: str, params: Dict[str, Any]) -> Optional[dict]:
    return await forecast_param_cache_collection.find_one(
        {"tenant_id": tenant_id, "cache_key": _param_cache_key(endpoint, params)}
    )


async def _set_param_cache(tenant_id: str, endpoint: str, params: Dict[str, Any], payload: dict) -> None:
    await forecast_param_cache_collection.replace_one(
        {"tenant_id": tenant_id, "cache_key": _param_cache_key(endpoint, params)},
        {
            "tenant_id": tenant_id, "cache_key": _param_cache_key(endpoint, params),
            "endpoint": endpoint, "params": params, "payload": payload,
            "computed_at": datetime.utcnow(),
        },
        upsert=True,
    )


# Default parameter combinations the background job (forecast_cache_job.py)
# keeps warm for the Raphaaa-only endpoints below -- whatever each tab shows
# on first open, before a user changes any filter. A non-default combination
# is still served fast after its first request (see _get_param_cache's
# cache-miss-fills-the-cache fallback in each endpoint), just not kept
# warm proactively.
DESIGN_PERFORMANCE_DEFAULT_PARAMS = {"history_years": 2, "good_top_pct": 30.0, "max_decline_pct": 50.0, "date_from": None, "date_to": None}
DESIGN_THEMES_DEFAULT_PARAMS = {"history_years": 2, "good_top_pct": 30.0, "max_decline_pct": 50.0}
PURCHASE_PLAN_RAPHAAA_DEFAULT_PARAMS = {"history_periods": 2, "period_mode": "calendar_year", "season_start_month": 10, "season_end_month": 2}


@router.get("/design-performance/raphaaa")
async def get_raphaaa_design_performance(
    history_years: int = Query(2, ge=1, le=5),
    good_top_pct: float = Query(30, ge=1, le=100),
    max_decline_pct: float = Query(50, ge=0, le=100),
    date_from: Optional[str] = Query(None, description="YYYY-MM-DD -- adds a day-level sold/made/extra breakdown on top of the yearly view"),
    date_to: Optional[str] = Query(None, description="YYYY-MM-DD, inclusive"),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    tenant_id = ctx["tenant_id"]
    params = {"history_years": history_years, "good_top_pct": good_top_pct, "max_decline_pct": max_decline_pct, "date_from": date_from, "date_to": date_to}

    # The underlying scan (full sales history, production batches, stock)
    # is identical regardless of these params -- only the classification
    # that follows it varies -- but splitting that out is a bigger refactor
    # than this incident calls for, so caching is keyed on the exact
    # parameter combination requested, same as the other two endpoints
    # below. Every tab opens with the same default params, so this still
    # turns the common case fast.
    cached = await _get_param_cache(tenant_id, "design-performance", params)
    if cached:
        payload = dict(cached["payload"])
        payload["cached_at"] = cached["computed_at"].isoformat() + "Z"
        return payload

    payload = await _compute_design_performance(tenant_id, history_years, good_top_pct, max_decline_pct, date_from, date_to)
    await _set_param_cache(tenant_id, "design-performance", params, payload)
    payload = dict(payload)
    payload["cached_at"] = datetime.utcnow().isoformat() + "Z"
    return payload


async def _design_daily_sales(tenant_id: str, design_no: str, date_from: Optional[str], date_to: Optional[str]) -> list:
    """Day-by-day sold qty/net for one design, for the drill-down popup
    behind a design row -- same matching + bill-discount proration logic as
    _compute_design_performance, just bucketed by calendar day instead of
    financial year and filtered down to a single design."""
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    wanted_key = _design_key(design_no)
    by_day: Dict[str, dict] = {}
    cursor = sales_collection.find(
        {"tenant_id": tenant_id, "type": {"$in": ["sale", "return"]}},
        {"type": 1, "created_at": 1, "items": 1, "summary": 1, "invoice_no": 1},
    )
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        sale_date = created_at.strftime("%Y-%m-%d")
        if date_from and sale_date < date_from:
            continue
        if date_to and sale_date > date_to:
            continue
        sign = -1.0 if sale.get("type") == "return" else 1.0
        bill_summary = sale.get("summary") or {}
        bill_gross = _number(bill_summary.get("total_sale"))
        bill_net = _number(bill_summary.get("net_payable"))
        bill_discount_ratio = (bill_net / bill_gross) if bill_gross > 0 else 1.0
        for item in sale.get("items") or []:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            barcode = str(item.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            item_design_no = str(item.get("design_no") or master.get("design_no") or master.get("category1") or "").strip()
            if _design_key(item_design_no) != wanted_key:
                continue
            net_raw = item.get("net_amount", item.get("netAmount"))
            if net_raw not in (None, ""):
                net = max(0.0, _number(net_raw))
            else:
                gross_line = abs(_number(item.get("total"))) or qty * _number(item.get("price"))
                net = gross_line * bill_discount_ratio
            day = by_day.setdefault(sale_date, {"date": sale_date, "qty": 0.0, "net": 0.0, "bills": 0})
            day["qty"] += sign * qty
            day["net"] += sign * net
            day["bills"] += 1

    rows = sorted(by_day.values(), key=lambda r: r["date"], reverse=True)
    for r in rows:
        r["qty"] = round(r["qty"], 2)
        r["net"] = round(r["net"], 2)
    total_qty = round(sum(r["qty"] for r in rows), 2)
    total_net = round(sum(r["net"] for r in rows), 2)
    return {"design_no": design_no, "days": rows, "total_qty": total_qty, "total_net": total_net}


@router.get("/design-performance/raphaaa/daily")
async def get_raphaaa_design_daily_sales(
    design_no: str = Query(..., min_length=1),
    date_from: Optional[str] = Query(None, description="YYYY-MM-DD"),
    date_to: Optional[str] = Query(None, description="YYYY-MM-DD, inclusive"),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    return await _design_daily_sales(ctx["tenant_id"], design_no, date_from, date_to)


async def _compute_restock_alerts(tenant_id: str, days: int) -> dict:
    """Per Design No. + size: real units sold in the last `days`, current
    on-hand (central + store), and how many weeks that stock covers at the
    recent sell rate. Flags anything already at zero stock while still
    selling as "reorder_now", and anything under 3 weeks of cover as
    "watch" -- the same reorder/size question a weekly buyer review asks,
    answered directly from sales_collection instead of a gut call."""
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    since = datetime.utcnow() - timedelta(days=days)

    sold: Dict[tuple, dict] = {}
    cursor = sales_collection.find(
        {"tenant_id": tenant_id, "type": {"$in": ["sale", "return"]}, "created_at": {"$gte": since}},
        {"type": 1, "created_at": 1, "items": 1},
    )
    async for sale in cursor:
        sign = -1.0 if sale.get("type") == "return" else 1.0
        for item in sale.get("items") or []:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            barcode = str(item.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            design_no = str(item.get("design_no") or master.get("design_no") or master.get("category1") or "").strip()
            if not design_no:
                continue
            size = str(item.get("category5") or master.get("size") or master.get("category5") or "").strip()
            name = item.get("name") or master.get("product_name") or master.get("description") or ""
            key = (design_no, size)
            bucket = sold.setdefault(key, {"qty": 0.0, "name": "", "barcodes": set()})
            bucket["qty"] += sign * qty
            if barcode:
                bucket["barcodes"].add(barcode)
            if name and not bucket["name"]:
                bucket["name"] = name

    stock_by_barcode: Dict[str, float] = defaultdict(float)
    for collection in (inventory_collection, store_stock_collection):
        async for doc in collection.find({"tenant_id": tenant_id}, {"barcode": 1, "stockQty": 1}).batch_size(2000):
            bc = str(doc.get("barcode") or "").strip()
            if bc:
                stock_by_barcode[bc] += _number(doc.get("stockQty"))

    weeks = max(days / 7.0, 1 / 7.0)
    rows: List[dict] = []
    for (design_no, size), bucket in sold.items():
        qty = round(bucket["qty"], 2)
        if qty <= 0:
            continue
        stock = round(sum(stock_by_barcode.get(bc, 0.0) for bc in bucket["barcodes"]), 2)
        weekly_rate = qty / weeks
        weeks_cover = round(stock / weekly_rate, 2) if weekly_rate > 0 else None
        if stock <= 0:
            row_status = "reorder_now"
        elif weeks_cover is not None and weeks_cover < 3:
            row_status = "watch"
        else:
            row_status = "ok"
        rows.append({
            "design_no": design_no, "size": size, "name": bucket["name"],
            "qty_sold": qty, "stock_left": stock, "weeks_cover": weeks_cover,
            "status": row_status,
        })

    status_order = {"reorder_now": 0, "watch": 1, "ok": 2}
    rows.sort(key=lambda r: (status_order[r["status"]], -r["qty_sold"]))
    summary = {
        "reorder_now": sum(1 for r in rows if r["status"] == "reorder_now"),
        "watch": sum(1 for r in rows if r["status"] == "watch"),
        "ok": sum(1 for r in rows if r["status"] == "ok"),
        "total_qty_sold": round(sum(r["qty_sold"] for r in rows), 2),
    }
    return {"days": days, "rows": rows, "summary": summary}


@router.get("/design-performance/raphaaa/restock-alerts")
async def get_raphaaa_restock_alerts(
    days: int = Query(7, ge=1, le=90),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    return await _compute_restock_alerts(ctx["tenant_id"], days)


def _iso_week_key(d: datetime) -> str:
    iso = d.isocalendar()
    return f"{iso[0]}-W{iso[1]:02d}"


async def _design_weekly_sales(tenant_id: str, weeks: int) -> dict:
    """Real sales (never a forecast), summed per Design No. per calendar
    week (Mon-Sun), for every design at once -- same matching + bill-discount
    proration as _compute_design_performance, just a weekly bucket across
    the whole catalog instead of a yearly one or a single design's
    day-by-day drill-down. Rows carry the same division/section/department/
    brand/vendor_name fields as the yearly table so the existing Design
    filters panel works unchanged against this data too."""
    now = datetime.utcnow()
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    designs: Dict[str, dict] = {}

    this_monday = now - timedelta(days=now.weekday())
    week_starts = sorted(this_monday - timedelta(weeks=i) for i in range(weeks))
    week_defs = [
        {"key": _iso_week_key(ws), "start": ws.strftime("%Y-%m-%d"), "end": (ws + timedelta(days=6)).strftime("%Y-%m-%d")}
        for ws in week_starts
    ]
    week_keys = [w["key"] for w in week_defs]
    earliest_start = week_starts[0]

    def entry(key: str, design_no: str) -> dict:
        return designs.setdefault(key, {
            "design_key": key, "design_no": design_no, "name": "", "division": "", "section": "",
            "department": "", "brand": "", "vendor_name": "", "weeks": defaultdict(lambda: {"qty": 0.0, "net": 0.0}),
        })

    def fill_meta(row: dict, master: dict, fallback: Optional[dict] = None) -> None:
        fallback = fallback or {}
        if master:
            context = _raphaaa_master_context(master)
            row["name"] = row["name"] or context.get("name", "")
            row["division"] = row["division"] or context.get("division", "")
            row["section"] = row["section"] or context.get("section", "")
            row["department"] = row["department"] or context.get("department", "")
            row["brand"] = row["brand"] or context.get("brand", "")
            row["vendor_name"] = row["vendor_name"] or context.get("vendor_name", "")
        row["name"] = row["name"] or str(fallback.get("name") or "").strip()

    bills_scanned = 0
    cursor = sales_collection.find(
        {"tenant_id": tenant_id, "type": {"$in": ["sale", "return"]}, "created_at": {"$gte": earliest_start}},
        {"type": 1, "created_at": 1, "items": 1, "summary": 1},
    )
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        bills_scanned += 1
        week_key = _iso_week_key(created_at)
        if week_key not in week_keys:
            continue
        sign = -1.0 if sale.get("type") == "return" else 1.0
        bill_summary = sale.get("summary") or {}
        bill_gross = _number(bill_summary.get("total_sale"))
        bill_net = _number(bill_summary.get("net_payable"))
        bill_discount_ratio = (bill_net / bill_gross) if bill_gross > 0 else 1.0
        for item in sale.get("items") or []:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            barcode = str(item.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            design_no = str(item.get("design_no") or master.get("design_no") or master.get("category1") or "").strip()
            key = _design_key(design_no)
            if not key:
                continue
            net_raw = item.get("net_amount", item.get("netAmount"))
            if net_raw not in (None, ""):
                net = max(0.0, _number(net_raw))
            else:
                gross_line = abs(_number(item.get("total"))) or qty * _number(item.get("price"))
                net = gross_line * bill_discount_ratio
            row = entry(key, design_no)
            bucket = row["weeks"][week_key]
            bucket["qty"] += sign * qty
            bucket["net"] += sign * net
            fill_meta(row, master, item)

    rows: List[dict] = []
    for row in designs.values():
        by_week = {wk: round(max(0.0, row["weeks"].get(wk, {}).get("qty", 0.0)), 2) for wk in week_keys}
        net_by_week = {wk: round(max(0.0, row["weeks"].get(wk, {}).get("net", 0.0)), 2) for wk in week_keys}
        total_qty = sum(by_week.values())
        if total_qty <= 0:
            continue
        current_week_qty = by_week.get(week_keys[-1], 0.0) if week_keys else 0.0
        previous_week_qty = by_week.get(week_keys[-2], 0.0) if len(week_keys) > 1 else 0.0
        delta_pct = round(((current_week_qty - previous_week_qty) / previous_week_qty) * 100, 1) if previous_week_qty > 0 else None
        rows.append({
            "design_key": row["design_key"], "design_no": row["design_no"], "name": row["name"],
            "division": row["division"], "section": row["section"], "department": row["department"],
            "brand": row["brand"], "vendor_name": row["vendor_name"],
            "weeks": {wk: {"qty": by_week[wk], "net": net_by_week[wk]} for wk in week_keys},
            "total_qty": round(total_qty, 2), "total_net": round(sum(net_by_week.values()), 2),
            "current_week_qty": current_week_qty, "previous_week_qty": previous_week_qty,
            "delta_pct": delta_pct,
        })
    rows.sort(key=lambda r: (-r["current_week_qty"], -r["total_qty"]))

    return {
        "status": "success", "tenant_id": tenant_id, "generated_at": now,
        "weeks": week_defs, "current_week": week_keys[-1] if week_keys else None,
        "previous_week": week_keys[-2] if len(week_keys) > 1 else None,
        "data_quality": {"bills_scanned": bills_scanned},
        "rows": rows,
    }


@router.get("/design-performance/raphaaa/weekly")
async def get_raphaaa_design_weekly_sales(
    weeks: int = Query(8, ge=1, le=26),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    return await _design_weekly_sales(ctx["tenant_id"], weeks)


async def _design_sales_explorer(
    tenant_id: str, date_from: Optional[str], date_to: Optional[str], vendor_names: Optional[List[str]],
    filter_division: Optional[str] = None, filter_section: Optional[str] = None,
    filter_department: Optional[str] = None, filter_design_no: Optional[str] = None,
) -> dict:
    """Real sales (sale - return, bill-discount prorated, same math as
    _compute_design_performance) for a chosen date window and an optional
    set of vendors ("All" when vendor_names is falsy), broken down every
    way a buyer review asks: by design, by size, by division/section/
    department, and by vendor. Optional division/section/department/
    design_no narrow the same sales scan further (exact match), so the
    Excel export always matches whatever the screen is showing. Backs the
    new "Sales Explorer" sub-tab -- read-only, writes nothing."""
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    all_vendors = sorted({
        (m.get("vendor_name") or "").strip()
        for m in product_metadata.values() if (m.get("vendor_name") or "").strip()
    })
    all_divisions = sorted({(m.get("division") or "").strip() for m in product_metadata.values() if (m.get("division") or "").strip()})
    all_sections = sorted({(m.get("section") or "").strip() for m in product_metadata.values() if (m.get("section") or "").strip()})
    all_departments = sorted({(m.get("department") or "").strip() for m in product_metadata.values() if (m.get("department") or "").strip()})
    wanted_vendors = {v.strip() for v in (vendor_names or []) if v.strip()}
    division_filter = (filter_division or "").strip()
    section_filter = (filter_section or "").strip()
    department_filter = (filter_department or "").strip()
    design_no_filter = _design_key(filter_design_no) if filter_design_no else ""

    designs: Dict[str, dict] = {}
    consolidated: Dict[tuple, dict] = {}
    by_size: Dict[str, dict] = {}
    by_division: Dict[str, dict] = {}
    by_section: Dict[str, dict] = {}
    by_department: Dict[str, dict] = {}
    by_vendor: Dict[str, dict] = {}

    def bump(bucket: Dict[str, dict], key: str, qty: float, net: float, barcode: str) -> None:
        if not key:
            key = "(blank)"
        row = bucket.setdefault(key, {"qty": 0.0, "net": 0.0, "barcodes": set()})
        row["qty"] += qty
        row["net"] += net
        if barcode:
            row["barcodes"].add(barcode)

    query: dict = {"tenant_id": tenant_id, "type": {"$in": ["sale", "return"]}}
    if date_from or date_to:
        range_filter = {}
        if date_from:
            range_filter["$gte"] = datetime.strptime(date_from, "%Y-%m-%d")
        if date_to:
            range_filter["$lt"] = datetime.strptime(date_to, "%Y-%m-%d") + timedelta(days=1)
        query["created_at"] = range_filter

    bills_scanned = 0
    cursor = sales_collection.find(query, {"type": 1, "created_at": 1, "items": 1, "summary": 1})
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        bills_scanned += 1
        sign = -1.0 if sale.get("type") == "return" else 1.0
        bill_summary = sale.get("summary") or {}
        bill_gross = _number(bill_summary.get("total_sale"))
        bill_net = _number(bill_summary.get("net_payable"))
        bill_discount_ratio = (bill_net / bill_gross) if bill_gross > 0 else 1.0
        for item in sale.get("items") or []:
            qty = abs(_number(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            barcode = str(item.get("barcode") or "").strip()
            master = product_metadata.get(barcode) or {}
            context = _raphaaa_master_context(master) if master else {}
            vendor_name = (master.get("vendor_name") or context.get("vendor_name") or "").strip()
            if wanted_vendors and vendor_name not in wanted_vendors:
                continue
            design_no = str(item.get("design_no") or context.get("design_no") or "").strip()
            size = str(item.get("category5") or context.get("size") or "").strip()
            division = context.get("division", "")
            section = context.get("section", "")
            department = context.get("department", "")
            if division_filter and division != division_filter:
                continue
            if section_filter and section != section_filter:
                continue
            if department_filter and department != department_filter:
                continue
            if design_no_filter and design_no_filter not in _design_key(design_no):
                continue
            key = _design_key(design_no) or f"__nodesign__{barcode}"
            net_raw = item.get("net_amount", item.get("netAmount"))
            if net_raw not in (None, ""):
                net = max(0.0, _number(net_raw))
            else:
                gross_line = abs(_number(item.get("total"))) or qty * _number(item.get("price"))
                net = gross_line * bill_discount_ratio
            s_qty, s_net = sign * qty, sign * net

            row = designs.setdefault(key, {
                "design_key": key, "design_no": design_no or "(no design no.)", "name": "",
                "division": division, "section": section, "department": department, "vendor_name": vendor_name,
                "qty": 0.0, "net": 0.0, "sizes": defaultdict(float), "barcodes": set(),
            })
            row["name"] = row["name"] or context.get("name", "") or str(item.get("name") or "").strip()
            row["qty"] += s_qty
            row["net"] += s_net
            row["sizes"][size or "(no size)"] += s_qty
            if barcode:
                row["barcodes"].add(barcode)

            crow = consolidated.setdefault((key, size or "(no size)"), {
                "design_no": design_no or "(no design no.)", "name": "", "size": size or "(no size)",
                "division": division, "section": section, "department": department, "vendor_name": vendor_name,
                "qty": 0.0, "net": 0.0, "barcodes": set(),
            })
            crow["name"] = crow["name"] or context.get("name", "") or str(item.get("name") or "").strip()
            crow["qty"] += s_qty
            crow["net"] += s_net
            if barcode:
                crow["barcodes"].add(barcode)

            bump(by_size, size or "(no size)", s_qty, s_net, barcode)
            bump(by_division, division, s_qty, s_net, barcode)
            bump(by_section, section, s_qty, s_net, barcode)
            bump(by_department, department, s_qty, s_net, barcode)
            bump(by_vendor, vendor_name or "(no vendor)", s_qty, s_net, barcode)

    # Current on-hand (central + every store), so each row can also show how
    # much of that design/size/division/etc. is left to sell right now --
    # same source and sum-across-barcodes approach as _compute_restock_alerts.
    stock_by_barcode: Dict[str, float] = defaultdict(float)
    for collection in (inventory_collection, store_stock_collection):
        async for doc in collection.find({"tenant_id": tenant_id}, {"barcode": 1, "stockQty": 1}).batch_size(2000):
            bc = str(doc.get("barcode") or "").strip()
            if bc:
                stock_by_barcode[bc] += _number(doc.get("stockQty"))

    def stock_left_for(barcodes: set) -> float:
        return round(sum(stock_by_barcode.get(bc, 0.0) for bc in barcodes), 2)

    def finalize_rows(bucket: Dict[str, dict], label_key: str) -> List[dict]:
        rows = [
            {label_key: name, "qty": round(v["qty"], 2), "net": round(v["net"], 2), "stock_left": stock_left_for(v["barcodes"])}
            for name, v in bucket.items() if round(v["qty"], 2) != 0
        ]
        rows.sort(key=lambda r: -r["qty"])
        return rows

    design_rows = []
    for row in designs.values():
        if round(row["qty"], 2) == 0:
            continue
        design_rows.append({
            "design_key": row["design_key"], "design_no": row["design_no"], "name": row["name"],
            "division": row["division"], "section": row["section"], "department": row["department"],
            "vendor_name": row["vendor_name"], "qty": round(row["qty"], 2), "net": round(row["net"], 2),
            "sizes": {k: round(v, 2) for k, v in row["sizes"].items() if round(v, 2) != 0},
            "stock_left": stock_left_for(row["barcodes"]),
        })
    design_rows.sort(key=lambda r: -r["qty"])

    consolidated_rows = []
    for (key, size), row in consolidated.items():
        if round(row["qty"], 2) == 0:
            continue
        consolidated_rows.append({
            "design_key": key, "design_no": row["design_no"], "name": row["name"], "size": size,
            "division": row["division"], "section": row["section"], "department": row["department"],
            "vendor_name": row["vendor_name"], "qty": round(row["qty"], 2), "net": round(row["net"], 2),
            "stock_left": stock_left_for(row["barcodes"]),
        })
    consolidated_rows.sort(key=lambda r: -r["qty"])

    total_qty = round(sum(r["qty"] for r in design_rows), 2)
    total_net = round(sum(r["net"] for r in design_rows), 2)

    return {
        "status": "success", "tenant_id": tenant_id,
        "date_from": date_from, "date_to": date_to,
        "vendors_available": all_vendors, "vendors_selected": sorted(wanted_vendors) or ["All"],
        "divisions_available": all_divisions, "sections_available": all_sections, "departments_available": all_departments,
        "filters_applied": {
            "division": division_filter or None, "section": section_filter or None,
            "department": department_filter or None, "design_no": filter_design_no or None,
        },
        "designs": design_rows,
        "consolidated": consolidated_rows,
        "by_size": finalize_rows(by_size, "size"),
        "by_division": finalize_rows(by_division, "division"),
        "by_section": finalize_rows(by_section, "section"),
        "by_department": finalize_rows(by_department, "department"),
        "by_vendor": finalize_rows(by_vendor, "vendor_name"),
        "summary": {"total_qty": total_qty, "total_net": total_net, "bills_scanned": bills_scanned, "design_count": len(design_rows)},
    }


def _parse_vendor_names(vendor_names: Optional[str]) -> Optional[List[str]]:
    if not vendor_names:
        return None
    names = [v.strip() for v in vendor_names.split(",") if v.strip()]
    return names or None


@router.get("/design-performance/raphaaa/explorer")
async def get_raphaaa_design_sales_explorer(
    date_from: Optional[str] = Query(None, description="YYYY-MM-DD; defaults to 90 days ago when both dates are omitted"),
    date_to: Optional[str] = Query(None, description="YYYY-MM-DD, inclusive; defaults to today when both dates are omitted"),
    vendor_names: Optional[str] = Query(None, description="Comma-separated vendor names; omit for All"),
    division: Optional[str] = Query(None),
    section: Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    design_no: Optional[str] = Query(None),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    if not date_from and not date_to:
        today = datetime.utcnow().date()
        date_from = (today - timedelta(days=89)).isoformat()
        date_to = today.isoformat()
    return await _design_sales_explorer(
        ctx["tenant_id"], date_from, date_to, _parse_vendor_names(vendor_names),
        filter_division=division, filter_section=section, filter_department=department, filter_design_no=design_no,
    )


@router.get("/design-performance/raphaaa/explorer/export")
async def export_raphaaa_design_sales_explorer(
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    vendor_names: Optional[str] = Query(None),
    division: Optional[str] = Query(None),
    section: Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    design_no: Optional[str] = Query(None),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Design Performance is available only for the Raphaaa tenant.")
    if not date_from and not date_to:
        today = datetime.utcnow().date()
        date_from = (today - timedelta(days=89)).isoformat()
        date_to = today.isoformat()
    data = await _design_sales_explorer(
        ctx["tenant_id"], date_from, date_to, _parse_vendor_names(vendor_names),
        filter_division=division, filter_section=section, filter_department=department, filter_design_no=design_no,
    )

    from fastapi.responses import StreamingResponse
    from io import BytesIO
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    header_fill = PatternFill("solid", fgColor="E0E7FF")
    header_font = Font(bold=True)

    def write_sheet(ws, headers: List[str], rows: List[List[Any]]) -> None:
        ws.append(headers)
        for cell in ws[1]:
            cell.font = header_font
            cell.fill = header_fill
        for r in rows:
            ws.append(r)
        for column in ws.columns:
            ws.column_dimensions[column[0].column_letter].width = min(max((len(str(c.value or "")) for c in column), default=10) + 3, 42)

    ws = wb.active; ws.title = "Summary"
    ws.append(["DESIGN SALES EXPLORER"])
    ws.append(["Window", f"{data['date_from']} to {data['date_to']}"])
    ws.append(["Vendors", ", ".join(data["vendors_selected"])])
    ws.append(["Total qty sold", data["summary"]["total_qty"]])
    ws.append(["Total net sales", data["summary"]["total_net"]])
    ws.append(["Designs with sales", data["summary"]["design_count"]])
    ws.append(["Bills scanned", data["summary"]["bills_scanned"]])
    ws["A1"].font = Font(bold=True, size=14)

    ws_all = wb.create_sheet("Consolidated")
    write_sheet(ws_all, ["Design No.", "Size", "Name", "Division", "Section", "Department", "Vendor", "Qty sold", "Net sales", "Stock left"],
                [[r["design_no"], r["size"], r["name"], r["division"], r["section"], r["department"], r["vendor_name"], r["qty"], r["net"], r["stock_left"]] for r in data["consolidated"]])

    ws2 = wb.create_sheet("By Design")
    write_sheet(ws2, ["Design No.", "Name", "Division", "Section", "Department", "Vendor", "Qty sold", "Net sales", "Stock left"],
                [[r["design_no"], r["name"], r["division"], r["section"], r["department"], r["vendor_name"], r["qty"], r["net"], r["stock_left"]] for r in data["designs"]])

    ws3 = wb.create_sheet("By Size")
    write_sheet(ws3, ["Size", "Qty sold", "Net sales", "Stock left"], [[r["size"], r["qty"], r["net"], r["stock_left"]] for r in data["by_size"]])

    ws4 = wb.create_sheet("By Division")
    write_sheet(ws4, ["Division", "Qty sold", "Net sales", "Stock left"], [[r["division"], r["qty"], r["net"], r["stock_left"]] for r in data["by_division"]])

    ws5 = wb.create_sheet("By Section")
    write_sheet(ws5, ["Section", "Qty sold", "Net sales", "Stock left"], [[r["section"], r["qty"], r["net"], r["stock_left"]] for r in data["by_section"]])

    ws6 = wb.create_sheet("By Department")
    write_sheet(ws6, ["Department", "Qty sold", "Net sales", "Stock left"], [[r["department"], r["qty"], r["net"], r["stock_left"]] for r in data["by_department"]])

    ws7 = wb.create_sheet("By Vendor")
    write_sheet(ws7, ["Vendor", "Qty sold", "Net sales", "Stock left"], [[r["vendor_name"], r["qty"], r["net"], r["stock_left"]] for r in data["by_vendor"]])

    buf = BytesIO(); wb.save(buf); buf.seek(0)
    filename = f"raphaaa-design-sales-explorer_{data['date_from']}_to_{data['date_to']}.xlsx"
    return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ═══════════════════════════════════════════════════════════════════════════
# THEME PLANNING (Raphaaa) — Design Performance grouped by theme
# ═══════════════════════════════════════════════════════════════════════════

_NO_THEME = "No theme"
_THEME_RE = re.compile(r"^\s*([A-Za-z]+)[\s\-_/]*((?:19|20)?\d{2})?\s*$")


def _normalise_theme(theme_name: Any, collection: Any) -> str:
    """A tech pack's theme_name wins. Otherwise its free-text `collection` is
    tidied so "WINTER24", "WINTER 2024" and "WINTER2024" become one theme
    ("Winter 2024"). A bare "WINTER" with no year stays "Winter" — the year
    is never guessed."""
    name = " ".join(str(theme_name or "").split())
    if name:
        return name
    raw = " ".join(str(collection or "").split())
    if not raw:
        return _NO_THEME
    match = _THEME_RE.match(raw)
    if not match:
        return raw.title()
    season, year = (match.group(1).upper() if len(match.group(1)) <= 3 else match.group(1).title()), match.group(2)
    if not year:
        return season
    if len(year) == 2:
        year = f"20{year}"
    return f"{season} {year}"


async def _compute_design_themes(
    tenant_id: str, history_years: int, good_top_pct: float, max_decline_pct: float,
) -> dict:
    perf = await _compute_design_performance(tenant_id, history_years, good_top_pct, max_decline_pct)

    # Theme comes from the design's tech pack(s). Tech packs are not filtered
    # by status here — a Draft design still belongs to its theme.
    theme_by_key: Dict[str, str] = {}
    source_by_key: Dict[str, str] = {}
    pack_rows: Dict[str, dict] = {}
    pack_docs: List[dict] = []
    async for pack in tech_packs_collection.find(
        {"tenant_id": tenant_id},
        {"design_no": 1, "style_name": 1, "tech_pack_no": 1, "version": 1, "status": 1,
         "updated_at": 1, "created_at": 1, "collection": 1, "theme_name": 1, "theme_id": 1},
    ).batch_size(2000):
        key = _design_key(pack.get("design_no"))
        if not key:
            continue
        pack_docs.append(pack)
        theme = _normalise_theme(pack.get("theme_name"), pack.get("collection"))
        if str(pack.get("theme_id") or "").strip():
            source = "design_pattern"   # linked to an approved Design & Pattern theme
        elif str(pack.get("theme_name") or "").strip():
            source = "tagged"
        elif theme != _NO_THEME:
            source = "collection"       # only derived from the Collection text
        else:
            source = "none"
        rank = {"design_pattern": 3, "tagged": 2, "collection": 1, "none": 0}
        if theme != _NO_THEME or key not in theme_by_key:
            theme_by_key[key] = theme
        if rank[source] >= rank.get(source_by_key.get(key, "none"), 0):
            source_by_key[key] = source
        pack_rows.setdefault(key, pack)
    best_packs = best_tech_packs(pack_docs)

    rows: List[dict] = []
    seen: set = set()
    for row in perf["rows"]:
        seen.add(row["design_key"])
        rows.append({**row, "theme": theme_by_key.get(row["design_key"], _NO_THEME), "in_design_only": False,
                     "theme_source": source_by_key.get(row["design_key"], "none")})

    # Designs that exist as a tech pack but have no sales or stock yet —
    # not produced (or stocked under a different design no.). Shown, never
    # guessed into a product.
    for key, pack in pack_rows.items():
        if key in seen:
            continue
        rows.append({
            "design_key": key, "design_no": str(pack.get("design_no") or "").strip(),
            "name": str(pack.get("style_name") or "").strip(),
            "division": "", "section": "", "department": "", "vendor_name": "",
            "years": {}, "total_qty": 0.0, "total_net": 0.0, "latest_qty": 0.0, "previous_qty": 0.0,
            "trend": "Flat", "growth_pct": None,
            "stitched_fresh": 0.0, "stitched_aged": 0.0, "stitched_total": 0.0, "unstitched_pcs": 0.0,
            "need_qty": 0, "stitch_qty": 0, "buy_qty": 0, "is_good": False,
            "action": "design_only", "action_label": "In design",
            "reason": "Has a tech pack but no sales or stock under this design no. yet.",
            "tech_pack_no": (best_packs.get(key) or {}).get("tech_pack_no", ""),
            "tech_pack_version": (best_packs.get(key) or {}).get("version", ""),
            "tech_pack_status": (best_packs.get(key) or {}).get("status", ""),
            "tech_pack_label": tech_pack_label((best_packs.get(key) or {}).get("state")),
            "tech_pack_hint": "", "theme": theme_by_key.get(key, _NO_THEME), "in_design_only": True,
            "theme_source": source_by_key.get(key, "none"),
        })

    groups: Dict[str, dict] = {}
    for row in rows:
        group = groups.setdefault(row["theme"], {
            "theme": row["theme"], "designs": 0, "good_designs": 0, "design_only": 0,
            "total_qty": 0.0, "latest_qty": 0.0, "stitched_total": 0.0, "unstitched_pcs": 0.0,
            "need_qty": 0, "stitch_qty": 0, "buy_qty": 0, "clear_designs": 0,
            "tech_pack_counts": {"Released": 0, "Not released": 0, "Missing": 0},
            "untagged_designs": [],
        })
        if row.get("theme_source") == "collection":
            group["untagged_designs"].append(row["design_no"])
        group["designs"] += 1
        group["good_designs"] += 1 if row.get("is_good") else 0
        group["design_only"] += 1 if row["in_design_only"] else 0
        group["total_qty"] += row["total_qty"]
        group["latest_qty"] += row["latest_qty"]
        group["stitched_total"] += row["stitched_total"]
        group["unstitched_pcs"] += row["unstitched_pcs"]
        group["need_qty"] += row["need_qty"] if row.get("is_good") else 0
        group["stitch_qty"] += row["stitch_qty"]
        group["buy_qty"] += row["buy_qty"]
        group["clear_designs"] += 1 if row["action"] == "clear" else 0
        label = row.get("tech_pack_label") or "Missing"
        group["tech_pack_counts"][label if label in group["tech_pack_counts"] else "Missing"] += 1

    themes: List[dict] = []
    for group in groups.values():
        next_steps: List[str] = []
        if group["stitch_qty"] > 0:
            next_steps.append(f"Stitch {group['stitch_qty']} unstitched pcs")
        if group["buy_qty"] > 0:
            next_steps.append(f"Buy/make {group['buy_qty']} pcs")
        if group["design_only"] > 0:
            unreleased = group["design_only"]
            next_steps.append(f"{unreleased} design(s) still in tech pack stage — release the tech pack to start production")
        if group["clear_designs"] > 0:
            next_steps.append(f"Clear out {group['clear_designs']} slow design(s)")
        if not next_steps:
            next_steps.append("No action needed right now")
        themes.append({
            **group,
            "total_qty": round(group["total_qty"], 2), "latest_qty": round(group["latest_qty"], 2),
            "stitched_total": round(group["stitched_total"], 2), "unstitched_pcs": round(group["unstitched_pcs"], 2),
            "next_steps": next_steps,
        })
    # Themes needing the most action first; "No theme" always last.
    themes.sort(key=lambda t: (t["theme"] == _NO_THEME, -(t["stitch_qty"] + t["buy_qty"]), -t["total_qty"], t["theme"]))
    rows.sort(key=lambda r: (_DESIGN_ACTION_ORDER.get(r["action"], 7), -r["total_qty"]))

    return {
        "status": "success", "tenant_id": tenant_id, "generated_at": datetime.utcnow(),
        "years": perf["years"], "current_year": perf["current_year"], "policy": perf["policy"],
        "summary": {
            "themes": sum(1 for t in themes if t["theme"] != _NO_THEME),
            "designs": len(rows),
            "designs_without_theme": sum(1 for r in rows if r["theme"] == _NO_THEME),
            "in_design_only": sum(1 for r in rows if r["in_design_only"]),
            "stitch_pcs": sum(t["stitch_qty"] for t in themes),
            "buy_qty": sum(t["buy_qty"] for t in themes),
        },
        "themes": themes,
        "rows": rows,
    }


@router.get("/design-themes/raphaaa")
async def get_raphaaa_design_themes(
    history_years: int = Query(2, ge=1, le=5),
    good_top_pct: float = Query(30, ge=1, le=100),
    max_decline_pct: float = Query(50, ge=0, le=100),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="Theme Planning is available only for the Raphaaa tenant.")
    tenant_id = ctx["tenant_id"]
    params = {"history_years": history_years, "good_top_pct": good_top_pct, "max_decline_pct": max_decline_pct}

    cached = await _get_param_cache(tenant_id, "design-themes", params)
    if cached:
        payload = dict(cached["payload"])
        payload["cached_at"] = cached["computed_at"].isoformat() + "Z"
        return payload

    payload = await _compute_design_themes(tenant_id, history_years, good_top_pct, max_decline_pct)
    await _set_param_cache(tenant_id, "design-themes", params, payload)
    payload = dict(payload)
    payload["cached_at"] = datetime.utcnow().isoformat() + "Z"
    return payload


class DesignThemeTagRequest(BaseModel):
    design_nos: List[str] = Field(..., min_length=1, max_length=500)
    # Empty string clears the tag (theme then falls back to the Collection text).
    theme_name: str = Field("", max_length=120)


@router.post("/design-themes/raphaaa/tag")
async def tag_raphaaa_design_theme(
    payload: DesignThemeTagRequest,
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    """Saves a plain theme_name onto the tech pack(s) of the given design numbers,
    so a design's theme no longer depends on free-text Collection wording.

    Deliberately NOT a Design & Pattern theme: those need a creative brief and an
    approval step. A tech pack already linked to an approved Design & Pattern theme
    (theme_id) is left alone and reported back, since changing its name here would
    put it out of step with that theme. Designs with no tech pack can't be tagged."""
    tenant_id = ctx["tenant_id"]
    if not is_raphaaa_tenant(tenant_id):
        raise HTTPException(status_code=404, detail="Theme Planning is available only for the Raphaaa tenant.")
    theme_name = " ".join(payload.theme_name.split())
    wanted = {_design_key(value) for value in payload.design_nos if _design_key(value)}
    if not wanted:
        raise HTTPException(status_code=400, detail="Choose at least one design.")

    tag_ids: List[Any] = []
    matched_designs: set = set()
    skipped_linked: List[str] = []
    async for pack in tech_packs_collection.find(
        {"tenant_id": tenant_id}, {"design_no": 1, "theme_id": 1},
    ).batch_size(2000):
        key = _design_key(pack.get("design_no"))
        if key not in wanted:
            continue
        matched_designs.add(key)
        if str(pack.get("theme_id") or "").strip():
            skipped_linked.append(str(pack.get("design_no") or ""))
            continue
        tag_ids.append(pack["_id"])
    if not matched_designs:
        raise HTTPException(status_code=404, detail="None of these designs has a tech pack, so there is nothing to tag. Create a tech pack in Design & Pattern first.")

    tagged = 0
    if tag_ids:
        now = datetime.utcnow()
        result = await tech_packs_collection.update_many(
            {"_id": {"$in": tag_ids}, "tenant_id": tenant_id},
            {"$set": {"theme_name": theme_name, "theme_tagged_at": now, "theme_tagged_by": ctx.get("admin_id")}},
        )
        tagged = result.modified_count
    return {
        "status": "success", "tagged_tech_packs": tagged,
        "designs_without_tech_pack": len(wanted) - len(matched_designs),
        "skipped_design_pattern_linked": skipped_linked,
        "message": (f'Saved theme "{theme_name}" on {tagged} tech pack(s).' if theme_name else f"Cleared the theme tag on {tagged} tech pack(s)."),
    }


# ═══════════════════════════════════════════════════════════════════════════
# DASHBOARD
# ═══════════════════════════════════════════════════════════════════════════

async def _sales_window_totals(tenant_id: str, since: datetime, until: datetime) -> Dict[str, Any]:
    """Revenue/units/bill totals for one arbitrary [since, until) window —
    the shared primitive behind both the current-period KPIs and the
    previous-period comparison, so the two numbers are computed identically
    and genuinely comparable. Citimart sales live in a separate import
    collection (see _compute_citimart_demand_forecast) — same split applied
    here."""
    collection = citimart_sales_import_collection if tenant_id == "citimart" else sales_collection
    match: Dict[str, Any] = {"tenant_id": tenant_id, "created_at": {"$gte": since, "$lt": until}}
    if collection is sales_collection:
        match["type"] = "sale"

    total_revenue = 0.0
    total_units = 0.0
    bill_count = 0
    async for doc in collection.find(match, {"items": 1}).batch_size(2000):
        bill_count += 1
        for item in doc.get("items", []):
            qty = float(item.get("qty") or 0)
            price = float(item.get("price") or 0)
            total_units += qty
            total_revenue += qty * price
    return {"total_revenue": round(total_revenue, 2), "total_units_sold": round(total_units, 2), "bill_count": bill_count}


def _pct_change(current: float, previous: float) -> Optional[float]:
    """None (not 0) when there's no previous-period baseline to compare
    against — the frontend shows "no prior data" instead of a misleading 0%."""
    if not previous:
        return None
    return round(((current - previous) / previous) * 100, 1)


async def _dashboard_sales_kpis(tenant_id: str, lookback_days: int) -> Dict[str, Any]:
    """Revenue/units totals over the same lookback window the demand
    forecast uses, so the two numbers on the Overview tab are directly
    comparable instead of covering different periods. Also returns the
    previous period of equal length (for %-change badges) and a daily
    revenue trend (for the Overview chart)."""
    now = datetime.utcnow()
    since = now - timedelta(days=max(1, lookback_days))
    previous_since = since - timedelta(days=max(1, lookback_days))

    current = await _sales_window_totals(tenant_id, since, now)
    previous = await _sales_window_totals(tenant_id, previous_since, since)

    collection = citimart_sales_import_collection if tenant_id == "citimart" else sales_collection
    match: Dict[str, Any] = {"tenant_id": tenant_id, "created_at": {"$gte": since}}
    if collection is sales_collection:
        match["type"] = "sale"
    daily_revenue: Dict[str, float] = {}
    async for doc in collection.find(match, {"items": 1, "created_at": 1}).batch_size(2000):
        created = doc.get("created_at")
        if not isinstance(created, datetime):
            continue
        day_key = created.date().isoformat()
        day_total = sum(float(i.get("qty") or 0) * float(i.get("price") or 0) for i in doc.get("items", []))
        daily_revenue[day_key] = daily_revenue.get(day_key, 0.0) + day_total
    trend = [{"date": d, "revenue": round(v, 2)} for d, v in sorted(daily_revenue.items())]

    return {
        **current,
        "lookback_days": lookback_days,
        "revenue_change_pct": _pct_change(current["total_revenue"], previous["total_revenue"]),
        "units_change_pct": _pct_change(current["total_units_sold"], previous["total_units_sold"]),
        "bills_change_pct": _pct_change(current["bill_count"], previous["bill_count"]),
        "trend": trend,
    }


async def _compute_dashboard_payload(tenant_id: str) -> Dict[str, Any]:
    """The full, expensive /dashboard computation -- shared by the live
    endpoint (cache-miss fallback) and the background refresh job
    (forecast_cache_job.py) so there's exactly one place this logic lives,
    same split as current-stock's _compute_current_stock_rows."""
    demand_limit = 1000 if is_raphaaa_tenant(tenant_id) else 5
    lookback_days = 90

    top_demand = await _compute_demand_forecast(tenant_id, None, lookback_days=lookback_days, limit=demand_limit)
    alert_count = await forecast_low_stock_alerts_collection.count_documents({"tenant_id": tenant_id})
    sales_kpis = await _dashboard_sales_kpis(tenant_id, lookback_days)
    active_vendor_count = await vendor_tenant_links_collection.count_documents({"tenant_id": tenant_id, "status": "Approved"})

    # Top restock teaser — same ROI-ranked line math Purchase Plan uses
    # (_lines_from_forecast), just with no budget constraint, so the
    # Overview can show "what would be worth buying" without the admin
    # having to enter a budget first. Capped to 3 rows; the full ranked
    # list stays on the Purchase Plan tab.
    forecast_for_plan = top_demand if is_raphaaa_tenant(tenant_id) else await _compute_demand_forecast(tenant_id, None, lookback_days, limit=200)
    stock_map = await _barcode_stock_map(tenant_id, None)
    restock_teaser = _lines_from_forecast(forecast_for_plan, stock_map)[:3]

    # Division breakdown + top vendor teaser — computed off forecast_for_plan
    # (the wider, unsliced set) rather than top_demand, since top_demand is
    # capped to 5 rows for non-Raphaaa tenants and would make these
    # breakdowns meaningless with that few rows.
    division_totals: Dict[str, float] = {}
    vendor_totals: Dict[str, float] = {}
    for row in forecast_for_plan:
        qty = row.get("total_qty_sold") or 0
        division = row.get("division") or "Unclassified"
        division_totals[division] = division_totals.get(division, 0.0) + qty
        vendor_name = row.get("vendor_name") or ""
        if vendor_name:
            vendor_totals[vendor_name] = vendor_totals.get(vendor_name, 0.0) + qty
    division_breakdown = sorted(
        [{"division": k, "qty": round(v, 2)} for k, v in division_totals.items() if v > 0],
        key=lambda r: r["qty"], reverse=True,
    )[:8]
    top_vendor = max(vendor_totals.items(), key=lambda kv: kv[1]) if vendor_totals else None

    return {
        "status": "success",
        "sales_kpis": sales_kpis,
        "low_stock_alert_count": alert_count,
        "active_vendor_count": active_vendor_count,
        "top_forecasted_items": top_demand,
        "top_restock_candidates": restock_teaser,
        "division_breakdown": division_breakdown,
        "top_vendor": {"name": top_vendor[0], "qty_sold": round(top_vendor[1], 2)} if top_vendor else None,
        "footfall": {
            "available": False,
            "message": "No footfall data source is connected yet — POS only records completed sales, not raw store traffic. This section will populate once a footfall source (in-store counter, sensor, etc.) is wired in.",
        },
    }


async def refresh_forecast_dashboard_cache(tenant_id: str) -> None:
    """Recomputes /dashboard's payload for one tenant and wholesale-replaces
    its cached copy -- called on a schedule by forecast_cache_job.py, and
    once inline as a cache-miss fallback by the endpoint itself."""
    payload = await _compute_dashboard_payload(tenant_id)
    await forecast_dashboard_cache_collection.replace_one(
        {"tenant_id": tenant_id},
        {"tenant_id": tenant_id, "payload": payload, "computed_at": datetime.utcnow()},
        upsert=True,
    )


@router.get("/dashboard")
async def get_dashboard(ctx: TenantCtx = Depends(_require_forecast_context)):
    tenant_id = ctx["tenant_id"]

    # Serve from the background-refreshed cache (forecast_cache_job.py)
    # whenever it exists -- a tiny single-document read instead of the full
    # demand-forecast + sales-KPI + stock-map computation on every page
    # load. Figures can be a few minutes stale; only a cache miss (first
    # request ever for this tenant) pays the live cost, and that result is
    # stored so every request after it is fast too.
    cached = await forecast_dashboard_cache_collection.find_one({"tenant_id": tenant_id})
    if cached and cached.get("payload") is not None:
        payload = dict(cached["payload"])
        payload["cached_at"] = cached["computed_at"].isoformat() + "Z" if cached.get("computed_at") else None
        return payload

    payload = await _compute_dashboard_payload(tenant_id)
    await forecast_dashboard_cache_collection.replace_one(
        {"tenant_id": tenant_id},
        {"tenant_id": tenant_id, "payload": payload, "computed_at": datetime.utcnow()},
        upsert=True,
    )
    payload = dict(payload)
    payload["cached_at"] = datetime.utcnow().isoformat() + "Z"
    return payload


# ═══════════════════════════════════════════════════════════════════════════
# AUTOMATION — scheduled, not on-demand
#
# Everything above computes live when a tab is opened. This section is the
# other half: a cron-triggered pass (no in-process scheduler here — same
# pattern as subscription_routes.py's /send-expiry-reminders) that, for
# every tenant with this department enabled, checks real on-hand stock
# against the same moving-average demand used everywhere else in this file,
# and:
#   - flags items projected to run out soon (a genuine signal, not a guess —
#     current stock ÷ average daily sales), checked BOTH at HQ/central
#     inventory AND at every individual store that keeps its own stock
#     ledger (store_stock_collection) — a store can be critically low on
#     something even while the central warehouse total looks fine, and the
#     original HQ-only version of this check would have missed that
#     entirely for any multi-store tenant.
#   - saves a ROI-ranked restock draft with NO budget constraint, since a
#     cron job has no budget to apply — that stays a human decision made
#     interactively via /purchase-plan. This is a starting point to review,
#     not an auto-approved order. Restock stays tenant-wide/HQ-scoped (not
#     per-store) — purchasing is a centralized HQ decision everywhere else
#     in RMS (PO creation, vendor approval), so a restock draft follows the
#     same shape rather than fragmenting into per-store purchase drafts.
# Both are recomputed wholesale each run (delete + reinsert per tenant) so
# they never carry stale rows forward.
# ═══════════════════════════════════════════════════════════════════════════

LOW_STOCK_WARNING_DAYS = 14
LOW_STOCK_CRITICAL_DAYS = 3


async def _stock_map(tenant_id: str, store_id: Optional[str]) -> Dict[str, float]:
    """Current on-hand qty per barcode — store_stock_collection for a given
    store, inventory_collection (HQ/central) when store_id is None. Same
    branching already used for live receiving in inventoryroutes.py."""
    collection = store_stock_collection if store_id else inventory_collection
    query: Dict[str, Any] = {"tenant_id": tenant_id}
    if store_id:
        query["store_id"] = store_id

    barcode_aliases = await _barcode_identity_aliases(tenant_id)
    stock_by_barcode: Dict[str, float] = {}
    async for doc in collection.find(query, {"barcode": 1, "stockQty": 1, "stock_identity": 1, "product_id": 1, "variant_id": 1, "design_no": 1, "material_code": 1, "sku": 1, "vendor_barcode": 1, "barcode_policy": 1}):
        bc = (doc.get("barcode") or "").strip()
        identity = doc.get("stock_identity") or barcode_aliases.get(bc) or stock_identity(doc) or (f"barcode:{bc.lower()}" if bc else "")
        if identity:
            stock_by_barcode[identity] = stock_by_barcode.get(identity, 0.0) + float(doc.get("stockQty", 0) or 0)
    return stock_by_barcode


def _build_alerts(
    tenant_id: str, store_id: Optional[str], store_name: str,
    forecast_rows: List[dict], stock_by_barcode: Dict[str, float], now: datetime,
) -> List[dict]:
    alerts = []
    for row in forecast_rows:
        identity = row.get("stock_identity") or stock_identity(row)
        stock_qty = stock_by_barcode.get(identity, stock_by_barcode.get(f"barcode:{row['barcode'].lower()}", 0.0))
        daily_qty = row["avg_weekly_qty"] / 7 if row["avg_weekly_qty"] else 0.0
        if daily_qty <= 0:
            continue
        days_remaining = round(stock_qty / daily_qty, 1)
        if days_remaining >= LOW_STOCK_WARNING_DAYS:
            continue
        alerts.append({
            "tenant_id": tenant_id, "store_id": store_id, "store_name": store_name,
            "barcode": row["barcode"], "stock_identity": identity, "name": row["name"], "sku": row["sku"],
            # Carried straight from the forecast row (already computed there) so
            # the hierarchy/vendor filters on this tab have the same population
            # to filter against as Demand Forecast, Purchase Plan and Vendor
            # Ranking — previously dropped here, leaving those filters empty.
            "division": row.get("division", ""), "section": row.get("section", ""),
            "department": row.get("department", ""), "design_no": row.get("design_no", ""),
            "brand": row.get("brand", ""), "style": row.get("style", ""),
            "product_type": row.get("product_type", ""), "size": row.get("size", ""),
            "vendor_name": row.get("vendor_name", ""), "vendor_linked": row.get("vendor_linked", False),
            "stock_qty": round(stock_qty, 2), "avg_weekly_qty": row["avg_weekly_qty"],
            "days_remaining": days_remaining,
            "severity": "critical" if days_remaining < LOW_STOCK_CRITICAL_DAYS else "warning",
            "created_at": now, "updated_at": now,
        })
    return alerts


DEMAND_SIGNAL_COOLDOWN_DAYS = 7  # don't re-notify the same vendor+tenant+division more than once a week


async def _send_vendor_demand_signals(tenant_id: str, forecast_rows: List[dict], now: datetime) -> int:
    """Proactively tells vendors when a retailer they already supply shows
    rising demand in a category they list — an AGGREGATED trend signal
    only ("rising demand in <division>"), never raw quantities, revenue,
    margins or which specific SKUs. Reuses the existing vendor notification
    bell (procurement_notifications_collection / notify_vendor) rather than
    a new collection or frontend widget — it already fetches every vendor
    notification with no type filter, so this surfaces for free.

    Matching a tenant's "division" (their own free-text taxonomy) against a
    vendor's catalogue "category"/"item_name" (the vendor's own free-text
    taxonomy) is inherently fuzzy — there's no shared vocabulary between the
    two sides to join on exactly. Uses the same case-insensitive substring
    approach get_vendor_ranking() already relies on for the same reason.
    """
    # Keyed case-insensitively so "Menswear" and "menswear" from the same
    # tenant's own inconsistent data entry count as one division, not two.
    rising_divisions_by_key: Dict[str, str] = {}
    for row in forecast_rows:
        if row.get("trend") != "rising":
            continue
        division = (row.get("division") or "").strip()
        if division:
            rising_divisions_by_key.setdefault(division.lower(), division)
    rising_divisions = sorted(rising_divisions_by_key.values())
    if not rising_divisions:
        return 0

    approved_links = await vendor_tenant_links_collection.find(
        {"tenant_id": tenant_id, "status": "Approved"}, {"vendor_id": 1}
    ).to_list(length=500)
    if not approved_links:
        return 0
    approved_vendor_ids = [link["vendor_id"] for link in approved_links]

    tenant = await tenants_collection.find_one({"tenant_id": tenant_id}, {"company_name": 1})
    tenant_label = (tenant or {}).get("company_name") or tenant_id
    cooldown_since = now - timedelta(days=DEMAND_SIGNAL_COOLDOWN_DAYS)

    sent = 0
    for division in rising_divisions:
        pattern = {"$regex": division, "$options": "i"}
        matches = await vendor_catalogue_collection.find({
            "active": True, "vendor_id": {"$in": approved_vendor_ids},
            "$or": [{"category": pattern}, {"item_name": pattern}],
        }, {"vendor_id": 1}).to_list(length=500)
        matched_vendor_ids = {str(m["vendor_id"]) for m in matches}

        for vendor_id_str in matched_vendor_ids:
            vendor_oid = ObjectId(vendor_id_str)
            already_sent = await procurement_notifications_collection.find_one({
                "recipient_type": "vendor", "vendor_id": vendor_oid, "event_type": "demand_signal",
                "tenant_id": tenant_id, "metadata.division": division, "created_at": {"$gte": cooldown_since},
            })
            if already_sent:
                continue

            await notify_vendor(
                vendor_oid, "demand_signal", f"Rising demand: {division}",
                f"{tenant_label} is showing rising demand in {division} — a category you supply. "
                f"This may be a good time to check in or send an updated quote.",
                tenant_id=tenant_id, metadata={"division": division},
            )
            vendor = await vendors_collection.find_one({"_id": vendor_oid}, {"email": 1, "name": 1, "vendor_name": 1})
            if vendor and vendor.get("email"):
                try:
                    await send_demand_signal_email(
                        vendor["email"], vendor.get("name") or vendor.get("vendor_name") or "there",
                        tenant_label, division,
                    )
                except Exception:
                    pass
            sent += 1

    return sent


LOW_STOCK_NOTIFY_COOLDOWN_HOURS = 20  # this job can run more than once a day; don't re-notify every run


async def _notify_low_stock_internally(tenant_id: str, alerts: List[dict], now: datetime) -> None:
    """Tells Merchandiser Buyer and Inventory, inside the tenant, that this
    automation run found low-stock items — the internal mirror of the
    vendor-facing demand signal above. Additive: only reads/writes
    internal_notifications_collection, never blocks the alert computation."""
    critical = [a for a in alerts if a.get("severity") == "critical"]
    if not critical:
        return
    cutoff = now - timedelta(hours=LOW_STOCK_NOTIFY_COOLDOWN_HOURS)
    recent = await internal_notifications_collection.find_one({
        "tenant_id": tenant_id, "type": "low_stock", "created_at": {"$gte": cutoff},
    })
    if recent:
        return
    top = sorted(critical, key=lambda a: a["days_remaining"])[:3]
    names = ", ".join(f"{a['name']} ({a['days_remaining']}d left)" for a in top)
    title = f"{len(critical)} item(s) critically low on stock"
    message = f"{names}{' and more' if len(critical) > 3 else ''}."
    for department in ("Merchandiser Buyer", "Inventory"):
        await notify_internal(
            tenant_id, type="low_stock", title=title, message=message,
            department=department, ref_type="forecast_low_stock_alert", priority="high",
        )


async def _run_forecast_automation_for_tenant(tenant_id: str) -> dict:
    now = datetime.utcnow()

    # HQ / central inventory — tenant-wide, store_id=None. Unchanged from
    # before this change, so a tenant with no per-store stock tracking at
    # all still gets exactly the alerts it always did.
    hq_forecast_rows = await _compute_demand_forecast(tenant_id, None, lookback_days=90, limit=500)
    hq_stock = await _stock_map(tenant_id, None)
    alerts = _build_alerts(tenant_id, None, "HQ / Central", hq_forecast_rows, hq_stock, now)

    # Per-store — additive. Only stores that actually have a stock ledger in
    # store_stock_collection get checked; a store with none simply isn't
    # tracked at that level yet, same as before this change.
    stores = await stores_collection.find(
        {"tenant_id": tenant_id, "active": True}, {"_id": 1, "name": 1}
    ).to_list(length=200)
    for store in stores:
        store_id = str(store["_id"])
        store_stock = await _stock_map(tenant_id, store_id)
        if not store_stock:
            continue
        store_forecast_rows = await _compute_demand_forecast(tenant_id, store_id, lookback_days=90, limit=500)
        alerts += _build_alerts(tenant_id, store_id, store.get("name", ""), store_forecast_rows, store_stock, now)

    alerts.sort(key=lambda a: a["days_remaining"])

    hq_barcode_stock = await _barcode_stock_map(tenant_id, None)
    restock_lines = _lines_from_forecast(hq_forecast_rows, hq_barcode_stock)[:100]

    await forecast_low_stock_alerts_collection.delete_many({"tenant_id": tenant_id})
    if alerts:
        await forecast_low_stock_alerts_collection.insert_many(alerts)

    await forecast_restock_drafts_collection.delete_many({"tenant_id": tenant_id})
    await forecast_restock_drafts_collection.insert_one({
        "tenant_id": tenant_id, "generated_at": now,
        "lines": restock_lines, "line_count": len(restock_lines),
    })

    demand_signals_sent = await _send_vendor_demand_signals(tenant_id, hq_forecast_rows, now)
    await _notify_low_stock_internally(tenant_id, alerts, now)

    return {
        "tenant_id": tenant_id, "alerts": len(alerts), "restock_lines": len(restock_lines),
        "demand_signals_sent": demand_signals_sent,
    }


async def _authorize_cron_or_superadmin(authorization: Optional[str], x_cron_secret: Optional[str]) -> None:
    """Same either/or auth as subscription_routes.py's expiry-reminder cron:
    a CRON_SECRET header for an external scheduler with no login, or a real
    Super Admin bearer token for triggering it manually."""
    if settings.cron_secret and x_cron_secret == settings.cron_secret:
        return
    if authorization and authorization.startswith("Bearer "):
        from .auth_routes import get_current_superadmin
        try:
            await get_current_superadmin(token=authorization.split(" ", 1)[1])
            return
        except HTTPException:
            pass
    raise HTTPException(status_code=401, detail="Provide a valid X-Cron-Secret header, or a Super Admin bearer token.")


@router.post("/auto-run")
async def auto_run_forecast_automation(
    authorization: Optional[str] = Header(None),
    x_cron_secret: Optional[str] = Header(None, alias="X-Cron-Secret"),
):
    """Meant to run daily from an external scheduler (this process has no
    in-process cron). Processes every tenant that has Forecast & Analytics
    enabled for at least one admin — same gate _require_forecast_context
    checks per-request, applied here per-tenant instead."""
    await _authorize_cron_or_superadmin(authorization, x_cron_secret)

    tenant_ids = await admins_collection.distinct("tenant_id", {
        "tenant_id": {"$ne": None},
        "$or": [
            {"managedDepartments": "Forecast & Analytics"},
            {"permissions": "forecast_analytics"},
        ],
    })

    # One tenant's bad data (e.g. a malformed sales row) must not abort the
    # whole run — previously a single failure here killed automation for
    # every tenant after it in the list, silently, with nothing recorded
    # anywhere. Each tenant is now isolated and a failure is logged instead
    # of just crashing the request.
    results = []
    failed = 0
    for tenant_id in tenant_ids:
        if not tenant_id:
            continue
        try:
            results.append(await _run_forecast_automation_for_tenant(tenant_id))
        except Exception as exc:
            failed += 1
            await log_error(
                "forecast-analytics.auto-run", f"Automation failed for tenant {tenant_id}: {exc}",
                exc=exc, context={"tenant_id": tenant_id},
            )

    return {"status": "success", "tenants_processed": len(results), "tenants_failed": failed, "results": results}


@router.get("/alerts")
async def get_low_stock_alerts(ctx: TenantCtx = Depends(_require_forecast_context)):
    product_metadata = await _raphaaa_product_metadata(ctx["tenant_id"])
    cursor = forecast_low_stock_alerts_collection.find(
        {"tenant_id": ctx["tenant_id"]}
    ).sort("days_remaining", 1)
    rows = []
    async for doc in cursor:
        row = {
            "barcode": doc["barcode"], "name": doc.get("name", ""), "sku": doc.get("sku", ""),
            "store_id": doc.get("store_id"), "store_name": doc.get("store_name") or "HQ / Central",
            "stock_qty": doc.get("stock_qty", 0), "avg_weekly_qty": doc.get("avg_weekly_qty", 0),
            "days_remaining": doc.get("days_remaining"), "severity": doc.get("severity", "warning"),
            "updated_at": (doc.get("updated_at") if doc.get("updated_at").tzinfo else doc.get("updated_at").replace(tzinfo=timezone.utc)).isoformat() if isinstance(doc.get("updated_at"), datetime) else None,
        }
        row.update(_raphaaa_master_context(product_metadata.get(doc["barcode"]) or {}))
        rows.append(row)
    return {"status": "success", "count": len(rows), "data": rows}


@router.get("/restock-draft")
async def get_restock_draft(ctx: TenantCtx = Depends(_require_forecast_context)):
    doc = await forecast_restock_drafts_collection.find_one({"tenant_id": ctx["tenant_id"]})
    if not doc:
        return {"status": "success", "generated_at": None, "lines": [], "line_count": 0}
    lines = [dict(line) for line in doc.get("lines", [])]
    product_metadata = await _raphaaa_product_metadata(ctx["tenant_id"])
    if product_metadata:
        for line in lines:
            line.update(_raphaaa_master_context(product_metadata.get(line.get("barcode")) or {}))
    return {
        "status": "success",
        "generated_at": (doc["generated_at"] if doc["generated_at"].tzinfo else doc["generated_at"].replace(tzinfo=timezone.utc)).isoformat() if isinstance(doc.get("generated_at"), datetime) else None,
        "lines": lines,
        "line_count": len(lines),
    }


# ═══════════════════════════════════════════════════════════════════════════
# RAPHAAA — VENDOR SALES RANKING (department → section → vendor → design)
# Read-only. Ranks by what actually sold at full price; promotion sales are
# shown alongside but never counted toward the rank.
# ═══════════════════════════════════════════════════════════════════════════

FULL_PRICE_TOLERANCE = 0.5


def _sale_lines(sale: dict):
    """Yield (item, qty, gross, net, discount) per line, sign-adjusted for returns."""
    sign = -1.0 if sale.get("type") == "return" else 1.0
    items = sale.get("items") or []
    gross_values = []
    for item in items:
        qty = abs(_number(item.get("qty") or item.get("quantity")))
        explicit_gross = _number(item.get("gross_amount") or item.get("grossAmount"))
        line_total = abs(_number(item.get("total")))
        gross_values.append(explicit_gross or line_total or qty * _number(item.get("price")))
    bill_gross = sum(gross_values)
    summary = sale.get("summary") or {}
    bill_discount = _number(summary.get("total_savings") or summary.get("totalSavings"))
    if bill_discount <= 0:
        summary_gross = _number(summary.get("total_sale") or summary.get("totalSale"))
        summary_net = _number(summary.get("net_payable") or summary.get("netPayable"))
        if summary_gross > summary_net > 0:
            bill_discount = summary_gross - summary_net
        else:
            bill_discount = _number(sale.get("applied_offer") or sale.get("appliedOffer"))
            bill_discount += bill_gross * _number(sale.get("discount_pct") or sale.get("discount")) / 100
    for index, item in enumerate(items):
        qty = abs(_number(item.get("qty") or item.get("quantity")))
        if qty <= 0:
            continue
        gross = gross_values[index]
        explicit_net = item.get("net_amount", item.get("netAmount"))
        if explicit_net not in (None, ""):
            net = max(0.0, _number(explicit_net))
            discount = max(0.0, gross - net)
        else:
            allocated = (bill_discount * gross / bill_gross) if bill_gross > 0 else 0.0
            discount = min(gross, max(0.0, allocated))
            net = max(0.0, gross - discount)
        yield item, sign * qty, sign * gross, sign * net, sign * discount


async def _compute_raphaaa_vendor_sales_ranking(tenant_id: str, days: int, limit: int) -> dict:
    now = datetime.utcnow()
    aliases = await _barcode_identity_aliases(tenant_id)
    product_metadata = await _raphaaa_product_metadata(tenant_id)
    grn_costs = await _latest_grn_costs(tenant_id, aliases)
    match = {
        "tenant_id": tenant_id,
        "type": {"$in": ["sale", "return"]},
        "created_at": {"$gte": now - timedelta(days=days), "$lte": now},
    }
    cursor = sales_collection.find(match, {
        "type": 1, "created_at": 1, "items": 1, "summary": 1,
        "applied_offer": 1, "discount_pct": 1, "appliedOffer": 1, "discount": 1,
    })
    buckets: Dict[tuple, dict] = {}
    async for sale in cursor:
        for item, qty, gross, net, discount in _sale_lines(sale):
            barcode = str(item.get("barcode") or "").strip()
            if not barcode:
                continue
            identity = (
                item.get("stock_identity") or aliases.get(barcode) or stock_identity(item)
                or f"barcode:{barcode.lower()}"
            )
            master = product_metadata.get(barcode) or {}
            context = _raphaaa_master_context(master) if master else {}
            grn = grn_costs.get(identity) or {}
            department = context.get("department") or "Unassigned department"
            section = context.get("section") or "Unassigned section"
            vendor = grn.get("vendor_name") or context.get("vendor_name") or "Unassigned vendor"
            design = context.get("design_no") or "—"
            bucket = buckets.setdefault((department, section, vendor, design), {
                "full_qty": 0.0, "full_net": 0.0, "promo_qty": 0.0, "promo_net": 0.0,
            })
            if discount > FULL_PRICE_TOLERANCE:
                bucket["promo_qty"] += qty
                bucket["promo_net"] += net
            else:
                bucket["full_qty"] += qty
                bucket["full_net"] += net

    def share(promo: float, full: float) -> Optional[float]:
        total = promo + full
        return round(promo / total * 100, 1) if total > 0 else None

    grouped: Dict[tuple, Dict[str, dict]] = defaultdict(dict)
    for (department, section, vendor, design), b in buckets.items():
        vendor_row = grouped[(department, section)].setdefault(vendor, {
            "vendor_name": vendor, "full_price_qty": 0.0, "full_price_net": 0.0,
            "promo_qty": 0.0, "promo_net": 0.0, "designs": [],
        })
        vendor_row["full_price_qty"] += b["full_qty"]
        vendor_row["full_price_net"] += b["full_net"]
        vendor_row["promo_qty"] += b["promo_qty"]
        vendor_row["promo_net"] += b["promo_net"]
        vendor_row["designs"].append({
            "design_no": design,
            "full_price_qty": round(b["full_qty"], 2),
            "full_price_net": round(b["full_net"], 2),
            "promo_qty": round(b["promo_qty"], 2),
            "promo_share_pct": share(b["promo_qty"], b["full_qty"]),
        })

    groups = []
    for (department, section) in sorted(grouped):
        vendors = sorted(grouped[(department, section)].values(), key=lambda v: v["full_price_qty"], reverse=True)[:limit]
        ranked = []
        for rank, v in enumerate(vendors, start=1):
            v["designs"].sort(key=lambda d: d["full_price_qty"], reverse=True)
            ranked.append({
                "rank": rank,
                "vendor_name": v["vendor_name"],
                "full_price_qty": round(v["full_price_qty"], 2),
                "full_price_net": round(v["full_price_net"], 2),
                "promo_qty": round(v["promo_qty"], 2),
                "promo_net": round(v["promo_net"], 2),
                "promo_share_pct": share(v["promo_qty"], v["full_price_qty"]),
                "designs": v["designs"][:limit],
            })
        groups.append({"department": department, "section": section, "vendors": ranked})

    return {"status": "success", "days": days, "generated_at": now.isoformat(), "groups": groups}


@router.get("/raphaaa/vendor-sales-ranking")
async def raphaaa_vendor_sales_ranking(
    days: int = Query(90, ge=7, le=365),
    limit: int = Query(10, ge=1, le=50),
    ctx: TenantCtx = Depends(_require_forecast_context),
):
    if not is_raphaaa_tenant(ctx["tenant_id"]):
        raise HTTPException(status_code=404, detail="This ranking is configured only for the Raphaaa tenant.")
    return await _compute_raphaaa_vendor_sales_ranking(ctx["tenant_id"], days, limit)
