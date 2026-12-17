
from fastapi import APIRouter, HTTPException, status, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from typing import List, Optional
from datetime import datetime
from io import BytesIO
from html import escape
import re
from bson import ObjectId

from app.db import grc_collection, purchaseorders_collection, product_collection
from app.product_identity import barcode_policy, identity_fields, is_valid_gtin
from app.utils import generate_tenant_barcode
from .deps import get_receiving_tenant, require_staff_tab
from .internal_notification_routes import notify as notify_internal

router = APIRouter(prefix="/grc", tags=["Goods Receipt Certificate"])


# ─────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────

def objid(v):
    return str(v) if isinstance(v, ObjectId) else v


# ─────────────────────────────────────────────
# Models
# ─────────────────────────────────────────────

class GRCItemModel(BaseModel):
    # barcode is the RMS/internal stock barcode.  The supplier's label is
    # deliberately kept separately so it can never overwrite RMS stock IDs.
    barcode:         str   = ""
    vendorBarcode:   str   = ""
    poBarcode:       str   = ""
    description:     str   = ""
    poQty:           float = 0
    receivedQty:     float = 0
    acceptedQty:     float = 0
    rejectedQty:     float = 0
    rejectionReason: str   = ""
    rate:            float = 0
    remarks:         str   = ""
    # ⚠️ NEW — carried through from a linked Fabric PO item (see create_grc
    # below) so a fabric receipt doesn't dissolve into a generic, unit-less
    # SKU the moment it's received. Blank/unused for a normal finished-goods
    # GRC item.
    fabric_type:       str = ""
    gsm:               str = ""
    width:             str = ""
    color:             str = ""
    size:              str = ""
    unit:              str = ""
    image_url:         str = ""
    catalogue_item_id: str = ""
    product_id:        str = ""
    variant_id:        str = ""
    design_no:         str = ""
    material_code:     str = ""
    sku:               str = ""
    barcode_policy:    str = ""
    stock_identity:    str = ""
    product_type:      str = ""
    brand:             str = ""
    manufacturer:      str = ""
    pack_size:         str = ""
    requires_expiry:   bool = False
    batch_tracking:    bool = False
    shelf_life_days:   int = 0
    barcodeMismatchReason: str = ""


class GRCModel(BaseModel):
    id:               Optional[str]      = None
    grcNo:            Optional[str]      = None
    grcDate:          str
    poNo:             Optional[str]      = ""
    po_id:            Optional[str]      = None
    vendorName:       Optional[str]      = ""
    receivedBy:       str
    deliveryNote:     Optional[str]      = ""
    vehicleNo:        Optional[str]      = ""
    remarks:          Optional[str]      = ""
    status:           Optional[str]      = "Draft"

    # Direct GRC extra fields
    supplierRef:      Optional[str]      = ""
    invoiceNo:        Optional[str]      = ""

    totalReceivedQty: Optional[float]    = 0
    totalAcceptedQty: Optional[float]    = 0
    totalRejectedQty: Optional[float]    = 0
    totalValue:       Optional[float]    = 0

    items:            List[GRCItemModel] = []

    createdAt:        Optional[datetime] = Field(default_factory=datetime.utcnow)
    updatedAt:        Optional[datetime] = Field(default_factory=datetime.utcnow)


# ─────────────────────────────────────────────
# GRC Number Generator
#
# NOTE: number generation is scoped by tenant_id below (passed in explicitly)
# so GRC numbering sequences don't collide/leak across tenants. If two
# tenants each raise their first GRC of the year, both should get .../00000001
# rather than the second tenant silently continuing the first tenant's count.
# ─────────────────────────────────────────────

async def generate_grc_number(tenant_id: str) -> str:
    today = datetime.now()
    year, month = today.year, today.month
    if month >= 4:
        fy_start, fy_end = year, year + 1
    else:
        fy_start, fy_end = year - 1, year
    fy_code = f"{str(fy_start)[-2:]}-{str(fy_end)[-2:]}"

    last = await grc_collection.find_one(
        {"grcNo": {"$regex": f"GRC[/|-]\\d+/{fy_code}$"}, "tenant_id": tenant_id},
        sort=[("_id", -1)]
    )
    last_num = 0
    if last and "grcNo" in last:
        try:
            last_num = int(last["grcNo"].split("/")[1])
        except Exception:
            pass

    return f"GRC/{str(last_num + 1).zfill(8)}/{fy_code}"


# ─────────────────────────────────────────────
# Computation
# ─────────────────────────────────────────────

def compute_grc_totals(grc_dict: dict):
    """
    Per item: rejectedQty = receivedQty - acceptedQty (floor 0).
    Aggregate totals across all items.
    """
    total_received = total_accepted = total_rejected = total_value = 0.0

    for item in grc_dict.get("items", []):
        received = max(0.0, float(item.get("receivedQty", 0)))
        accepted = max(0.0, float(item.get("acceptedQty", 0)))
        rate     = max(0.0, float(item.get("rate", 0)))

        accepted = min(accepted, received)
        rejected = max(0.0, received - accepted)

        item["receivedQty"] = round(received, 4)
        item["acceptedQty"] = round(accepted, 4)
        item["rejectedQty"] = round(rejected, 4)

        total_received += received
        total_accepted += accepted
        total_rejected += rejected
        total_value    += accepted * rate

    grc_dict["totalReceivedQty"] = round(total_received, 4)
    grc_dict["totalAcceptedQty"] = round(total_accepted, 4)
    grc_dict["totalRejectedQty"] = round(total_rejected, 4)
    grc_dict["totalValue"]       = round(total_value, 2)


