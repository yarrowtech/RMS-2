"""Product/barcode-level discount evaluation -- one formula, used wherever a
discount might apply (POS billing, admin/inventory previews), so a schedule
check or percent-vs-flat calculation is never computed two different ways
in two different places.

Fields live directly on the product document (or on a variant sub-document,
same shape) alongside mrp/selling_price/cost_price:
  discount_enabled:    bool
  discount_type:       "percent" | "flat"
  discount_value:       float   -- percent off MRP, or a flat rupee amount off
  discount_starts_at:   str/ISO date, optional -- blank means "no start limit"
  discount_ends_at:     str/ISO date, optional -- blank means "no end limit"
"""
from datetime import datetime
from typing import Optional

DISCOUNT_FIELDS = (
    "discount_enabled", "discount_type", "discount_value",
    "discount_starts_at", "discount_ends_at",
)


def resolve_discount_doc(doc: dict, store_id: Optional[str] = None) -> dict:
    """`doc` is a product or variant sub-document, which may carry a
    `store_discounts: {store_id: {<DISCOUNT_FIELDS>}}` map alongside its own
    top-level discount_* fields -- the top-level fields are the "all
    stores" default, store_discounts holds per-store overrides. A store's
    own override always wins over the default for that store; with no
    store_id (or no override for it), the default is returned unchanged.
    Callers (discount_is_active/discounted_price) don't need to know any of
    this -- they just get back a plain dict with the 5 DISCOUNT_FIELDS."""
    if store_id:
        override = ((doc or {}).get("store_discounts") or {}).get(store_id)
        if override:
            return override
    return doc or {}


def _parse_dt(value) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=None)
    except Exception:
        pass
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d")
    except Exception:
        return None


def discount_is_active(doc: dict, now: Optional[datetime] = None) -> bool:
    if not doc or not doc.get("discount_enabled"):
        return False
    if float(doc.get("discount_value") or 0) <= 0:
        return False
    now = now or datetime.utcnow()
    starts = _parse_dt(doc.get("discount_starts_at"))
    ends = _parse_dt(doc.get("discount_ends_at"))
    if starts and now < starts:
        return False
    # A date-only "ends at" should still cover the whole of that day.
    if ends and now > ends.replace(hour=23, minute=59, second=59):
        return False
    return True


def discounted_price(base_price: float, doc: dict, now: Optional[datetime] = None) -> float:
    """Returns the discounted price if an active discount applies, else
    base_price unchanged. Never raises/returns negative -- a flat discount
    larger than the price floors at 0."""
    base_price = float(base_price or 0)
    if base_price <= 0 or not discount_is_active(doc, now):
        return round(base_price, 2)
    value = float(doc.get("discount_value") or 0)
    if (doc.get("discount_type") or "percent") == "flat":
        result = base_price - value
    else:
        result = base_price * (1 - value / 100.0)
    return round(max(result, 0.0), 2)
