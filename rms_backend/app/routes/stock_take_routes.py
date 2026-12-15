"""Stock Take (cycle count).

A session is scoped to one stock location (a store, or HQ's central
inventory when store_id is blank), optionally tagged to a division/section/
department just for the counter's own reference. Counting writes only to
stock_take_lines_collection -- nothing in inventory_collection/
store_stock_collection changes until "Post" is explicitly called, and even
then posting does not duplicate any inventory-mutation logic: it hands the
computed variances to the existing create_stock_adjustment() in
inventoryroutes.py, the exact same path a manual stock adjustment already
goes through, so it's fully visible in the existing Stock Adjustments
history with no parallel bookkeeping.
"""
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from .deps import get_any_tenant, require_staff_tab
from .inventoryroutes import active_store_id, create_stock_adjustment
from ..db import (
    product_collection, inventory_collection, store_stock_collection,
    stock_take_sessions_collection, stock_take_lines_collection,
)

router = APIRouter(prefix="/stock-take", tags=["Stock Take"])

TenantCtx = Dict[str, Any]


def _serialize_session(doc: dict, is_hq: bool = True) -> dict:
    # variance_count omitted entirely for a store-scoped caller -- same
    # is_hq convention as _serialize_line, so a store login can't read the
    # shrinkage signal off a session summary even once it's posted.
    out = {
        "id": str(doc["_id"]), "store_id": doc.get("store_id") or "", "store_name": doc.get("store_name", ""),
        "division": doc.get("division", ""), "section": doc.get("section", ""), "department": doc.get("department", ""),
        "note": doc.get("note", ""), "status": doc.get("status", "open"),
        "created_by": doc.get("created_by", ""), "created_at": doc.get("created_at"),
        "posted_at": doc.get("posted_at"), "adjustment_id": doc.get("adjustment_id", ""),
        "line_count": doc.get("line_count", 0),
    }
    if is_hq:
        out["variance_count"] = doc.get("variance_count", 0)
    return out


def _serialize_line(doc: dict, is_hq: bool = True) -> dict:
    """`is_hq=False` (a store-scoped caller) strips system_qty/variance from
    the payload entirely -- not just hidden in the UI. Store staff doing the
    physical count could otherwise read these straight off the network
    response regardless of what the table renders, which defeats the whole
    point of keeping the pre-count baseline from them."""
    counted_qty = float(doc.get("counted_qty", 0))
    out = {
        "id": str(doc["_id"]), "barcode": doc.get("barcode", ""), "sku": doc.get("sku", ""),
        "product": doc.get("product", ""), "division": doc.get("division", ""), "section": doc.get("section", ""),
        "department": doc.get("department", ""), "counted_qty": counted_qty,
        "counted_by": doc.get("counted_by", ""), "counted_at": doc.get("counted_at"),
    }
    if is_hq:
        system_qty = float(doc.get("system_qty", 0))
        out["system_qty"] = system_qty
        out["variance"] = round(counted_qty - system_qty, 3)
    return out