async def resolve_po(po_no: str, tenant_id: str) -> dict:
    """
    Resolve a PO by orderNo — scoped to tenant_id so a GRC cannot be raised
    against another tenant's PO even if the orderNo string happens to match.
    Only Approved and PartiallyReceived POs can have GRCs raised against them.
    - Approved: first GRC for this PO
    - PartiallyReceived: second (or more) GRC for remaining items
    """
    po = await purchaseorders_collection.find_one({"orderNo": po_no, "tenant_id": tenant_id})
    if not po:
        raise HTTPException(status_code=404, detail=f"Purchase Order '{po_no}' not found.")
    allowed_statuses = {"Approved", "PartiallyReceived", "WalkinAccepted"}
    if po.get("status") not in allowed_statuses:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot create GRC against PO '{po_no}' — "
                f"current status is '{po.get('status')}'. "
                f"PO must be Approved or PartiallyReceived."
            )
        )
    return po


async def enforce_po_receipt_tolerance(grc_dict: dict, tenant_id: str) -> None:
    """Block cumulative PO receipts above the agreed over-delivery limit."""
    po_no = (grc_dict.get("poNo") or "").strip()
    if not po_no:
        return
    po = await resolve_po(po_no, tenant_id)
    po_by_barcode = {(line.get("barcode") or "").strip(): line for line in po.get("items", [])}
    for item in grc_dict.get("items", []):
        barcode = (item.get("poBarcode") or item.get("barcode") or "").strip()
        po_item = po_by_barcode.get(barcode)
        if not po_item:
            continue
        ordered = float(po_item.get("buyerApprovedQty") or po_item.get("buyerRequestedQty") or po_item.get("quantity") or po_item.get("originalQty") or 0)
        tolerance = max(0.0, float(po_item.get("tolerancePct", 0) or 0))
        maximum = round(ordered * (1 + tolerance / 100), 4)
        previous = max(0.0, float(po_item.get("receivedQty", 0) or 0))
        receiving = max(0.0, float(item.get("receivedQty", 0) or 0))
        item["toleranceMinQty"] = round(ordered * (1 - tolerance / 100), 4)
        item["toleranceMaxQty"] = maximum
        item["toleranceStatus"] = "Within tolerance"
        if maximum > 0 and previous + receiving > maximum + 0.000001:
            raise HTTPException(status_code=400, detail=(f"Item '{item.get('description') or barcode}' exceeds PO tolerance: approved {previous:g}, this receipt {receiving:g}, maximum {maximum:g}."))


# ─────────────────────────────────────────────
# Barcode resolution helper
#
# ⚠️ KNOWN GAP — not fixed in this pass (see conversation): product_collection
# has no tenant_id field yet. This lookup is global across all tenants, so a
# description match here could pull in a product that belongs to a different
# tenant. Flagging rather than guessing at the product_collection schema
# change; this needs the same tenant_id backfill work as inventory_collection
# before it can be scoped correctly.
# ─────────────────────────────────────────────

async def resolve_real_barcode_for_grc(item: dict, tenant_id: str) -> str:
    """
    Ensure every GRC item carries a real product barcode.

    Priority:
    1. If barcode already exists and is NOT an ITEM/... placeholder → keep it.
    2. Try to match by description against product_collection (exact then partial).
    3. Keep whatever barcode came from PO (even if ITEM/...) as last resort —
       update_inventory will handle ITEM/... as walk-in safely.

    NOTE: For direct/walk-in GRCs, barcodes provided by the user are always
    kept as-is (step 1 catches them). Only ITEM/... placeholders get re-resolved.
    """
    bc   = (item.get("barcode") or "").strip()
    desc = (item.get("description") or "").strip()

    # Already a real barcode — keep it (covers direct GRC barcodes too)
    if bc and not bc.startswith("ITEM/"):
        return bc

    if not desc:
        return bc

    # Exact name match
    prod = await product_collection.find_one(
        {"product_name": {"$regex": f"^{desc}$", "$options": "i"}, "tenant_id": tenant_id}
    )

    # Partial name match
    if not prod:
        prod = await product_collection.find_one(
            {"product_name": {"$regex": desc, "$options": "i"}, "tenant_id": tenant_id}
        )

    if prod:
        if not prod.get("has_variants"):
            real_bc = (prod.get("barcode") or "").strip()
            if real_bc:
                print(f"[GRC resolve_barcode] '{desc}' → '{real_bc}'")
                return real_bc
        else:
            variants = [v for v in (prod.get("variants") or []) if (v.get("barcode") or "").strip()]
            if not variants:
                print(f"[GRC resolve_barcode] '{desc}' → no product match, keeping '{bc}'")
                return bc

            # A variant product (e.g. S/M/L/XL) can't be resolved from the
            # description alone -- every size shares the same product_name.
            # Match on the size/color the GRC line actually carries; only
            # fall back to "the one variant" when there's genuinely just one.
            size  = (item.get("size") or "").strip().lower()
            color = (item.get("color") or "").strip().lower()
            if size or color:
                matches = [
                    v for v in variants
                    if (not size or (v.get("size_label") or "").strip().lower() == size)
                    and (not color or (v.get("color") or "").strip().lower() == color)
                ]
                if len(matches) == 1:
                    real_bc = matches[0]["barcode"].strip()
                    print(f"[GRC resolve_barcode] '{desc}' (variant size={size!r} color={color!r}) → '{real_bc}'")
                    return real_bc
                if len(matches) > 1:
                    raise HTTPException(
                        status_code=400,
                        detail=f"'{desc}' has more than one matching size/colour variant. Pick the exact item from the product search instead of typing a description.",
                    )
                raise HTTPException(
                    status_code=400,
                    detail=f"'{desc}' has no variant matching size '{item.get('size') or ''}' / colour '{item.get('color') or ''}'. Pick the exact item from the product search.",
                )

            if len(variants) == 1:
                real_bc = variants[0]["barcode"].strip()
                print(f"[GRC resolve_barcode] '{desc}' (single variant) → '{real_bc}'")
                return real_bc

            # Multiple sizes/colours exist and nothing on the line says
            # which one this is -- guessing variants[0] here used to silently
            # mis-tag every size as whichever variant happened to be first.
            raise HTTPException(
                status_code=400,
                detail=f"'{desc}' has {len(variants)} size/colour variants (S/M/L/XL etc.) -- pick the exact item from the product search instead of typing a description, so the right barcode is used.",
            )

    print(f"[GRC resolve_barcode] '{desc}' → no product match, keeping '{bc}'")
    return bc


