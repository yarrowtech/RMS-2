

from passlib.context import CryptContext
from datetime import datetime, timedelta
from jose import jwt
from app.config import settings  

# Password hashing setup
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Use env-configured JWT values
SECRET_KEY = settings.secret_key
ALGORITHM = settings.jwt_algorithm
ACCESS_TOKEN_EXPIRE_MINUTES = settings.access_token_expire_minutes


#  Password Utilities

def hash_password(password: str) -> str:
    """Hashes a plain password using bcrypt."""
    return pwd_context.hash(password)

def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verifies a plain password against the stored hash."""
    return pwd_context.verify(plain_password, hashed_password)


# JWT Token Utilities

def create_access_token(data: dict, expires_delta: timedelta | None = None) -> str:
    """Creates a JWT token that expires in the configured time."""
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


# GSTIN checksum verification
#
# KYB submission (hq_store_routes.py, vendor_routes.py) previously only
# regex-matched the GSTIN's shape (2 digits + 5 letters + 4 digits + 1
# letter + 1 alnum + 'Z' + 1 alnum) — that accepts any string of the right
# shape, typo or not, since the 15th character is actually a computed check
# digit, not a free choice. This is the free, no-third-party half of real
# GSTIN validation; confirming the number is genuinely REGISTERED (and to
# whom) still needs a paid GSTN-approved KYC API (Surepass/Karza/Signzy —
# not implemented, would need an account + API key on the retailer's side).
_GSTIN_CODEPOINTS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def gstin_checksum_valid(gstin: str) -> bool:
    """True if the 15th character is the correct GSTIN check digit for the
    first 14 characters. Does NOT confirm the GSTIN is actually registered —
    only that it isn't a typo/fabricated string of the right shape."""
    gstin = (gstin or "").strip().upper()
    if len(gstin) != 15 or any(ch not in _GSTIN_CODEPOINTS for ch in gstin):
        return False
    factor = 1
    total = 0
    for char in gstin[:-1]:
        digit = _GSTIN_CODEPOINTS.index(char) * factor
        digit = (digit // 36) + (digit % 36)
        total += digit
        factor = 2 if factor == 1 else 1
    checksum_digit = (36 - (total % 36)) % 36
    return _GSTIN_CODEPOINTS[checksum_digit] == gstin[-1]


import random


async def generate_tenant_barcode(tenant_id: str) -> str:
    """One shared barcode generator for every auto-generated barcode in the
    app (Add Product, the Inventory module's fallback generator, and a
    GRC-received item with no real vendor barcode) -- replaces the old
    generic '890' + 9 random digits scheme (no tenant identity at all) and
    GRC's 'WALKIN/{grn_no}/{index}' fallback (a string, not a scannable
    numeric-style code) with one consistent TENANT-PREFIXED format:
    first letter of the tenant's company name + a 7-digit random number,
    e.g. 'R7898901' for a tenant named Raphaaa.

    Lives here (not in products.py/inventory_product_routes.py/
    grn_routes.py) specifically to avoid a circular import -- those three
    files already import helpers from each other via local (in-function)
    imports to dodge load-order cycles; a neutral, DB-touching-but-
    route-free module avoids adding yet another one.

    Retries on collision within this tenant's own catalogue (product_
    collection's barcode AND variants.barcode) -- same discipline the
    invoice/PO number generators elsewhere in this codebase already use.
    Existing barcodes (including any tenant's legacy imported catalogue)
    are never touched; this only ever produces a NEW barcode.
    """
    from .db import tenants_collection, product_collection

    tenant = await tenants_collection.find_one({"tenant_id": tenant_id}, {"company_name": 1})
    company_name = ((tenant or {}).get("company_name") or tenant_id or "T").strip()
    first_word = next((w for w in company_name.split() if w), "T")
    prefix = (first_word[0] if first_word[0].isalnum() else "T").upper()

    for _ in range(20):
        candidate = f"{prefix}{random.randint(1000000, 9999999)}"
        conflict = await product_collection.find_one({
            "tenant_id": tenant_id,
            "$or": [{"barcode": candidate}, {"variants.barcode": candidate}],
        }, {"_id": 1})
        if not conflict:
            return candidate
    # Astronomically unlikely (20 misses in a 9M-value space per tenant),
    # but never return a colliding barcode -- widen to 8 digits as a
    # last-resort escape hatch instead.
    return f"{prefix}{random.randint(10000000, 99999999)}"