async def _get_session(ctx: TenantCtx, session_id: str) -> dict:
    try:
        oid = ObjectId(session_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid session ID.")
    doc = await stock_take_sessions_collection.find_one({"_id": oid, "tenant_id": ctx["tenant_id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Stock take session not found.")
    own_store = active_store_id(ctx)
    if own_store and doc.get("store_id") != own_store:
        raise HTTPException(status_code=403, detail="This session belongs to another store.")
    return doc


async def _lookup_product(tenant_id: str, barcode: str) -> dict:
    """Light, per-scan product lookup -- deliberately NOT build_product_master()
    (that scans the whole tenant catalog; fine for a one-off report, far too
    slow called once per barcode scan on a large catalog)."""
    p = await product_collection.find_one({"barcode": barcode, "tenant_id": tenant_id})
    if p and not p.get("has_variants"):
        return {
            "sku": p.get("sku", ""), "product": p.get("product_name", ""),
            "division": p.get("division", ""), "section": p.get("section", ""), "department": p.get("department", ""),
        }
    p = await product_collection.find_one({"variants.barcode": barcode, "tenant_id": tenant_id})
    if p:
        for v in p.get("variants", []):
            if (v.get("barcode") or "").strip() == barcode:
                parts = [p.get("product_name", "")]
                if v.get("size_label"): parts.append(v["size_label"])
                if v.get("color"): parts.append(v["color"])
                return {
                    "sku": v.get("sku", ""), "product": " | ".join(filter(None, parts)),
                    "division": p.get("division", ""), "section": p.get("section", ""), "department": p.get("department", ""),
                }
    return {}


async def _system_qty(tenant_id: str, store_id: Optional[str], barcode: str) -> float:
    if store_id:
        doc = await store_stock_collection.find_one({"barcode": barcode, "store_id": store_id, "tenant_id": tenant_id}, {"stockQty": 1})
    else:
        doc = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id}, {"stockQty": 1})
    return float((doc or {}).get("stockQty") or 0)


def _check_scope(session: dict, info: dict) -> None:
    """A session optionally narrows itself to one division/section/department
    (just a reference tag today, per the module's own docstring) -- once a
    counter has chosen that scope, a scan for a product outside it is almost
    always the wrong item ending up in the wrong count, not a deliberate
    cross-scope count. Reject it instead of silently absorbing it, so a
    miscount doesn't quietly inflate a different department's numbers.
    Leaving the scope fields blank at session-start keeps today's behaviour
    (any barcode counts, pure barcode/product-wise)."""
    for field, label in (("division", "Division"), ("section", "Section"), ("department", "Department")):
        wanted = (session.get(field) or "").strip()
        if not wanted:
            continue
        got = (info.get(field) or "").strip()
        if got and got != wanted:
            raise HTTPException(
                status_code=409,
                detail=f"This item belongs to {label} '{got}', not '{wanted}' -- out of scope for this count. "
                       f"Count it under its own session instead, or start this one without a {label.lower()} filter.",
            )


@router.get("/search-products")
async def search_products(q: str = Query(..., min_length=1), ctx: TenantCtx = Depends(get_any_tenant)):
    """Find-a-product-by-name (or SKU/barcode) for the counting screen --
    the barcode field alone assumes a scanner; this is the typed
    alternative when counting something whose barcode isn't handy."""
    regex = {"$regex": q, "$options": "i"}
    results = []
    seen = set()
    async for p in product_collection.find({
        "tenant_id": ctx["tenant_id"], "is_fabric": {"$ne": True},
        "$or": [{"product_name": regex}, {"barcode": regex}, {"sku": regex}],
    }).limit(30):
        if not p.get("has_variants"):
            bc = (p.get("barcode") or "").strip()
            if bc and bc not in seen:
                seen.add(bc)
                results.append({"barcode": bc, "name": p.get("product_name", ""), "sku": p.get("sku", "")})
        else:
            for v in p.get("variants", []):
                bc = (v.get("barcode") or "").strip()
                vname = " | ".join(filter(None, [p.get("product_name", ""), v.get("size_label", ""), v.get("color", "")]))
                if bc and bc not in seen and (q.lower() in vname.lower() or q.lower() in bc.lower()):
                    seen.add(bc)
                    results.append({"barcode": bc, "name": vname, "sku": v.get("sku", "")})
        if len(results) >= 20:
            break
    return {"data": results}


class SessionCreate(BaseModel):
    division: Optional[str] = ""
    section: Optional[str] = ""
    department: Optional[str] = ""
    note: Optional[str] = ""


@router.post("/sessions", status_code=201)
async def start_session(
    payload: SessionCreate,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    # Deliberately always the CALLER's own location (their store, or HQ's
    # central inventory if HQ-scoped) -- never an arbitrary store_id picked
    # from a payload. create_stock_adjustment() (reused at /post below)
    # resolves which stock collection to touch the exact same way, from
    # ctx alone; letting a session claim a different store here than the
    # one posting will actually touch would silently adjust the wrong
    # location's stock.
    store_id = active_store_id(ctx)

    existing_open = await stock_take_sessions_collection.find_one({
        "tenant_id": ctx["tenant_id"], "store_id": store_id, "status": "open",
        "division": payload.division or "", "section": payload.section or "", "department": payload.department or "",
    })
    if existing_open:
        raise HTTPException(
            status_code=409,
            detail=f"An open stock take already exists for this scope (started by {existing_open.get('created_by', 'someone')}). Post or cancel it first.",
        )

    doc = {
        "tenant_id": ctx["tenant_id"], "store_id": store_id, "store_name": ctx.get("store_name", "") if store_id else "",
        "division": payload.division or "", "section": payload.section or "", "department": payload.department or "",
        "note": (payload.note or "").strip(), "status": "open",
        "created_by": ctx.get("admin_name", ""), "created_at": datetime.utcnow(),
        "line_count": 0, "variance_count": 0,
    }
    result = await stock_take_sessions_collection.insert_one(doc)
    doc["_id"] = result.inserted_id
    return _serialize_session(doc, is_hq=not store_id)


@router.get("/sessions")
async def list_sessions(store_id: Optional[str] = Query(None), ctx: TenantCtx = Depends(get_any_tenant)):
    query: dict = {"tenant_id": ctx["tenant_id"]}
    own_store = active_store_id(ctx)
    if own_store:
        # A store-scoped login only ever sees its own store -- store_id is
        # never trusted from the client to broaden or narrow THIS login's
        # own access, only HQ's view of every store at once.
        query["store_id"] = own_store
    elif store_id:
        query["store_id"] = store_id
    is_hq = not own_store
    rows = []
    async for doc in stock_take_sessions_collection.find(query).sort("created_at", -1).limit(100):
        rows.append(_serialize_session(doc, is_hq))
    return {"data": rows}


@router.get("/sessions/{session_id}")
async def get_session(session_id: str, ctx: TenantCtx = Depends(get_any_tenant)):
    session = await _get_session(ctx, session_id)
    is_hq = not active_store_id(ctx)
    lines = []
    async for doc in stock_take_lines_collection.find({"session_id": str(session["_id"])}).sort("counted_at", -1):
        lines.append(_serialize_line(doc, is_hq))
    return {"session": _serialize_session(session, is_hq), "lines": lines}


@router.get("/sessions/{session_id}/not-counted")
async def not_counted_report(
    session_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    """Every item this location is expected to have stock of that was never
    scanned/imported into THIS session at all -- the blind spot the
    counted-lines variance report can't see. A line that was counted and
    came back zero/different is a variance; an item that was simply never
    scanned looks identical to "everything's fine" without this, whether
    that's an honest miss (a skipped rack) or a deliberate one (an item
    someone doesn't want found short)."""
    session = await _get_session(ctx, session_id)
    store_id = session.get("store_id")
    is_hq = not store_id
    stock_collection = store_stock_collection if store_id else inventory_collection

    # division/section/department are NOT reliable fields on the stock doc
    # itself (store_stock_collection/inventory_collection) -- they almost
    # never carry them; that's catalogue data, living on product_collection
    # and resolved per-barcode (same source _lookup_product/_check_scope use
    # for a live scan). Filtering this query directly against the stock
    # doc's own division/section/department silently matched nothing
    # whenever a session had a scope tag, making this report always come
    # back empty. Resolve scope from the catalogue instead.
    scope_wanted = {f: (session.get(f) or "").strip() for f in ("division", "section", "department")}
    scope_wanted = {f: v for f, v in scope_wanted.items() if v}

    query: Dict[str, Any] = {"tenant_id": ctx["tenant_id"], "stockQty": {"$gt": 0}}
    if store_id:
        query["store_id"] = store_id

    counted_barcodes = set(await stock_take_lines_collection.distinct("barcode", {"session_id": session_id}))

    projection = {"barcode": 1, "description": 1, "sku": 1}
    if is_hq:
        projection["stockQty"] = 1

    candidates = []
    barcodes_needed = set()
    async for doc in stock_collection.find(query, projection):
        bc = (doc.get("barcode") or "").strip()
        if not bc or bc in counted_barcodes:
            continue
        candidates.append(doc)
        barcodes_needed.add(bc)

    product_meta: Dict[str, dict] = {}
    if barcodes_needed:
        async for p in product_collection.find(
            {"tenant_id": ctx["tenant_id"], "$or": [{"barcode": {"$in": list(barcodes_needed)}}, {"variants.barcode": {"$in": list(barcodes_needed)}}]},
            {"barcode": 1, "division": 1, "section": 1, "department": 1, "has_variants": 1, "variants.barcode": 1},
        ):
            meta = {"division": p.get("division", ""), "section": p.get("section", ""), "department": p.get("department", "")}
            if p.get("barcode"):
                product_meta[str(p["barcode"]).strip()] = meta
            for v in p.get("variants") or []:
                vb = (v.get("barcode") or "").strip()
                if vb:
                    product_meta[vb] = meta

    missing = []
    for doc in candidates:
        bc = (doc.get("barcode") or "").strip()
        meta = product_meta.get(bc, {})
        division = meta.get("division", "")
        section = meta.get("section", "")
        department = meta.get("department", "")
        if scope_wanted.get("division") and division != scope_wanted["division"]:
            continue
        if scope_wanted.get("section") and section != scope_wanted["section"]:
            continue
        if scope_wanted.get("department") and department != scope_wanted["department"]:
            continue
        row = {
            "barcode": bc, "product": doc.get("description", "") or bc, "sku": doc.get("sku", ""),
            "division": division, "section": section, "department": department,
        }
        # system_qty omitted for a store-scoped caller -- same reasoning as
        # _serialize_line: this report is "go count this item", not another
        # door into the same baseline numbers the Variance column hides.
        if is_hq:
            row["system_qty"] = float(doc.get("stockQty", 0))
        missing.append(row)

    return {"data": missing, "count": len(missing)}


class ScanPayload(BaseModel):
    barcode: str = Field(min_length=1)
    qty: float = 1.0  # how many units this scan represents -- usually 1 per physical scan


@router.post("/sessions/{session_id}/scan")
async def scan_item(
    session_id: str,
    payload: ScanPayload,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="This session is no longer open.")

    barcode = payload.barcode.strip()
    if not barcode:
        raise HTTPException(status_code=400, detail="Barcode is required.")

    info = await _lookup_product(ctx["tenant_id"], barcode)
    if not info:
        # Blocked here rather than let through as an "unlisted" line and
        # caught later at posting -- a barcode with no Product Master match
        # is almost always a mis-scan/damaged barcode or a product that was
        # never set up, not real stock. Catching it the instant it's
        # scanned means the counter fixes it (rescan, or check the barcode)
        # while they're still standing in front of the item, instead of
        # discovering a nameless, SKU-less adjustment line only once the
        # whole session is posted.
        raise HTTPException(
            status_code=404,
            detail=f"Barcode '{barcode}' was not found in the Product Master. Add it to the catalogue first, or rescan -- it may be mis-scanned/damaged.",
        )
    _check_scope(session, info)
    system_qty = await _system_qty(ctx["tenant_id"], session.get("store_id"), barcode)

    # A single atomic upsert, not read-then-write -- a shared login scanning
    # from several devices at once can hit the exact same barcode within
    # milliseconds of each other. $inc/$setOnInsert in one update_one call
    # means two concurrent scans of an already-counted barcode always both
    # land (neither read-then-write can silently clobber the other's add),
    # and two concurrent FIRST scans of a brand-new barcode still only ever
    # create one line for it, not two.
    result = await stock_take_lines_collection.update_one(
        {"session_id": session_id, "barcode": barcode},
        {
            "$inc": {"counted_qty": payload.qty},
            "$set": {"counted_by": ctx.get("admin_name", ""), "counted_at": datetime.utcnow()},
            "$setOnInsert": {
                "session_id": session_id, "tenant_id": ctx["tenant_id"], "barcode": barcode,
                "sku": info.get("sku", ""), "product": info.get("product", "") or barcode,
                "division": info.get("division", ""), "section": info.get("section", ""),
                "department": info.get("department", ""),
                "system_qty": system_qty, "unlisted": not bool(info),
            },
        },
        upsert=True,
    )
    if result.upserted_id is not None:
        await stock_take_sessions_collection.update_one({"_id": session["_id"]}, {"$inc": {"line_count": 1}})
        doc = await stock_take_lines_collection.find_one({"_id": result.upserted_id})
    else:
        doc = await stock_take_lines_collection.find_one({"session_id": session_id, "barcode": barcode})
    return _serialize_line(doc, is_hq=not active_store_id(ctx))


class ImportRow(BaseModel):
    barcode: str
    counted_qty: float


class ImportPayload(BaseModel):
    rows: List[ImportRow]


@router.post("/sessions/{session_id}/import")
async def import_counts(
    session_id: str,
    payload: ImportPayload,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    """Bulk-populate counted quantities from a parsed CSV/Excel sheet (the
    frontend parses the file client-side with papaparse/xlsx, same as the
    bulk-staff-import convention elsewhere, and posts plain rows here) --
    for a count covering hundreds of SKUs where scanning one-by-one through
    a browser is impractical. A barcode already in this session gets its
    counted_qty overwritten (lets a sheet be re-uploaded to correct itself);
    a new barcode is added exactly like a fresh scan, including a lookup
    against the Product Master for its name/division/section/department
    and its system quantity snapshot."""
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="This session is no longer open.")

    imported = 0
    unlisted_barcodes: List[str] = []
    skipped_out_of_scope: List[str] = []
    new_lines = 0
    for row in payload.rows:
        bc = row.barcode.strip()
        if not bc:
            continue

        info = await _lookup_product(ctx["tenant_id"], bc)
        try:
            _check_scope(session, info)
        except HTTPException:
            skipped_out_of_scope.append(bc)
            continue

        existing = await stock_take_lines_collection.find_one({"session_id": session_id, "barcode": bc})
        if existing:
            await stock_take_lines_collection.update_one(
                {"_id": existing["_id"]},
                {"$set": {"counted_qty": row.counted_qty, "counted_by": ctx.get("admin_name", ""), "counted_at": datetime.utcnow()}},
            )
            imported += 1
            continue

        if not info:
            # Same rule as a live scan (see scan_item) -- a barcode with no
            # Product Master match never becomes a new line, listed or not.
            # Unlike the live scan it can't raise and stop the whole sheet
            # mid-upload, so it's skipped and reported back instead, same
            # convention as skipped_out_of_scope above.
            unlisted_barcodes.append(bc)
            continue
        system_qty = await _system_qty(ctx["tenant_id"], session.get("store_id"), bc)
        doc = {
            "session_id": session_id, "tenant_id": ctx["tenant_id"], "barcode": bc,
            "sku": info.get("sku", ""), "product": info.get("product", "") or bc,
            "division": info.get("division", ""), "section": info.get("section", ""), "department": info.get("department", ""),
            "system_qty": system_qty, "counted_qty": row.counted_qty,
            "counted_by": ctx.get("admin_name", ""), "counted_at": datetime.utcnow(),
            "unlisted": False,
        }
        await stock_take_lines_collection.insert_one(doc)
        imported += 1
        new_lines += 1

    if new_lines:
        await stock_take_sessions_collection.update_one({"_id": session["_id"]}, {"$inc": {"line_count": new_lines}})
    return {
        "message": "Import complete", "imported": imported,
        "unlisted_barcodes": unlisted_barcodes, "skipped_out_of_scope": skipped_out_of_scope,
    }


class LineUpdate(BaseModel):
    counted_qty: float


@router.patch("/sessions/{session_id}/lines/{line_id}")
async def update_line(
    session_id: str,
    line_id: str,
    payload: LineUpdate,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="This session is no longer open.")
    try:
        oid = ObjectId(line_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid line ID.")
    result = await stock_take_lines_collection.update_one(
        {"_id": oid, "session_id": session_id},
        {"$set": {"counted_qty": payload.counted_qty, "counted_by": ctx.get("admin_name", ""), "counted_at": datetime.utcnow()}},
    )
    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Line not found in this session.")
    doc = await stock_take_lines_collection.find_one({"_id": oid})
    return _serialize_line(doc, is_hq=not active_store_id(ctx))


@router.delete("/sessions/{session_id}/lines/{line_id}")
async def delete_line(
    session_id: str,
    line_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="This session is no longer open.")
    try:
        oid = ObjectId(line_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid line ID.")
    result = await stock_take_lines_collection.delete_one({"_id": oid, "session_id": session_id})
    if not result.deleted_count:
        raise HTTPException(status_code=404, detail="Line not found in this session.")
    await stock_take_sessions_collection.update_one({"_id": session["_id"]}, {"$inc": {"line_count": -1}})
    return {"message": "Line removed."}


@router.post("/sessions/{session_id}/post")
async def post_session(
    session_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="This session has already been posted or cancelled.")

    lines = [doc async for doc in stock_take_lines_collection.find({"session_id": session_id})]
    variance_lines = [l for l in lines if abs(float(l.get("counted_qty", 0)) - float(l.get("system_qty", 0))) > 0.0001]

    adjustment_id = ""
    if variance_lines:
        adj_payload = {
            "warehouse": session.get("store_name", "") if not session.get("store_id") else "",
            "ref_no": f"STOCKTAKE-{session_id}",
            "created_by": ctx.get("admin_name", "Stock Take"),
            "note": f"Posted from Stock Take session {session_id}" + (f" ({session.get('note')})" if session.get("note") else ""),
            "lines": [
                {
                    "barcode": l["barcode"], "sku": l.get("sku", ""), "product": l.get("product", ""),
                    "division": l.get("division", ""), "section": l.get("section", ""), "department": l.get("department", ""),
                    "qty_change": round(float(l.get("counted_qty", 0)) - float(l.get("system_qty", 0)), 3),
                    "reason": "Physical count correction",
                    "remarks": f"Stock take: system {l.get('system_qty', 0)} -> counted {l.get('counted_qty', 0)}",
                }
                for l in variance_lines
            ],
        }
        result = await create_stock_adjustment(adj_payload, ctx)
        adjustment_id = result.get("id", "")

    await stock_take_sessions_collection.update_one(
        {"_id": session["_id"]},
        {"$set": {
            "status": "posted", "posted_at": datetime.utcnow(), "adjustment_id": adjustment_id,
            "variance_count": len(variance_lines),
        }},
    )
    # variance_count omitted from the response for a store-scoped caller --
    # same reasoning as _serialize_line/_serialize_session: this login
    # should never learn the shrinkage count, even via the post confirmation.
    resp = {"message": "Stock take posted.", "adjustment_id": adjustment_id}
    if not active_store_id(ctx):
        resp["variance_count"] = len(variance_lines)
    return resp


@router.get("/sessions/{session_id}/reconciliation")
async def session_reconciliation(
    session_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    """Per-item reconciliation for one POSTED session: system qty (and
    whether that figure came from a Data Hub bulk import vs live/organic
    stock), the physical count, and the resulting variance -- the "what
    changed in this one count" close-up that complements /variance-report's
    cross-session trend-finding. HQ-only, same reasoning as
    _serialize_line/_serialize_session: a store login doing the physical
    count must never see system_qty/variance, even after the fact."""
    session = await _get_session(ctx, session_id)
    if active_store_id(ctx):
        raise HTTPException(status_code=403, detail="Not available to a store login.")
    if session.get("status") != "posted":
        raise HTTPException(status_code=400, detail="This session hasn't been posted yet.")

    lines = [doc async for doc in stock_take_lines_collection.find({"session_id": session_id})]
    barcodes = [l.get("barcode", "") for l in lines if l.get("barcode")]

    store_id = session.get("store_id")
    stock_collection = store_stock_collection if store_id else inventory_collection
    source_query: Dict[str, Any] = {"tenant_id": ctx["tenant_id"], "barcode": {"$in": barcodes}}
    if store_id:
        source_query["store_id"] = store_id
    source_map: Dict[str, str] = {}
    async for doc in stock_collection.find(source_query, {"barcode": 1, "source": 1, "data_hub_batch_id": 1}):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        source_map[bc] = "Data Hub import" if (doc.get("source") == "data_hub_import" or doc.get("data_hub_batch_id")) else "Live stock"

    rows = []
    for l in lines:
        bc = l.get("barcode", "")
        counted_qty = float(l.get("counted_qty", 0))
        system_qty = float(l.get("system_qty", 0))
        variance = round(counted_qty - system_qty, 3)
        rows.append({
            "barcode": bc, "sku": l.get("sku", ""), "product": l.get("product", ""),
            "division": l.get("division", ""), "section": l.get("section", ""), "department": l.get("department", ""),
            "system_qty": system_qty, "source": source_map.get(bc, "Unknown"),
            "counted_qty": counted_qty, "counted_by": l.get("counted_by", ""),
            "variance": variance,
            "label": "Added" if variance > 0.0001 else "Discarded" if variance < -0.0001 else "Matched",
        })
    rows.sort(key=lambda r: abs(r["variance"]), reverse=True)

    summary = {
        "lines": len(rows),
        "added": sum(1 for r in rows if r["label"] == "Added"),
        "discarded": sum(1 for r in rows if r["label"] == "Discarded"),
        "matched": sum(1 for r in rows if r["label"] == "Matched"),
        "net_variance": round(sum(r["variance"] for r in rows), 3),
    }
    return {"data": rows, "summary": summary}


@router.get("/variance-report")
async def variance_report(days: int = Query(180, ge=1, le=3650), ctx: TenantCtx = Depends(get_any_tenant),
                           _tab: dict = Depends(require_staff_tab("reports.stockVarianceTrend"))):
    """Chronic-variance finder across every POSTED stock take in the lookback
    window -- a single count going negative is normal shrink/damage noise,
    but the same barcode landing short across MULTIPLE separate counts is
    the pattern a mis-scanned/damaged-barcode substitution leaves behind
    (one SKU keeps draining below what it ever sold, because its sales are
    silently being recorded against a different barcode someone scanned
    instead). Cancelled/open sessions are excluded -- they never touched
    real stock, so their lines are not evidence of anything."""
    since = datetime.utcnow() - timedelta(days=days)
    own_store = active_store_id(ctx)

    session_query: dict = {"tenant_id": ctx["tenant_id"], "status": "posted", "posted_at": {"$gte": since}}
    if own_store:
        session_query["store_id"] = own_store
    session_ids: List[str] = []
    async for doc in stock_take_sessions_collection.find(session_query, {"_id": 1}):
        session_ids.append(str(doc["_id"]))

    if not session_ids:
        return {"data": [], "sessions_considered": 0}

    agg: Dict[str, dict] = {}
    async for line in stock_take_lines_collection.find({"session_id": {"$in": session_ids}}):
        barcode = line.get("barcode", "")
        if not barcode:
            continue
        variance = round(float(line.get("counted_qty", 0)) - float(line.get("system_qty", 0)), 3)
        row = agg.setdefault(barcode, {
            "barcode": barcode, "sku": line.get("sku", ""), "product": line.get("product", ""),
            "division": line.get("division", ""), "section": line.get("section", ""), "department": line.get("department", ""),
            "times_counted": 0, "negative_sessions": 0, "positive_sessions": 0,
            "total_variance": 0.0, "last_variance_at": None,
        })
        row["times_counted"] += 1
        row["total_variance"] += variance
        if variance < -0.0001:
            row["negative_sessions"] += 1
            if row["last_variance_at"] is None or line.get("counted_at", since) > row["last_variance_at"]:
                row["last_variance_at"] = line.get("counted_at")
        elif variance > 0.0001:
            row["positive_sessions"] += 1
        if line.get("product"):
            row["product"] = line["product"]

    rows = [r for r in agg.values() if r["negative_sessions"] >= 2]
    for r in rows:
        r["total_variance"] = round(r["total_variance"], 3)
    rows.sort(key=lambda r: (-r["negative_sessions"], r["total_variance"]))

    return {"data": rows, "sessions_considered": len(session_ids)}


@router.post("/sessions/{session_id}/cancel")
async def cancel_session(
    session_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    session = await _get_session(ctx, session_id)
    if session.get("status") != "open":
        raise HTTPException(status_code=409, detail="Only an open session can be cancelled.")
    await stock_take_sessions_collection.update_one({"_id": session["_id"]}, {"$set": {"status": "cancelled"}})
    return {"message": "Stock take cancelled."}


@router.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str,
    ctx: TenantCtx = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.stockTake")),
):
    """Open or cancelled sessions can be removed outright -- neither has
    touched real stock. A posted session stays: it's linked to a real
    stock adjustment already applied to inventory, and deleting the
    session record would sever that audit trail without undoing the
    adjustment itself."""
    session = await _get_session(ctx, session_id)
    if session.get("status") == "posted":
        raise HTTPException(
            status_code=409,
            detail="A posted stock take can't be deleted -- it's linked to a real stock adjustment that already applied to inventory.",
        )
    await stock_take_lines_collection.delete_many({"session_id": session_id})
    await stock_take_sessions_collection.delete_one({"_id": session["_id"]})
    return {"message": "Stock take session deleted."}