async def generate_rms_barcode(tenant_id: str) -> str:
    """Generate a new barcode for a GRC item with no real vendor barcode.

    Delegates to the one shared generator (app/utils.py's
    generate_tenant_barcode) also used by Add Product and the Inventory
    module's fallback -- GRC-issued barcodes now follow the same
    tenant-prefixed 'R1234567' format as every other auto-generated
    barcode in the app, instead of GRC's own separate EAN-8-style digit
    scheme. generate_tenant_barcode already re-checks against this
    tenant's product catalogue; also re-check here against grc_collection's
    own item barcodes, since a GRC draft's items aren't in product_
    collection yet.
    """
    for _ in range(20):
        candidate = await generate_tenant_barcode(tenant_id)
        exists_in_grc = await grc_collection.find_one({"items.barcode": candidate}, {"_id": 1})
        if not exists_in_grc:
            return candidate
    raise HTTPException(status_code=500, detail="Could not allocate a unique RMS barcode. Please retry.")


async def enrich_item_identity(item: dict, tenant_id: str) -> None:
    """Attach stable identity without changing the existing barcode decision."""
    barcode = (item.get("barcode") or "").strip()
    product = None
    if barcode:
        product = await product_collection.find_one({
            "tenant_id": tenant_id,
            "$or": [{"barcode": barcode}, {"variants.barcode": barcode}],
        })
    if product:
        defaults = {
            "product_id": str(product["_id"]),
            "design_no": product.get("design_no") or product.get("designNo") or "",
            "material_code": product.get("material_code") or product.get("fabric_code") or "",
            "sku": product.get("sku") or "",
            "barcode_policy": product.get("barcode_policy") or "",
            "product_type": product.get("product_type") or "",
            "brand": product.get("brand") or "",
            "manufacturer": product.get("manufacturer") or "",
            "pack_size": product.get("pack_size") or "",
            "requires_expiry": bool(product.get("requires_expiry")),
            "batch_tracking": bool(product.get("batch_tracking")),
            "shelf_life_days": int(product.get("shelf_life_days") or 0),
            "vendorBarcode": product.get("vendor_barcode") or "",
        }
        for key, value in defaults.items():
            if not item.get(key) and value:
                item[key] = value
        for variant in product.get("variants") or []:
            if (variant.get("barcode") or "").strip() == barcode:
                item["variant_id"] = str(variant.get("id") or variant.get("_id") or variant.get("sku") or "")
                item["sku"] = item.get("sku") or variant.get("sku") or ""
                item["size"] = item.get("size") or variant.get("size") or ""
                item["color"] = item.get("color") or variant.get("color") or ""
                break
    item.update(identity_fields(item))


# ─────────────────────────────────────────────
# CREATE GRC  — supports PO-linked AND Direct/Walk-in
# ─────────────────────────────────────────────

