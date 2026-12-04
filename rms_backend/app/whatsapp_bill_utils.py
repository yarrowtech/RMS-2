"""WhatsApp bill-link message via AiSensy -- sent to the customer right
after a Cashier POS bill is saved, same "unconfigured means skipped, not
broken" pattern sms_utils.py and email_utils.py already use.

A tenant can opt in to sending these through its OWN AiSensy account
instead of the shared platform one -- see the /hq/settings/whatsapp/billing
routes in hq_store_routes.py (config lives on tenants_collection under
`whatsapp_integrations.billing`, same shape/precedent as `invoice_smtp`).
A tenant's own config (if enabled) wins first; the platform-wide
AISENSY_API_KEY / AISENSY_CAMPAIGN_NAME .env values are the fallback for
every tenant that hasn't set its own -- same two-rung chain
email_utils._tenant_invoice_conf / module-level `conf` already uses.

WhatsApp Business API does not allow a business to send free-text to a
customer who hasn't messaged first -- only a pre-approved template message
is allowed. The campaign name (tenant's own, or the platform's) must be the
exact name of an already-approved template in that AiSensy account, and its
parameter ORDER must match BILL_TEMPLATE_PARAM_ORDER below -- change one,
change the other. The template itself needs exactly two variables: the
sending store's name, and the link to view the bill, in that order, e.g.:

    "Hi! Your bill from {{1}} is ready. View it here: {{2}}"

This is deliberately billing-only for now -- a tenant wanting WhatsApp for
marketing/CRM broadcasts later gets its own `whatsapp_integrations.<purpose>`
document alongside this one, not a rework of this module.
"""
import asyncio
from typing import Optional

import requests

from .config import settings
from .db import whatsapp_bill_failures_collection, tenants_collection
from .secret_box import decrypt_secret

AISENSY_API_URL = "https://backend.aisensy.com/campaign/t1/api/v2"

# {{1}} = store/tenant name, {{2}} = bill link -- must match the approved
# AiSensy template's own variable order exactly.
BILL_TEMPLATE_PARAM_ORDER = ("store_name", "bill_link")


async def _tenant_whatsapp_conf(tenant_id: str) -> Optional[dict]:
    """A tenant's own AiSensy billing config, if it has one enabled. Returns
    None (never a half-filled dict) so callers can just fall through to the
    platform default on any missing/disabled/blank case."""
    if not tenant_id:
        return None
    tenant = await tenants_collection.find_one({"tenant_id": tenant_id}, {"whatsapp_integrations": 1})
    cfg = ((tenant or {}).get("whatsapp_integrations") or {}).get("billing") or {}
    if not cfg.get("enabled"):
        return None
    api_key = decrypt_secret(cfg.get("api_key_encrypted") or "")
    campaign_name = cfg.get("campaign_name") or ""
    if not (api_key and campaign_name):
        return None
    return {
        "api_key": api_key,
        "campaign_name": campaign_name,
        "country_code": cfg.get("country_code") or settings.whatsapp_default_country_code,
    }


def _platform_conf() -> Optional[dict]:
    if not (settings.aisensy_api_key and settings.aisensy_campaign_name):
        return None
    return {
        "api_key": settings.aisensy_api_key,
        "campaign_name": settings.aisensy_campaign_name,
        "country_code": settings.whatsapp_default_country_code,
    }


async def _resolve_conf(tenant_id: Optional[str]) -> Optional[dict]:
    return await _tenant_whatsapp_conf(tenant_id) or _platform_conf()


async def whatsapp_bill_configured(tenant_id: Optional[str] = None) -> bool:
    return bool(await _resolve_conf(tenant_id))


def _destination_number(mobile: str, country_code: str) -> Optional[str]:
    """AiSensy expects the full number with country code, no "+"/spaces/
    dashes. Customer mobiles are stored as plain 10-digit Indian numbers
    (same assumption sms_utils.py already makes) -- strip anything else
    off, then prefix the configured country code once."""
    digits = "".join(ch for ch in (mobile or "") if ch.isdigit())
    if digits.startswith(country_code) and len(digits) > 10:
        return digits
    if len(digits) == 10:
        return f"{country_code}{digits}"
    return None


def _send_sync(api_key: str, campaign_name: str, destination: str, store_name: str, bill_link: str) -> bool:
    response = requests.post(
        AISENSY_API_URL,
        json={
            "apiKey": api_key,
            "campaignName": campaign_name,
            "destination": destination,
            "userName": store_name,
            "templateParams": [store_name, bill_link],
        },
        timeout=15,
    )
    return response.ok


async def send_bill_whatsapp(mobile: str, store_name: str, bill_link: str, tenant_id: Optional[str] = None, context: str = "") -> bool:
    """One bill-link message to one customer. Never raises -- a send
    failure is logged to whatsapp_bill_failures_collection and reported
    back as False, never allowed to affect the bill save it's called
    after."""
    conf = await _resolve_conf(tenant_id)
    if not conf:
        return False
    destination = _destination_number(mobile, conf["country_code"])
    if not destination or not bill_link:
        return False
    try:
        return await asyncio.to_thread(_send_sync, conf["api_key"], conf["campaign_name"], destination, store_name, bill_link)
    except Exception as exc:
        await whatsapp_bill_failures_collection.insert_one({
            "to": mobile, "context": context, "error": str(exc),
        })
        return False


async def send_whatsapp_billing_test(conf_override: dict, to_mobile: str) -> bool:
    """Used by POST /hq/settings/whatsapp/billing/test -- sends the real
    bill-link template with placeholder values so a bad API key / wrong
    campaign name shows up immediately, the same way
    send_tenant_invoice_smtp_test_email does for the email side."""
    api_key = conf_override.get("api_key") or ""
    campaign_name = conf_override.get("campaign_name") or ""
    country_code = conf_override.get("country_code") or settings.whatsapp_default_country_code
    if not (api_key and campaign_name):
        return False
    destination = _destination_number(to_mobile, country_code)
    if not destination:
        return False
    try:
        return await asyncio.to_thread(
            _send_sync, api_key, campaign_name, destination, "Test Store", "https://example.com/test-bill"
        )
    except Exception:
        return False