@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_grc(
    grc: GRCModel,
    ctx: dict = Depends(get_receiving_tenant),
    _tab: dict = Depends(require_staff_tab("grn.grc")),
):
    grc_dict = grc.dict()
    grc_dict["tenant_id"] = ctx["tenant_id"]

    po_no        = (grc_dict.get("poNo") or "").strip()
    is_po_linked = bool(po_no)

    if is_po_linked:
        # ── PO-linked flow ────────────────────────────────────────────
        po = await resolve_po(po_no, ctx["tenant_id"])
        grc_dict["po_id"]      = str(po["_id"])
        grc_dict["vendorName"] = po.get("vendorName", grc_dict.get("vendorName", ""))
        # Optional vendor dispatch details save re-entry, but never overwrite retailer input.
        dispatch = (po.get("delivery") or {}).get("vendor") or {}
        if not grc_dict.get("vehicleNo") and dispatch.get("vehicle_number"):
            grc_dict["vehicleNo"] = dispatch["vehicle_number"]
        if not grc_dict.get("deliveryNote") and dispatch.get("tracking_number"):
            grc_dict["deliveryNote"] = dispatch["tracking_number"]
        if not grc_dict.get("remarks") and dispatch.get("dispatch_note"):
            grc_dict["remarks"] = dispatch["dispatch_note"]

        # Build barcode → PO item map for rate/qty cross-reference
        po_item_map = {}
        for it in po.get("items", []):
            po_bc = (it.get("barcode") or "").strip()
            if po_bc:
                po_item_map[po_bc] = it

    else:
        # ── Direct / walk-in flow ─────────────────────────────────────
        grc_dict["po_id"] = None
        grc_dict["poNo"]  = ""
        if not grc_dict.get("vendorName", "").strip():
            raise HTTPException(
                status_code=400,
                detail="vendorName is required for direct/walk-in GRCs."
            )

    if not grc_dict.get("grcNo"):
        grc_dict["grcNo"] = await generate_grc_number(ctx["tenant_id"])

    # ── Enrich items with real barcodes + inherit rate from PO ───────
    for item in grc_dict.get("items", []):
        item["vendorBarcode"] = (item.get("vendorBarcode") or "").strip()
        if is_po_linked and not (item.get("poBarcode") or "").strip():
            item["poBarcode"] = (item.get("barcode") or "").strip()
        po_match = po_item_map.get((item.get("poBarcode") or item.get("barcode") or "").strip()) if is_po_linked else None
        if po_match:
            expected_gtin = (po_match.get("vendorBarcode") or po_match.get("vendor_barcode") or "").strip()
            received_gtin = item["vendorBarcode"]
            if expected_gtin and received_gtin and expected_gtin != received_gtin and not (item.get("barcodeMismatchReason") or "").strip():
                raise HTTPException(status_code=400, detail=f"Vendor barcode mismatch for '{item.get('description', '')}'. Enter barcodeMismatchReason to authorize the receipt.")
            item["vendorBarcode"] = received_gtin or expected_gtin
            for field in ("product_type", "brand", "manufacturer", "pack_size", "requires_expiry", "batch_tracking", "shelf_life_days", "barcode_policy"):
                if po_match.get(field) not in (None, ""):
                    item[field] = po_match[field]
        if item.get("product_type") == "fmcg" and item["vendorBarcode"] and not is_valid_gtin(item["vendorBarcode"]):
            raise HTTPException(status_code=400, detail=f"Invalid FMCG GTIN for '{item.get('description', '')}'.")
        item["barcode"] = await resolve_real_barcode_for_grc(item, ctx["tenant_id"])
        if (not item["barcode"] or item["barcode"].startswith("ITEM/")) and barcode_policy(item) == "VENDOR_GTIN" and item["vendorBarcode"]:
            item["barcode"] = item["vendorBarcode"]
        if not item["barcode"] or item["barcode"].startswith("ITEM/"):
            item["barcode"] = await generate_rms_barcode(ctx["tenant_id"])
        await enrich_item_identity(item, ctx["tenant_id"])

        # rate inherit is strictly inside is_po_linked block, po_match
        # check is properly nested
        if is_po_linked:
            po_match = po_match or po_item_map.get((item.get("poBarcode") or item["barcode"]).strip())
            if po_match:
                if not float(item.get("rate", 0)):
                    # Prefer vendorRate (locked-in agreed rate after buyer approval)
                    # Falls back to rate (buyer's original) if PO not yet approved
                    item["rate"] = float(
                        po_match.get("vendorRate") or
                        po_match.get("rate") or 0
                    )
                # ⚠️ NEW — inherit fabric spec fields from the linked PO item
                # (present only on a Fabric PO line, blank on a normal one).
                # Unconditional, unlike rate above: these are descriptive
                # metadata, not a value the retailer would ever want to
                # override at receipt time.
                for field in ("fabric_type", "gsm", "width", "color", "unit", "image_url", "catalogue_item_id", "product_id", "variant_id", "design_no", "material_code", "sku", "barcode_policy", "stock_identity", "product_type", "brand", "manufacturer", "pack_size", "requires_expiry", "batch_tracking", "shelf_life_days"):
                    if po_match.get(field):
                        item[field] = po_match[field]

    # ── Filter ghost ITEM/ items — PO-linked only ─────────────────────
    # Direct/walk-in GRCs keep ALL items regardless of barcode format.
    if is_po_linked:
        before_count = len(grc_dict.get("items", []))
        grc_dict["items"] = [
            it for it in grc_dict.get("items", [])
            if float(it.get("receivedQty", 0)) > 0
            or not (it.get("barcode") or "").startswith("ITEM/")
        ]
        after_count = len(grc_dict["items"])
        if before_count != after_count:
            print(
                f"[create_grc] Filtered {before_count - after_count} "
                f"unresolved ITEM/ ghost item(s) from PO-linked GRC"
            )

    compute_grc_totals(grc_dict)

    grc_dict["_id"]       = ObjectId()
    grc_dict["createdAt"] = datetime.utcnow()
    grc_dict["updatedAt"] = datetime.utcnow()
    grc_dict["createdBy"] = ctx.get("admin_name") or "Admin"

    await grc_collection.insert_one(grc_dict)
    grc_dict["id"] = str(grc_dict.pop("_id"))

    total_rejected = float(grc_dict.get("totalRejectedQty") or 0)
    if total_rejected > 0.004:
        vendor_name = grc_dict.get("vendorName", "a vendor")
        title = f"Shortage/defect on GRC {grc_dict['grcNo']}"
        message = f"{total_rejected:g} unit(s) rejected out of the goods received from {vendor_name}."
        for department in ("Merchandiser Buyer", "Inventory"):
            await notify_internal(
                ctx["tenant_id"], type="grc_shortage", title=title, message=message,
                department=department, ref_type="grc", ref_id=grc_dict["id"], priority="high",
            )

    return {"message": "GRC created successfully", "grc": grc_dict}


@router.get("/barcode/generate")
async def generate_barcode(ctx: dict = Depends(get_receiving_tenant)):
    """Return a new tenant-specific RMS barcode for a GRC item row."""
    return {"barcode": await generate_rms_barcode(ctx["tenant_id"])}


@router.get("/barcode/generate-batch")
async def generate_barcode_batch(count: int = Query(1, ge=1, le=200), ctx: dict = Depends(get_receiving_tenant)):
    """Return `count` new tenant-specific RMS barcodes for the GRC item
    table's "Generate All" button -- one call per click instead of one
    request per row. Each barcode is generated sequentially (not in
    parallel) so the uniqueness retry inside generate_rms_barcode never
    hands out the same candidate twice within this batch.
    """
    barcodes = [await generate_rms_barcode(ctx["tenant_id"]) for _ in range(count)]
    return {"barcodes": barcodes}


@router.get("/product-search")
async def search_products_for_grc(q: str = Query(..., min_length=1), ctx: dict = Depends(get_receiving_tenant)):
    """Variant-aware product lookup for Direct/Walk-in GRC.

    Every size/colour variant is expanded into its own row (with its own
    real barcode) so the person entering a walk-in receipt can pick the
    exact item instead of typing a free-text description -- which is what
    let resolve_real_barcode_for_grc silently guess the wrong size's
    barcode for variant products.
    """
    tenant_id = ctx["tenant_id"]
    regex = {"$regex": re.escape(q), "$options": "i"}
    results = []
    async for p in product_collection.find({
        "tenant_id": tenant_id,
        "$or": [{"product_name": regex}, {"barcode": regex}, {"variants.barcode": regex}],
    }).limit(30):
        if not p.get("has_variants"):
            bc = (p.get("barcode") or "").strip()
            if bc:
                results.append({
                    "barcode": bc, "product_name": p.get("product_name", ""),
                    "size": "", "color": "",
                })
        else:
            for v in p.get("variants", []):
                bc = (v.get("barcode") or "").strip()
                if not bc:
                    continue
                label = " | ".join(filter(None, [p.get("product_name", ""), v.get("size_label", ""), v.get("color", "")]))
                results.append({
                    "barcode": bc, "product_name": label,
                    "size": v.get("size_label", ""), "color": v.get("color", ""),
                })
        if len(results) >= 25:
            break
    return {"data": results}


# ─────────────────────────────────────────────
# GET ALL GRCs
# ─────────────────────────────────────────────

@router.get("/")
async def get_all_grcs(ctx: dict = Depends(get_receiving_tenant)):
    results = []
    async for doc in grc_collection.find({"tenant_id": ctx["tenant_id"]}).sort("_id", -1):
        doc["id"] = objid(doc.pop("_id"))
        results.append(doc)
    return results


# ─────────────────────────────────────────────
# GET GRCs BY GRC NUMBER
# ─────────────────────────────────────────────

@router.get("/by-grc/{grc_no:path}")
async def get_grcs_by_grc(grc_no: str, ctx: dict = Depends(get_receiving_tenant)):
    results = []
    async for doc in grc_collection.find({"grcNo": grc_no, "tenant_id": ctx["tenant_id"]}):
        doc["id"] = objid(doc.pop("_id"))
        results.append(doc)
    return results


# ─────────────────────────────────────────────
# GET ALL GRCs FOR A PO
# ─────────────────────────────────────────────

@router.get("/by-po/{po_no:path}")
async def get_grcs_by_po(po_no: str, ctx: dict = Depends(get_receiving_tenant)):
    results = []
    async for doc in grc_collection.find({"poNo": po_no, "tenant_id": ctx["tenant_id"]}):
        doc["id"] = objid(doc.pop("_id"))
        results.append(doc)
    return results


# ─────────────────────────────────────────────
# VENDOR BARCODE HISTORY — every vendor barcode a given RMS barcode has
# ever resolved from, across every GRC, not just the one frozen on the
# product's own catalogue record at creation time.
# ─────────────────────────────────────────────

@router.get("/vendor-barcode-history/{barcode}")
async def get_vendor_barcode_history(barcode: str, ctx: dict = Depends(get_receiving_tenant)):
    """A GRC's own items.vendorBarcode/items.barcode pair is never
    overwritten -- each GRC is its own permanent record. But the
    product catalogue's own `vendor_barcode` field only ever captures
    the FIRST vendor barcode seen for an RMS barcode (ensure_product_exists
    only inserts, never updates it) -- so a second vendor, or the same
    vendor under a new barcode, is recorded correctly on its own GRC but
    never surfaces anywhere as "every vendor barcode this item has had."
    This stitches that view together by scanning every GRC this barcode
    ever appeared in."""
    barcode = barcode.strip()
    rows = []
    cursor = grc_collection.find(
        {"tenant_id": ctx["tenant_id"], "items.barcode": barcode},
        {"grcNo": 1, "vendorName": 1, "createdAt": 1, "status": 1, "poNo": 1, "items": 1},
    ).sort("createdAt", 1)
    async for grc in cursor:
        for item in grc.get("items", []) or []:
            if (item.get("barcode") or "").strip() != barcode:
                continue
            vendor_barcode = (item.get("vendorBarcode") or "").strip()
            rows.append({
                "grc_no": grc.get("grcNo", ""),
                "vendor_name": grc.get("vendorName", ""),
                "vendor_barcode": vendor_barcode or "—",
                "po_no": grc.get("poNo", ""),
                "status": grc.get("status", ""),
                "received_at": grc.get("createdAt"),
                "accepted_qty": item.get("acceptedQty", item.get("receivedQty", 0)),
            })

    distinct_vendor_barcodes = sorted({r["vendor_barcode"] for r in rows if r["vendor_barcode"] != "—"})
    return {
        "barcode": barcode,
        "distinct_vendor_barcodes": distinct_vendor_barcodes,
        "entries": list(reversed(rows)),
    }


# ─────────────────────────────────────────────
# GET SINGLE GRC
# ─────────────────────────────────────────────

@router.get("/{grc_id}")
async def get_grc(grc_id: str, ctx: dict = Depends(get_receiving_tenant)):
    try:
        doc = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not doc:
        raise HTTPException(status_code=404, detail="GRC not found")
    doc["id"] = objid(doc.pop("_id"))
    return doc


# ─────────────────────────────────────────────
# DOWNLOAD GRC (PDF / Excel) — mirrors the vendor PO export in
# vendor_routes.py's _po_export_response, same two-format pattern.
# ─────────────────────────────────────────────

def _grc_export_response(doc: dict, fmt: str) -> StreamingResponse:
    items = doc.get("items") or []
    grc_no = str(doc.get("grcNo") or "grc").replace("/", "-").replace("\\", "-")
    vendor_name = doc.get("vendorName") or "Vendor"
    po_no = doc.get("poNo") or "—"
    grc_date = doc.get("grcDate") or "—"
    status_label = doc.get("status") or "Draft"
    total_value = doc.get("totalValue") or 0

    if fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        wb = Workbook(); ws = wb.active; ws.title = "GRC"
        ws.append(["GOODS RECEIPT CERTIFICATE", grc_no])
        ws.append(["PO No.", po_no]); ws.append(["Vendor", vendor_name])
        ws.append(["GRC Date", str(grc_date)]); ws.append(["Status", status_label])
        ws.append([]); ws.append(["#", "Barcode", "Description", "PO Qty", "Received Qty", "Accepted Qty", "Rejected Qty", "Rate (INR)", "Line Value (INR)"])
        for cell in ws[7]:
            cell.font = Font(bold=True, color="FFFFFF"); cell.fill = PatternFill("solid", fgColor="4F46E5"); cell.alignment = Alignment(horizontal="center")
        for index, item in enumerate(items, 1):
            accepted = float(item.get("acceptedQty") or 0); rate = float(item.get("rate") or 0)
            ws.append([
                index, item.get("barcode") or item.get("vendorBarcode") or "", item.get("description") or "",
                item.get("poQty") or 0, item.get("receivedQty") or 0, accepted, item.get("rejectedQty") or 0,
                rate, round(accepted * rate, 2),
            ])
        ws.append([]); ws.append(["", "", "", "", "", "", "", "Grand Total", total_value])
        ws.cell(ws.max_row, 8).font = Font(bold=True); ws.cell(ws.max_row, 9).font = Font(bold=True)
        for column in ws.columns:
            ws.column_dimensions[column[0].column_letter].width = min(max(max(len(str(cell.value or "")) for cell in column) + 3, 12), 48)
        buf = BytesIO(); wb.save(buf); buf.seek(0)
        return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{grc_no}.xlsx"'})

    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    buf = BytesIO(); doc_pdf = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=15 * mm, rightMargin=15 * mm, topMargin=16 * mm, bottomMargin=16 * mm)
    styles = getSampleStyleSheet(); title = ParagraphStyle("GRCExportTitle", parent=styles["Heading1"], textColor=colors.HexColor("#4F46E5"))
    elements = [
        Paragraph("Goods Receipt Certificate", title),
        Paragraph(f"GRC: {grc_no}<br/>PO: {po_no}<br/>Vendor: {vendor_name}<br/>Status: {status_label} &nbsp; | &nbsp; Date: {grc_date}", styles["Normal"]),
        Spacer(1, 8 * mm),
    ]
    table_data = [["#", "Barcode", "Description", "PO Qty", "Recd.", "Accepted", "Rejected", "Rate", "Value"]]
    for index, item in enumerate(items, 1):
        accepted = float(item.get("acceptedQty") or 0); rate = float(item.get("rate") or 0)
        table_data.append([
            str(index), Paragraph(escape(str(item.get("barcode") or item.get("vendorBarcode") or "")), styles["BodyText"]),
            Paragraph(escape(str(item.get("description") or "")), styles["BodyText"]),
            str(item.get("poQty") or 0), str(item.get("receivedQty") or 0), str(accepted), str(item.get("rejectedQty") or 0),
            f"{rate:,.2f}", f"{accepted * rate:,.2f}",
        ])
    table_data.append(["", "", "", "", "", "", "", "Grand Total", f"{float(total_value):,.2f}"])
    table = Table(table_data, repeatRows=1, colWidths=[10 * mm, 32 * mm, 85 * mm, 18 * mm, 18 * mm, 20 * mm, 20 * mm, 24 * mm, 28 * mm])
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#4F46E5")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"), ("GRID", (0, 0), (-1, -1), .35, colors.HexColor("#CBD5E1")), ("ALIGN", (3, 1), (-1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    elements.extend([table, Spacer(1, 6 * mm), Paragraph(f"Generated from RMS on {datetime.utcnow().strftime('%d %b %Y, %H:%M UTC')}.", styles["Normal"])])
    doc_pdf.build(elements); buf.seek(0)
    return StreamingResponse(buf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{grc_no}.pdf"'})


@router.get("/{grc_id}/download")
async def download_grc(grc_id: str, format: str = Query("pdf"), ctx: dict = Depends(get_receiving_tenant)):
    """Download a GRC as a printable PDF or an editable Excel sheet."""
    try:
        doc = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not doc:
        raise HTTPException(status_code=404, detail="GRC not found")
    fmt = format.lower()
    if fmt not in {"pdf", "xlsx"}:
        raise HTTPException(status_code=400, detail="format must be pdf or xlsx")
    return _grc_export_response(doc, fmt)


# ─────────────────────────────────────────────
# UPDATE GRC
# ─────────────────────────────────────────────

@router.put("/{grc_id}")
async def update_grc(
    grc_id: str,
    grc: GRCModel,
    ctx: dict = Depends(get_receiving_tenant),
    _tab: dict = Depends(require_staff_tab("grn.grc")),
):
    try:
        existing = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not existing:
        raise HTTPException(status_code=404, detail="GRC not found")
    if existing.get("status") == "Approved":
        raise HTTPException(
            status_code=400,
            detail="Approved GRCs cannot be edited. They are legal documents."
        )

    grc_dict = grc.dict(exclude_unset=True)
    grc_dict.pop("tenant_id", None)   # never let the client body overwrite this
    grc_dict["updatedAt"] = datetime.utcnow()

    po_no        = (grc_dict.get("poNo") or "").strip()
    is_po_linked = bool(po_no)

    po_item_map = {}
    if is_po_linked:
        po = await resolve_po(po_no, ctx["tenant_id"])
        if po_no != existing.get("poNo"):
            grc_dict["po_id"]      = str(po["_id"])
            grc_dict["vendorName"] = po.get("vendorName", "")
        for it in po.get("items", []):
            po_bc = (it.get("barcode") or "").strip()
            if po_bc:
                po_item_map[po_bc] = it
    else:
        grc_dict["po_id"] = None
        grc_dict["poNo"]  = ""

    # Re-resolve barcodes on update
    for item in grc_dict.get("items", []):
        item["vendorBarcode"] = (item.get("vendorBarcode") or "").strip()
        if is_po_linked and not (item.get("poBarcode") or "").strip():
            item["poBarcode"] = (item.get("barcode") or "").strip()
        po_match = po_item_map.get((item.get("poBarcode") or item.get("barcode") or "").strip()) if is_po_linked else None
        if po_match:
            expected_gtin = (po_match.get("vendorBarcode") or po_match.get("vendor_barcode") or "").strip()
            received_gtin = item["vendorBarcode"]
            if expected_gtin and received_gtin and expected_gtin != received_gtin and not (item.get("barcodeMismatchReason") or "").strip():
                raise HTTPException(status_code=400, detail=f"Vendor barcode mismatch for '{item.get('description', '')}'. Enter barcodeMismatchReason to authorize the receipt.")
            item["vendorBarcode"] = received_gtin or expected_gtin
            for field in ("product_type", "brand", "manufacturer", "pack_size", "requires_expiry", "batch_tracking", "shelf_life_days", "barcode_policy"):
                if po_match.get(field) not in (None, ""):
                    item[field] = po_match[field]
        if item.get("product_type") == "fmcg" and item["vendorBarcode"] and not is_valid_gtin(item["vendorBarcode"]):
            raise HTTPException(status_code=400, detail=f"Invalid FMCG GTIN for '{item.get('description', '')}'.")
        item["barcode"] = await resolve_real_barcode_for_grc(item, ctx["tenant_id"])
        if (not item["barcode"] or item["barcode"].startswith("ITEM/")) and barcode_policy(item) == "VENDOR_GTIN" and item["vendorBarcode"]:
            item["barcode"] = item["vendorBarcode"]
        elif not item["barcode"] or item["barcode"].startswith("ITEM/"):
            item["barcode"] = await generate_rms_barcode(ctx["tenant_id"])
        # ⚠️ NEW — re-derive fabric spec fields from the PO on every save,
        # same reasoning as create_grc: authoritative metadata, always
        # re-filled from the source PO item rather than trusted to survive
        # whatever the client's edit form happened to send.
        if is_po_linked:
            po_match = po_match or po_item_map.get((item.get("poBarcode") or item["barcode"]).strip())
            if po_match:
                for field in ("fabric_type", "gsm", "width", "color", "unit", "image_url", "catalogue_item_id", "product_id", "variant_id", "design_no", "material_code", "sku", "barcode_policy", "stock_identity", "product_type", "brand", "manufacturer", "pack_size", "requires_expiry", "batch_tracking", "shelf_life_days"):
                    if po_match.get(field):
                        item[field] = po_match[field]
        await enrich_item_identity(item, ctx["tenant_id"])

    if is_po_linked:
        await enforce_po_receipt_tolerance(grc_dict, ctx["tenant_id"])

    # Filter ghost items only for PO-linked GRCs
    if is_po_linked:
        grc_dict["items"] = [
            it for it in grc_dict.get("items", [])
            if float(it.get("receivedQty", 0)) > 0
            or not (it.get("barcode") or "").startswith("ITEM/")
        ]

    compute_grc_totals(grc_dict)

    try:
        result = await grc_collection.update_one(
            {"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]}, {"$set": grc_dict}
        )
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")

    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="GRC not found")

    return {"message": "GRC updated successfully"}


# ─────────────────────────────────────────────
# APPROVE GRC
# ─────────────────────────────────────────────

@router.post("/{grc_id}/approve")
async def approve_grc(
    grc_id: str,
    ctx: dict = Depends(get_receiving_tenant),
    _tab: dict = Depends(require_staff_tab("grn.grc")),
):
    """
    Approve the GRC:
    1. Marks GRC status as Approved
    2. For PO-linked GRCs:
       - Accumulates receivedQty per item on the PO (+=, never reset)
       - Compares against amendedQty (vendor's committed qty) — not original quantity
       - Flips PO to FullyReceived when all committed units are received
       - Otherwise keeps PO as PartiallyReceived for next delivery
    3. Direct/walk-in GRCs: approved without any PO changes
    """
    try:
        grc = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not grc:
        raise HTTPException(status_code=404, detail="GRC not found")
    if grc.get("status") == "Approved":
        raise HTTPException(status_code=400, detail="GRC is already approved")
    if grc.get("status") == "Rejected":
        raise HTTPException(status_code=400, detail="Rejected GRCs cannot be approved")

    await grc_collection.update_one(
        {"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]},
        {"$set": {
            "status": "Approved", "updatedAt": datetime.utcnow(),
            "approvedBy": ctx.get("admin_name") or "Admin", "approvedAt": datetime.utcnow(),
        }}
    )

    # Build barcode → acceptedQty map from this GRC
    grc_items_map: dict = {}
    for item in grc.get("items", []):
        bc  = (item.get("poBarcode") or item.get("barcode") or "").strip()
        qty = float(item.get("acceptedQty", 0))
        if bc:
            grc_items_map[bc] = grc_items_map.get(bc, 0) + qty

    # Only update PO for PO-linked GRCs — scoped to tenant so approving a
    # GRC can never mutate another tenant's PO even if po_id were guessed
    if grc.get("po_id"):
        try:
            po = await purchaseorders_collection.find_one({
                "_id": ObjectId(grc["po_id"]),
                "tenant_id": ctx["tenant_id"],
            })
        except Exception:
            po = None

        if po:
            po_items       = po.get("items", [])
            fully_received = True

            for po_item in po_items:
                bc = (po_item.get("barcode") or "").strip()

                # Accumulate — never reset (supports multiple GRCs per PO)
                received  = float(po_item.get("receivedQty", 0))
                received += grc_items_map.get(bc, 0)
                po_item["receivedQty"] = round(received, 4)

                # Compare against amendedQty (vendor's committed qty)
                # not quantity (buyer's original order qty).
                ordered = float(
                    po_item.get("amendedQty") or
                    po_item.get("quantity") or 0
                )

                if received < ordered:
                    fully_received = False

                po_item["pendingQty"] = round(max(0.0, ordered - received), 4)

            new_po_status = "FullyReceived" if fully_received else "PartiallyReceived"

            await purchaseorders_collection.update_one(
                {"_id": ObjectId(grc["po_id"]), "tenant_id": ctx["tenant_id"]},
                {"$set": {
                    "items":     po_items,
                    "status":    new_po_status,
                    "updatedAt": datetime.utcnow(),
                }}
            )

            print(
                f"[approve_grc] PO '{po.get('orderNo')}' → {new_po_status} | "
                f"GRC '{grc.get('grcNo')}' accepted {sum(grc_items_map.values()):.3f} units"
            )

    flow = "PO-linked" if grc.get("po_id") else "Direct/walk-in"
    return {
        "message":          f"GRC '{grc.get('grcNo')}' approved successfully",
        "flow":             flow,
        "grcNo":            grc.get("grcNo"),
        "totalAcceptedQty": grc.get("totalAcceptedQty"),
        "totalRejectedQty": grc.get("totalRejectedQty"),
    }


# ─────────────────────────────────────────────
# REJECT GRC
# ─────────────────────────────────────────────

@router.post("/{grc_id}/reject")
async def reject_grc(
    grc_id: str,
    payload: dict = {},
    ctx: dict = Depends(get_receiving_tenant),
    _tab: dict = Depends(require_staff_tab("grn.grc")),
):
    reason = (payload.get("reason") or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="A rejection reason is required.")

    try:
        grc = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not grc:
        raise HTTPException(status_code=404, detail="GRC not found")
    if grc.get("status") == "Approved":
        raise HTTPException(status_code=400, detail="Approved GRCs cannot be rejected.")

    await grc_collection.update_one(
        {"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]},
        {"$set": {
            "status":          "Rejected",
            "rejectionReason": reason,
            "updatedAt":       datetime.utcnow(),
            "rejectedBy":      ctx.get("admin_name") or "Admin",
            "rejectedAt":      datetime.utcnow(),
        }}
    )
    return {"message": f"GRC '{grc.get('grcNo')}' rejected.", "reason": reason}


# ─────────────────────────────────────────────
# DELETE GRC
# ─────────────────────────────────────────────

@router.delete("/{grc_id}")
async def delete_grc(
    grc_id: str,
    ctx: dict = Depends(get_receiving_tenant),
    _tab: dict = Depends(require_staff_tab("grn.grc")),
):
    try:
        existing = await grc_collection.find_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid GRC ID")
    if not existing:
        raise HTTPException(status_code=404, detail="GRC not found")
    if existing.get("status") == "Approved":
        raise HTTPException(status_code=400, detail="Approved GRCs cannot be deleted.")

    await grc_collection.delete_one({"_id": ObjectId(grc_id), "tenant_id": ctx["tenant_id"]})
    return {"message": "GRC deleted successfully"}
