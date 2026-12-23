from motor.motor_asyncio import AsyncIOMotorClient
from .config import settings

# No socketTimeoutMS was set before, which defaults to unlimited — if a
# single write lands on a connection that goes quiet mid-request (a flaky
# network blip, an Atlas node mid-failover), the driver just waits forever
# instead of erroring out. That's exactly what turned several large Citimart
# imports into multi-minute hangs instead of a quick, retryable failure.
# These bounds make a stuck request fail within ~45s instead of hanging.
client = AsyncIOMotorClient(
    settings.mongodb_uri,
    connectTimeoutMS=20000,
    serverSelectionTimeoutMS=20000,
    socketTimeoutMS=45000,
)
db = client[settings.mongodb_db]

admins_collection = db["admins"]
platform_settings_collection = db["platform_settings"]
promotions_collection = db["promotions"]
discount_rules_collection = db["discount_rules"]
# Loyalty program -- one settings doc per tenant (earn/redeem rates, on/off),
# one customer_loyalty doc per (tenant_id, mobile) holding the VIP flag and
# points balance. See loyalty_routes.py.
loyalty_settings_collection = db["loyalty_settings"]
customer_loyalty_collection = db["customer_loyalty"]
# One document per login (not per admin) — an admin logged in on 3 devices
# has 3 docs here. expires_at mirrors the JWT's own expiry so a Mongo TTL
# index auto-deletes stale sessions without a cron job; revoking one early
# (remote logout) just deletes the doc directly.
active_sessions_collection = db["active_sessions"]
# Lightweight sub-logins an HQ or store admin can create for a single store
# (e.g. a cashier terminal) — username+password instead of a real email,
# scoped to one store and a capped subset of tabs. Fully separate from
# admins_collection; see deps.get_tenant / store_helper.get_store_context
# for how a "STAFF" JWT role is resolved against this collection instead.
staff_users_collection = db["staff_users"]

# Stock Take (cycle count): a session header + its counted lines. Posting a
# session never writes inventory directly -- it hands its variances to the
# existing /stock-adjustments endpoint (inventoryroutes.py), the same path a
# manual adjustment already goes through.
stock_take_sessions_collection = db["stock_take_sessions"]
stock_take_lines_collection = db["stock_take_lines"]
vendors_collection = db["vendors"]
orders_collection = db["orders"]
purchaseorders_collection = db["purchase_orders"]
grc_collection = db["grc"]

grn_collection       = db["grn"]
purchase_invoice_collection = db["purchase_invoices"]
thirdparty_vendors_collection = db["thirdparty_vendors"]
bookings_collection = db["thirdparty_bookings"]
tasklist_collection = db["tasklist"]
checklist_collection = db["checklists"]
product_mapping_collection = db["product_mapping"]
inventory_collection = db["inventory"]
product_collection = db["products"]
reorder_rules_collection = db["reorder_rules"]
stock_adjustments_collection = db["stock_adjustments"]
product_change_log_collection = db["product_change_log"]
damage_return_collection     = db["damage_return"]
supplier_returns_collection  = db["supplier_returns"]
document_messages_collection = db["document_messages"]
sales_collection = db["sales"]
stock_transfers_collection = db["stock_transfers"]
budgets_collection = db["budgets"]
calendar_events_collection = db["calendar_events"]
stores_collection = db["stores"]
vendor_invites_collection   = db["vendor_invites"]
questionnaire_collection    = db["vendor_questionnaires"]
store_stock_collection      = db["store_stock"]
stock_allocations_collection = db["stock_allocations"]
mbuyer_order_details_collection = db["mbuyer_order_details"]
sample_real_collection = db["sample_real_records"]
mbuyer_grc_collection = db["mbuyer_grc"]
mbuyer_product_desc_collection   = db["mbuyer_product_descriptions"]
mbuyer_gr_return_collection      = db["mbuyer_gr_returns"]
mbuyer_next_plan_collection      = db["mbuyer_next_plans"]
mbuyer_debit_note_collection     = db["mbuyer_debit_notes"]
tenants_collection = db["tenants"]
# One row per "unlock this paid department" request from a tenant's HQ
# admin — same pending/approve/decline shape as the existing single-store
# upgrade flow in store_upgrade_routes.py, reused for full retailer
# tenants instead of inventing a second billing/approval mechanism.
department_upgrade_requests_collection = db["department_upgrade_requests"]
vendor_tenant_links_collection = db["vendor_tenant_links"]
vendor_catalogue_collection    = db["vendor_catalogue"]
catalogue_inquiries_collection = db["catalogue_inquiries"]
catalogue_public_orders_collection = db["catalogue_public_orders"]
rfq_awards_collection        = db["rfq_awards"]
# WhatsApp Catalog+Cart integration (see routes/whatsapp_routes.py — stub,
# not wired into main.py yet; these two collections just need to exist so
# that module imports cleanly once credentials are ready to wire it in).
vendor_whatsapp_catalogs_collection = db["vendor_whatsapp_catalogs"]  # vendor_id <-> Meta catalog_id
tenant_whatsapp_numbers_collection  = db["tenant_whatsapp_numbers"]   # tenant_id <-> WhatsApp number buyers message from
procurement_notifications_collection = db["procurement_notifications"]
vendor_subscriptions_collection = db["vendor_subscriptions"]
vendor_subscription_payments_collection = db["vendor_subscription_payments"]
vendor_role_operations_collection = db["vendor_role_operations"]
business_connections_collection = db["business_connections"]
vendor_b2b_rfqs_collection = db["vendor_b2b_rfqs"]
vendor_b2b_orders_collection = db["vendor_b2b_orders"]
vendor_b2b_receipts_collection = db["vendor_b2b_receipts"]
vendor_b2b_invoices_collection = db["vendor_b2b_invoices"]
vendor_b2b_returns_collection = db["vendor_b2b_returns"]
vendor_b2b_stock_collection = db["vendor_b2b_stock"]
logistics_addon_requests_collection = db["logistics_addon_requests"]
vendor_b2b_stock_ledger_collection = db["vendor_b2b_stock_ledger"]
vendor_inventory_collection = db["vendor_inventory"]
vendor_inventory_ledger_collection = db["vendor_inventory_ledger"]
vendor_tenant_links_collection = db["vendor_tenant_links"]
fabric_themes_collection = db["fabric_themes"]
production_addon_requests_collection = db["production_addon_requests"]
# Generic vendor-integration API key (see routes/whatsapp_routes.py's
# "push order" endpoint) — lets a vendor's OWN system, BSP, or any WhatsApp
# tool (not just a direct Meta Cloud API webhook) send RMS an order, keyed
# by a vendor-specific API key rather than Meta's exact webhook format.
vendor_integration_keys_collection = db["vendor_integration_keys"]

# SUPERADMIN / PLATFORM COLLECTIONS 
# =========================
settings_collection = db["settings"]
audit_logs_collection = db["audit_logs"]
announcements_collection = db["announcements"]
api_keys_collection = db["api_keys"]
webhooks_collection = db["webhooks"]
content_pages_collection = db["content_pages"]
flagged_content_collection = db["flagged_content"]
users_collection = db["users"]
invoices_collection = db["invoices"]
onboarding_requests_collection = db["onboarding_requests"]
store_upgrade_requests_collection = db["store_upgrade_requests"]
store_upgrade_payments_collection = db["store_upgrade_payments"]
retailer_signups_collection = db["retailer_signups"]
# A retailer plan (retailer_plans.py) bundles a flat admin-seat count per
# tier. Rather than forcing a full tier upgrade just to add one more admin
# past that limit, a retailer can buy extra seats individually — this
# collection is the payment record for that; the actual bonus seat count
# lives on tenants_collection.bonus_admin_seats, incremented on capture.
retailer_seat_addon_payments_collection = db["retailer_seat_addon_payments"]
# Same idea as the seat add-on above, but for extra store/branch slots —
# except this one is a RECURRING monthly charge, not a permanent unlock,
# since a store carries ongoing operational cost unlike an admin seat. One
# active document per tenant (upserted, like vendor_subscriptions_collection)
# tracking the current paid quantity + expiry; the payment collection below
# is just the payment history/idempotency record.
retailer_store_addons_collection = db["retailer_store_addons"]
retailer_store_addon_payments_collection = db["retailer_store_addon_payments"]
# Extra POS-terminal slots, same shape as the admin-seat add-on above (a
# one-time, permanent unlock — not recurring like the store add-on). The
# bonus count lives on tenants_collection.bonus_pos_seats; this is just the
# payment history/idempotency record. See retailer_pos_addon_routes.py.
retailer_pos_addon_payments_collection = db["retailer_pos_addon_payments"]
pos_terminals_collection = db["pos_terminals"]
# Every email send failure lands here (SMTP not configured, send exception,
# etc.) so production has something queryable when a user reports "I never
# got the email" — print() output is easy to lose once stdout isn't a
# terminal someone is watching.
email_failures_collection = db["email_failures"]
sms_failures_collection = db["sms_failures"]
whatsapp_bill_failures_collection = db["whatsapp_bill_failures"]
# System-level failures — unhandled exceptions caught by main.py's global
# handler, plus specific spots worth logging even when the exception itself
# is swallowed for the caller (e.g. a webhook retry, a background cron
# tenant). Separate from audit_logs_collection (deliberate user actions)
# and email_failures_collection (one specific failure type) — this is the
# general "something broke" record that didn't exist anywhere before.
error_logs_collection = db["error_logs"]
support_tickets_collection = db["support_tickets"]
retailer_subscription_payments_collection = db["retailer_subscription_payments"]
barcode_label_settings_collection = db["barcode_label_settings"]

# Retailer finance is deliberately separate from purchase invoices and POS
# bills.  Those collections remain the operational source of truth; this
# collection stores the accounting vouchers that reference them.
finance_vouchers_collection = db["finance_vouchers"]
# Money paid to a vendor on account, not yet set against a bill (Finance -> Vendor ledger).
vendor_advances_collection = db["vendor_advances"]

# Production / job-work operational records. These are intentionally separate
# from purchase orders and GRNs: materials sent to a cutter/stitcher remain
# owned by the retailer and are reconciled against a job-work order.
job_work_orders_collection = db["job_work_orders"]
job_work_receipts_collection = db["job_work_receipts"]
style_bom_plans_collection = db["style_bom_plans"]
tech_packs_collection = db["tech_packs"]
design_projects_collection = db["design_projects"]
design_patterns_collection = db["design_patterns"]
design_samples_collection = db["design_samples"]
design_queries_collection = db["design_queries"]
design_research_collection = db["design_research"]
design_artworks_collection = db["design_artworks"]
design_change_requests_collection = db["design_change_requests"]
design_settings_collection = db["design_settings"]

# Daily shop-floor KPI logging (Pattern/Layering/Cutting/Stitching/Embroidery…).
# Floor workers have no login — a supervisor logs entries on their behalf, so
# floor_workers is a plain name directory, not a user/account collection.
floor_workers_collection = db["floor_workers"]
floor_ops_settings_collection = db["floor_ops_settings"]
daily_production_logs_collection = db["daily_production_logs"]
floor_log_deletions_collection = db["floor_log_deletions"]
production_routes_collection = db["production_routes"]
production_batches_collection = db["production_batches"]

# Fabric Lot/Roll ledger (Fabric & Production module — additive, manufacturer
# tenants only, gated the same way as the rest of Design & Pattern/Production).
# One document per physical fabric roll/lot received; running balance fields
# (issued/consumed/waste/returned) are updated as it's drawn down elsewhere in
# the module, never recomputed by summing history on every read.
fabric_lots_collection = db["fabric_lots"]

# HR module. Employees are NOT duplicated here — admins_collection is the
# single source of truth for who works at this tenant (name, department,
# store, status). These collections only hold HR-specific data layered on
# top of an existing admin record (keyed by admin_id), never a parallel
# employee list.
hr_employee_profiles_collection = db["hr_employee_profiles"]
hr_attendance_collection        = db["hr_attendance"]
hr_leave_requests_collection    = db["hr_leave_requests"]
hr_salary_records_collection    = db["hr_salary_records"]
hr_holidays_collection          = db["hr_holidays"]
hr_employee_transfers_collection = db["hr_employee_transfers"]

# The one deliberate exception to "no parallel employee list" above: floor
# staff (e.g. salespeople) who need HR tracking (division/section/floor)
# but never need a system login. Creating them never touches
# admins_collection, never sends a setup email, and never counts against
# the tenant's admin-seat limit.
hr_floor_staff_collection       = db["hr_floor_staff"]

# Forecast & Analytics automation output — recomputed wholesale on every
# cron run (delete-then-insert per tenant), not incrementally patched, so
# these always reflect exactly what the last run saw. Not a source of
# truth for anything; purely a cache of _compute_demand_forecast() output
# so the UI doesn't have to wait for a live computation to show alerts.
forecast_low_stock_alerts_collection = db["forecast_low_stock_alerts"]
forecast_restock_drafts_collection   = db["forecast_restock_drafts"]

# Same recomputed-wholesale-on-a-schedule pattern as the two collections
# above, applied to /inventory/current-stock's heavy Product Master +
# inventory join. ONE DOCUMENT PER ROW (not one big document per tenant) --
# a single document holding a whole tenant's rows still has to cross the
# wire in full on every read, which measured just as slow as the live join
# it was meant to replace. Per-row documents let an unfiltered page load use
# a real server-side skip/limit (sort_key is a precomputed, index-friendly
# sort string) and only pull back the ~100 rows it actually needs.
# inventory_current_stock_meta_collection holds the one small per-tenant
# summary/counts document (also wholesale-replaced every refresh) so a plain
# page load never needs to re-scan every row just to show totals.
inventory_current_stock_cache_collection = db["inventory_current_stock_cache"]
inventory_current_stock_meta_collection = db["inventory_current_stock_meta"]

# Same pattern again for Forecast & Analytics's /dashboard -- a single small
# JSON payload per tenant (unlike current-stock, there's no per-row volume
# problem here), so it's cached as ONE document per tenant, wholesale-
# replaced on every background refresh.
forecast_dashboard_cache_collection = db["forecast_dashboard_cache"]

# Generic cache for Forecast & Analytics endpoints whose heavy DB scan
# genuinely depends on request parameters (date ranges, history length,
# etc.) -- design-performance/raphaaa, design-themes/raphaaa and
# purchase-plan/raphaaa. Keyed by (tenant_id, endpoint name, a hash of the
# exact parameters used) rather than one document per tenant, since the
# same tenant can legitimately need several different cached results (one
# per distinct parameter combination actually requested). The background
# job only ever refreshes the DEFAULT parameter combination (what a tab
# shows on first open); a non-default combination is cached lazily the
# first time someone requests it, same cache-miss-fills-the-cache
# fallback the other caches use.
forecast_param_cache_collection = db["forecast_param_cache"]

# Raphaa pilot Sales & Stock Data Hub — audit + rollback log for every
# spreadsheet import run that wrote into inventory / store_stock / sales.
# Purely additive: nothing outside forecast_data_hub_routes.py reads or
# writes this collection, and it exists only so a bad import can be listed
# and reverted (stored previous quantities per location for stock runs,
# batch id for sales runs).
data_hub_imports_collection = db["data_hub_imports"]

# Raphaaa-only: cut/unstitched pieces waiting to be stitched, one document per
# (tenant, design_no). Kept apart from products/inventory on purpose so these
# pieces are never counted as sellable stock by any existing screen.
unstitched_stock_collection = db["unstitched_stock"]

# Citimart Data Hub — intentionally SEPARATE from the live store_stock/sales/
# products collections every other screen (POS, billing, GRN) reads and
# writes. This import only ever lands in its own collections and is read
# back only by the Citimart Data Hub's own forecasting/purchase-plan views —
# staged uploads do not change operations; only the explicit Citimart stock
# sync bridge can update inventory/store_stock after validation and approval.
citimart_stock_snapshot_collection = db["citimart_stock_snapshot"]
citimart_stock_stage_rows_collection = db["citimart_stock_stage_rows"]
citimart_sales_import_collection = db["citimart_sales_import"]
citimart_purchase_import_collection = db["citimart_purchase_import"]
citimart_purchase_stage_rows_collection = db["citimart_purchase_stage_rows"]
citimart_data_hub_imports_collection = db["citimart_data_hub_imports"]
citimart_stock_sync_audit_collection = db["citimart_stock_sync_audit"]
citimart_purchase_sync_audit_collection = db["citimart_purchase_sync_audit"]

# Citimart Store Ops — live per-store retail floor KPIs (footfall/NOB/billing
# time-slot logs + sales targets). Separate from the Data Hub above (that's
# bulk historical import for forecasting; this is day-to-day live entry) and,
# like it, fully isolated from the live sales/store_stock collections.
citimart_bill_logs_collection = db["citimart_bill_logs"]
citimart_footfall_logs_collection = db["citimart_footfall_logs"]
citimart_nob_logs_collection = db["citimart_nob_logs"]
citimart_sales_targets_collection = db["citimart_sales_targets"]
citimart_kpi_override_audit_collection = db["citimart_kpi_override_audit"]
citimart_day_submissions_collection = db["citimart_day_submissions"]

# Product-usage analytics (page views, feature clicks, session start/end,
# device type) — separate from audit_logs_collection, which is a
# compliance-style record of discrete admin actions. This is aggregate
# behavioural data for Super Admin's Usage Analytics tab, and ingestion is
# deliberately public (see analytics_routes.py) since half of what needs
# tracking — landing page visits, onboarding attempts — happens before
# anyone has a login token.
usage_events_collection = db["usage_events"]

# General staff task assignment — a department head or HQ admin hands a
# task to a specific admin (never floor staff, who have no login to see
# it). Separate from tasklist_collection above, which is the Merchandiser
# Buyer module's own purchasing-workflow to-do list, not a general one.
staff_tasks_collection = db["staff_tasks"]

# Internal RMS Communication Centre — tenant-scoped notifications raised when
# something in one department needs another admin/department's attention
# (e.g. a leave decision, a low-stock alert). Additive only: nothing else
# reads or writes here yet besides internal_notification_routes.py and the
# handful of one-line triggers added at existing action points.
internal_notifications_collection = db["internal_notifications"]
# A notification can be addressed to a whole department or every tenant
# admin. Its read state therefore belongs to each recipient, not to the
# shared notification row itself.
internal_notification_reads_collection = db["internal_notification_reads"]

# Comment threads attached to one specific business record (Tech Pack,
# wastage exception, purchase invoice) — see internal_document_comment_routes.py.
internal_document_comments_collection = db["internal_document_comments"]

# Real chat — one-to-one DMs and one channel per (department, store) — see
# internal_chat_routes.py. Separate from internal_notifications_collection
# (system-raised alerts) and internal_document_comments_collection (threads
# tied to one specific record).
internal_chat_messages_collection = db["internal_chat_messages"]
internal_chat_reads_collection = db["internal_chat_reads"]
# Personal chat controls (hide/mute) and HQ-only department channel archival.
# Messages are never removed by these settings.
internal_chat_preferences_collection = db["internal_chat_preferences"]
internal_chat_channel_settings_collection = db["internal_chat_channel_settings"]

# Marketing department campaign planning and redemption impact tracking.
marketing_campaigns_collection = db["marketing_campaigns"]
marketing_offer_redemptions_collection = db["marketing_offer_redemptions"]
# Reach/click/share logs and sentiment feedback per campaign — no ad-platform
# integration exists, so these are staff-logged (like redemptions already
# are), not auto-tracked from a live banner.
marketing_campaign_engagement_collection = db["marketing_campaign_engagement"]
marketing_campaign_feedback_collection   = db["marketing_campaign_feedback"]

# Customer CRM - separate from POS bills. POS sales remain the transaction source;
# these collections hold enriched profiles, reminders and relationship notes.
customer_crm_profiles_collection = db["customer_crm_profiles"]
customer_crm_followups_collection = db["customer_crm_followups"]
customer_crm_feedback_collection  = db["customer_crm_feedback"]

# Lucky Draw — a Customer CRM sub-feature for festival slip contests (Puja,
# Diwali, anniversary sale, etc). Deliberately its own collections, never
# merged into sales/profiles, so a contest slip is never mistaken for a real
# purchase record or a CRM profile edit.
lucky_draw_campaigns_collection = db["lucky_draw_campaigns"]
lucky_draw_entries_collection = db["lucky_draw_entries"]
lucky_draw_results_collection = db["lucky_draw_results"]
# One row per reminder-email send run for a campaign (T-3/T-1/day-of), so HQ
# can see what went out and when without re-triggering a duplicate send.
lucky_draw_reminders_collection = db["lucky_draw_reminders"]
lucky_draw_import_batches_collection = db["lucky_draw_import_batches"]
# Winner-announcement broadcast — ONE doc per campaign (not one per send
# attempt, unlike reminders). Re-running the announcement after new
# entries show up, or after a partial failure, continues the SAME record
# rather than starting a fresh count, because lucky_draw_announcement_
# recipients_collection below is the thing that actually remembers who's
# already been messaged.
lucky_draw_announcements_collection = db["lucky_draw_announcements"]
# Durable per-recipient send state for the winner announcement. This is
# what makes a re-run safe: a row that already reached "sent" is never
# touched again (new sends only ever insert new "pending" rows for
# entrants who weren't in the audience last time, or retry rows still
# stuck on "pending"/"failed"), so running the broadcast twice — e.g.
# because new entries came in, or because the first run partially
# failed — never double-messages anyone who already got it.
lucky_draw_announcement_recipients_collection = db["lucky_draw_announcement_recipients"]

# Customer CRM coupons — its own tab, its own collection. A coupon isn't
# tied to Lucky Draw specifically (HQ can hand one to any customer), but
# lives in Customer CRM because that's where customer-facing offers live.
coupons_collection = db["customer_crm_coupons"]

# Customer CRM newsletter: one row per announcement HQ sends to opted-in customers.
newsletter_sends_collection = db["customer_crm_newsletter_sends"]

# Visual Merchandising — HQ plans product placement (floor/zone/rack/shelf,
# free-text rather than a separate managed hierarchy for Phase 1) inside a
# named "layout", publishes it to one or more stores, and each store
# executes + photographs the result. Three collections: the layout itself,
# its line-item placements, and the per-store task generated from each
# placement at publish time (task = the actual unit of work/compliance).
vm_layouts_collection = db["vm_layouts"]
vm_placements_collection = db["vm_placements"]
vm_tasks_collection = db["vm_tasks"]
vm_experiments_collection = db["vm_experiments"]
vm_location_nodes_collection = db["vm_location_nodes"]
# Phase 2: which admin covers which floor/zone at a store.
vm_staff_assignments_collection = db["vm_staff_assignments"]
# Phase 3 scaffold ONLY — no sensor/camera integration exists yet, so this
# collection stays empty in practice. The shape is here so a future
# integration has somewhere to write daily counts without a schema change;
# the API reports every zone as "no data yet" until something populates it.
vm_zone_traffic_collection = db["vm_zone_traffic"]

async def ensure_procurement_indexes():
    """Create the indexes required by catalogue/RFQ hot paths and idempotency."""
    await purchaseorders_collection.create_index([("tenant_id", 1), ("orderNo", 1)], name="po_tenant_number")
    await vm_location_nodes_collection.create_index([("tenant_id", 1), ("store_id", 1), ("parent_id", 1), ("type", 1), ("code", 1)], unique=True, name="vm_location_sibling_code_unique")
    await vm_location_nodes_collection.create_index([("tenant_id", 1), ("store_id", 1), ("active", 1), ("sort_order", 1)], name="vm_location_store_tree")
    await vm_layouts_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="vm_layout_tenant_status")
    await vm_placements_collection.create_index([("tenant_id", 1), ("layout_id", 1), ("created_at", 1)], name="vm_placement_layout")
    await vm_placements_collection.create_index([("tenant_id", 1), ("layout_id", 1), ("location_leaf_id", 1), ("barcode", 1)], name="vm_placement_location_product")
    await vm_tasks_collection.create_index([("tenant_id", 1), ("store_id", 1), ("status", 1), ("created_at", -1)], name="vm_task_store_status")
    await vm_tasks_collection.create_index([("tenant_id", 1), ("layout_id", 1)], name="vm_task_layout")
    await vm_tasks_collection.create_index([("tenant_id", 1), ("due_date", 1), ("status", 1), ("priority", 1)], name="vm_task_due_status_priority")
    await vm_tasks_collection.create_index([("tenant_id", 1), ("assigned_to", 1), ("status", 1)], name="vm_task_assignee_status")
    await vm_experiments_collection.create_index([("tenant_id", 1), ("layout_id", 1), ("status", 1), ("created_at", -1)], name="vm_experiment_layout_status")
    await sales_collection.create_index([("tenant_id", 1), ("store_id", 1), ("created_at", 1), ("type", 1)], name="sales_tenant_store_date_type")
    await catalogue_inquiries_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="inq_tenant_status_created")
    await catalogue_inquiries_collection.create_index([("vendor_id", 1), ("status", 1), ("created_at", -1)], name="inq_vendor_status_created")
    await catalogue_inquiries_collection.create_index([("tenant_id", 1), ("comparison_group_id", 1)], name="inq_tenant_comparison")
    await vendor_catalogue_collection.create_index([("vendor_id", 1), ("active", 1)], name="catalog_vendor_active")
    await vendor_catalogue_collection.create_index([("vendor_id", 1), ("vendor_barcode", 1)], name="catalog_vendor_gtin")
    await catalogue_public_orders_collection.create_index([("vendor_id", 1), ("status", 1), ("created_at", -1)], name="catalogue_public_vendor_status")
    await vendor_inventory_collection.create_index([("vendor_id", 1), ("catalogue_key", 1)], unique=True, name="vendor_inventory_catalogue_key")
    await vendor_inventory_ledger_collection.create_index([("vendor_id", 1), ("inventory_id", 1), ("created_at", -1)], name="vendor_inventory_ledger_item")
    await vendor_b2b_returns_collection.create_index([("buyer_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_returns_buyer")
    await vendor_b2b_returns_collection.create_index([("supplier_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_returns_supplier")
    await vendor_role_operations_collection.create_index([("vendor_id", 1), ("role", 1)], unique=True, name="vendor_role_operations_unique")
    await vendor_subscription_payments_collection.create_index("razorpay_order_id", unique=True, name="vendor_subscription_razorpay_order_unique")
    await vendor_subscription_payments_collection.create_index([("vendor_id", 1), ("created_at", -1)], name="vendor_subscription_payment_history")
    await vendor_catalogue_collection.create_index([("item_name", "text"), ("category", "text"), ("description", "text")], name="catalog_search_text")
    await rfq_awards_collection.create_index([("tenant_id", 1), ("idempotency_key", 1)], unique=True, name="award_tenant_idempotency")
    await rfq_awards_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="award_tenant_status")
    await procurement_notifications_collection.create_index([("recipient_type", 1), ("tenant_id", 1), ("read", 1), ("created_at", -1)], name="notif_buyer_unread")
    await procurement_notifications_collection.create_index([("recipient_type", 1), ("vendor_id", 1), ("read", 1), ("created_at", -1)], name="notif_vendor_unread")
    await vendors_collection.create_index([("marketplace_visible", 1), ("business_type", 1), ("name", 1)], name="vendor_marketplace_discovery")
    await business_connections_collection.create_index("pair_key", unique=True, name="business_connection_pair")
    await business_connections_collection.create_index([("requester_vendor_id", 1), ("created_at", -1)], name="business_connection_outgoing")
    await business_connections_collection.create_index([("target_vendor_id", 1), ("status", 1), ("created_at", -1)], name="business_connection_incoming")
    await vendor_b2b_rfqs_collection.create_index([("buyer_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_rfq_buyer_created")
    await vendor_b2b_rfqs_collection.create_index([("supplier_vendor_id", 1), ("status", 1), ("created_at", -1)], name="vendor_b2b_rfq_supplier_status")
    await vendor_b2b_orders_collection.create_index([("buyer_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_order_buyer_created")
    await vendor_b2b_orders_collection.create_index([("supplier_vendor_id", 1), ("status", 1), ("created_at", -1)], name="vendor_b2b_order_supplier_status")
    await vendor_b2b_invoices_collection.create_index([("buyer_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_invoice_buyer_created")
    await vendor_b2b_invoices_collection.create_index([("supplier_vendor_id", 1), ("created_at", -1)], name="vendor_b2b_invoice_supplier_created")
    await vendor_b2b_stock_collection.create_index([("vendor_id", 1), ("item_key", 1), ("unit", 1)], unique=True, name="vendor_b2b_stock_vendor_item")
    await vendor_b2b_stock_ledger_collection.create_index([("vendor_id", 1), ("created_at", -1)], name="vendor_b2b_stock_ledger_vendor_created")
    await finance_vouchers_collection.create_index([("tenant_id", 1), ("store_id", 1), ("created_at", -1)], name="finance_voucher_scope_created")
    await finance_vouchers_collection.create_index([("tenant_id", 1), ("voucher_type", 1), ("voucher_date", -1)], name="finance_voucher_type_date")
    await vendor_advances_collection.create_index([("tenant_id", 1), ("vendor_name", 1), ("date", -1)], name="vendor_advance_tenant_vendor_date")
    await job_work_orders_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="job_work_tenant_status_created")
    await job_work_orders_collection.create_index([("tenant_id", 1), ("job_worker_name", 1), ("status", 1)], name="job_work_tenant_worker_status")
    await job_work_orders_collection.create_index([("assigned_vendor_id", 1), ("status", 1), ("created_at", -1)], name="job_work_vendor_status_created")
    await job_work_receipts_collection.create_index([("tenant_id", 1), ("order_id", 1), ("received_at", -1)], name="job_work_receipt_order_created")
    await style_bom_plans_collection.create_index([("tenant_id", 1), ("style_name", 1), ("created_at", -1)], name="style_bom_tenant_style_created")
    await tech_packs_collection.create_index([("tenant_id", 1), ("design_no", 1), ("version", -1)], name="tech_pack_tenant_design_version")
    await design_projects_collection.create_index([("tenant_id", 1), ("design_no", 1)], unique=True, name="design_project_tenant_number")
    await design_projects_collection.create_index([("tenant_id", 1), ("status", 1), ("updated_at", -1)], name="design_project_tenant_status")
    await design_patterns_collection.create_index([("tenant_id", 1), ("project_id", 1), ("created_at", -1)], name="design_pattern_project_created")
    await design_samples_collection.create_index([("tenant_id", 1), ("project_id", 1), ("created_at", -1)], name="design_sample_project_created")
    await design_queries_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="design_query_tenant_status")
    await design_research_collection.create_index([("tenant_id", 1), ("category", 1), ("created_at", -1)], name="design_research_tenant_category")
    await design_artworks_collection.create_index([("tenant_id", 1), ("project_id", 1), ("updated_at", -1)], name="design_artwork_project_updated")
    await design_change_requests_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="design_change_tenant_status")
    await fabric_lots_collection.create_index([("tenant_id", 1), ("received_at", -1)], name="fabric_lot_tenant_received")
    await fabric_lots_collection.create_index([("tenant_id", 1), ("design_no", 1)], name="fabric_lot_tenant_design")
    await fabric_lots_collection.create_index([("tenant_id", 1), ("lot_no", 1), ("roll_no", 1)], name="fabric_lot_tenant_lot_roll")
    await onboarding_requests_collection.create_index([("status", 1), ("created_at", -1)], name="onboarding_status_created")
    await onboarding_requests_collection.create_index([("email", 1), ("account_type", 1), ("created_at", -1)], name="onboarding_email_type_created")
    await store_upgrade_requests_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="store_upgrade_tenant_status_created")
    await store_upgrade_payments_collection.create_index("razorpay_order_id", unique=True, name="store_upgrade_razorpay_order_unique")
    await store_upgrade_payments_collection.create_index([("request_id", 1), ("created_at", -1)], name="store_upgrade_payment_request_created")
    await retailer_seat_addon_payments_collection.create_index("razorpay_order_id", unique=True, name="retailer_seat_addon_razorpay_order_unique")
    await retailer_seat_addon_payments_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="retailer_seat_addon_tenant_created")
    await retailer_store_addons_collection.create_index("tenant_id", unique=True, name="retailer_store_addon_tenant_unique")
    await retailer_store_addons_collection.create_index([("status", 1), ("expires_at", 1)], name="retailer_store_addon_status_expiry")
    await retailer_store_addon_payments_collection.create_index("razorpay_order_id", unique=True, name="retailer_store_addon_razorpay_order_unique")
    await retailer_store_addon_payments_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="retailer_store_addon_tenant_created")
    await retailer_pos_addon_payments_collection.create_index("razorpay_order_id", unique=True, name="retailer_pos_addon_razorpay_order_unique")
    await retailer_pos_addon_payments_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="retailer_pos_addon_tenant_created")
    await retailer_signups_collection.create_index("razorpay_order_id", name="retailer_signup_razorpay_order")
    await retailer_signups_collection.create_index([("status", 1), ("created_at", -1)], name="retailer_signup_status_created")
    await retailer_subscription_payments_collection.create_index("razorpay_order_id", unique=True, name="retailer_subscription_razorpay_order_unique")
    await retailer_subscription_payments_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="retailer_subscription_tenant_payment_history")
    await barcode_label_settings_collection.create_index("tenant_id", unique=True, name="barcode_label_settings_tenant")
    await inventory_collection.create_index([("tenant_id", 1), ("stock_identity", 1)], name="inventory_tenant_stock_identity")
    await product_collection.create_index([("tenant_id", 1), ("vendor_barcode", 1)], name="product_tenant_vendor_gtin")
    await product_collection.create_index([("tenant_id", 1), ("barcode", 1)], name="product_tenant_barcode")
    await store_stock_collection.create_index([("tenant_id", 1), ("store_id", 1), ("stock_identity", 1)], name="store_stock_tenant_identity")
    await inventory_collection.create_index([("tenant_id", 1), ("barcode", 1)], name="inventory_tenant_barcode")
    await store_stock_collection.create_index([("tenant_id", 1), ("barcode", 1)], name="store_stock_tenant_barcode")
    await citimart_stock_stage_rows_collection.create_index([("tenant_id", 1), ("batch_id", 1)], name="citimart_stock_stage_batch")
    await citimart_stock_snapshot_collection.create_index([("tenant_id", 1)], name="citimart_stock_snapshot_tenant")
    await citimart_stock_sync_audit_collection.create_index([("tenant_id", 1), ("batch_id", 1)], name="citimart_stock_sync_audit_batch")
    await citimart_purchase_stage_rows_collection.create_index([("tenant_id", 1), ("batch_id", 1)], name="citimart_purchase_stage_batch")
    await citimart_purchase_sync_audit_collection.create_index([("tenant_id", 1), ("batch_id", 1)], name="citimart_purchase_sync_audit_batch")
    await citimart_data_hub_imports_collection.create_index([("tenant_id", 1), ("kind", 1), ("file_sha256", 1)], name="citimart_import_file_dedup")
    await citimart_data_hub_imports_collection.create_index(
        "dedup_key", unique=True, sparse=True, name="citimart_import_atomic_dedup"
    )
    await citimart_sales_import_collection.create_index(
        [("tenant_id", 1), ("bill_no", 1)], name="citimart_sales_tenant_bill"
    )
    await citimart_sales_import_collection.create_index(
        [("tenant_id", 1), ("bill_date", 1)], name="citimart_sales_tenant_date"
    )
    await reorder_rules_collection.create_index([("tenant_id", 1), ("stock_identity", 1), ("warehouse", 1)], name="reorder_rule_tenant_identity")
    await supplier_returns_collection.create_index([('tenant_id', 1), ('created_at', -1)], name='supplier_returns_tenant_created')
    await supplier_returns_collection.create_index([('vendor_id', 1), ('created_at', -1)], name='supplier_returns_vendor_created')
    await document_messages_collection.create_index([("tenant_id", 1), ("document_type", 1), ("document_id", 1), ("created_at", 1)], name="document_messages_thread")
    await document_messages_collection.create_index([("tenant_id", 1), ("read_by_buyer", 1), ("created_at", -1)], name="document_messages_buyer_unread")
    await document_messages_collection.create_index([("vendor_id", 1), ("read_by_vendor", 1), ("created_at", -1)], name="document_messages_vendor_unread")
    await hr_employee_profiles_collection.create_index([("tenant_id", 1), ("admin_id", 1)], unique=True, name="hr_profile_tenant_admin")
    await hr_attendance_collection.create_index([("tenant_id", 1), ("admin_id", 1), ("date", 1)], unique=True, name="hr_attendance_tenant_admin_date")
    await hr_attendance_collection.create_index([("tenant_id", 1), ("date", 1)], name="hr_attendance_tenant_date")
    await hr_attendance_collection.create_index([("tenant_id", 1), ("store_id", 1), ("date", 1)], name="hr_attendance_store_date")
    await hr_leave_requests_collection.create_index([("tenant_id", 1), ("admin_id", 1), ("created_at", -1)], name="hr_leave_tenant_admin_created")
    await hr_leave_requests_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="hr_leave_tenant_status_created")
    await hr_leave_requests_collection.create_index([("tenant_id", 1), ("store_id", 1), ("status", 1), ("created_at", -1)], name="hr_leave_store_status_created")
    await hr_salary_records_collection.create_index([("tenant_id", 1), ("admin_id", 1), ("month", 1)], unique=True, name="hr_salary_tenant_admin_month")
    await hr_salary_records_collection.create_index([("tenant_id", 1), ("store_id", 1), ("month", -1)], name="hr_salary_store_month")
    await hr_holidays_collection.create_index([("tenant_id", 1), ("date", 1)], name="hr_holidays_tenant_date")
    await hr_employee_transfers_collection.create_index([("tenant_id", 1), ("admin_id", 1), ("created_at", -1)], name="hr_transfer_employee_created")
    await hr_employee_transfers_collection.create_index([("tenant_id", 1), ("to_store_id", 1), ("effective_date", -1)], name="hr_transfer_to_store_effective")
    await email_failures_collection.create_index([("resolved", 1), ("created_at", -1)], name="email_failures_resolved_created")
    await support_tickets_collection.create_index([("vendor_id", 1), ("updated_at", -1)], name="support_tickets_vendor_updated")
    await support_tickets_collection.create_index([("actor_type", 1), ("tenant_id", 1), ("updated_at", -1)], name="support_tickets_tenant_updated")
    await support_tickets_collection.create_index([("status", 1), ("updated_at", -1)], name="support_tickets_status_updated")
    await forecast_low_stock_alerts_collection.create_index([("tenant_id", 1), ("days_remaining", 1)], name="forecast_alerts_tenant_urgency")
    await forecast_restock_drafts_collection.create_index([("tenant_id", 1)], unique=True, name="forecast_restock_draft_tenant_unique")
    await procurement_notifications_collection.create_index(
        [("recipient_type", 1), ("vendor_id", 1), ("event_type", 1), ("tenant_id", 1), ("created_at", -1)],
        name="notif_vendor_demand_signal_dedup",
    )
    await usage_events_collection.create_index([("session_id", 1), ("event_type", 1)], name="usage_events_session_type")
    await usage_events_collection.create_index([("event_type", 1), ("created_at", -1)], name="usage_events_type_created")
    await usage_events_collection.create_index([("path", 1), ("event_type", 1), ("created_at", -1)], name="usage_events_path_type_created")
    await usage_events_collection.create_index([("feature", 1), ("event_type", 1), ("created_at", -1)], name="usage_events_feature_type_created")
    await usage_events_collection.create_index([("role", 1), ("admin_id", 1), ("created_at", -1)], name="usage_events_role_admin_created")
    await usage_events_collection.create_index([("role", 1), ("vendor_id", 1), ("created_at", -1)], name="usage_events_role_vendor_created")
    await marketing_campaigns_collection.create_index([("tenant_id", 1), ("status", 1), ("start_date", -1)], name="marketing_campaign_tenant_status")
    await marketing_offer_redemptions_collection.create_index([("tenant_id", 1), ("campaign_id", 1), ("created_at", -1)], name="marketing_redemption_campaign")
    await customer_crm_profiles_collection.create_index([("tenant_id", 1), ("mobile", 1)], name="crm_profile_tenant_mobile")
    await customer_crm_profiles_collection.create_index([("tenant_id", 1), ("email", 1)], name="crm_profile_tenant_email")
    await customer_crm_followups_collection.create_index([("tenant_id", 1), ("status", 1), ("due_date", 1)], name="crm_followups_status_due")
    await customer_crm_feedback_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="crm_feedback_tenant_created")
    await lucky_draw_campaigns_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="lucky_draw_campaign_tenant_status")
    await lucky_draw_entries_collection.create_index([("tenant_id", 1), ("campaign_id", 1), ("created_at", -1)], name="lucky_draw_entry_campaign_created")
    # Bill No. is now optional on a lucky draw entry (a customer can be
    # recorded with just name + phone, not eligible to win but still a CRM
    # contact) — see create_entry()/create_entries_bulk() in
    # lucky_draw_routes.py, which already only check for a duplicate bill
    # no. when one was actually given. A plain unique index on this field
    # doesn't know that: it was rejecting the SECOND no-bill-no entry in
    # the same store/campaign with a duplicate-key error on bill_no: ""
    # even though the application layer correctly allows any number of
    # them. partialFilterExpression restricts uniqueness to entries that
    # actually have a non-empty bill_no, matching the app-level rule
    # exactly. The index name is unchanged, so this drop+recreate is safe
    # to run on every startup — if it's already the partial version
    # (post-migration), the drop/recreate is just a no-op either way.
    try:
        await lucky_draw_entries_collection.drop_index("lucky_draw_entry_bill_unique")
    except Exception:
        pass
    await lucky_draw_entries_collection.create_index(
        [("tenant_id", 1), ("store_id", 1), ("campaign_id", 1), ("bill_no", 1)],
        unique=True, name="lucky_draw_entry_bill_unique",
        partialFilterExpression={"bill_no": {"$gt": ""}},
    )
    await lucky_draw_entries_collection.create_index([("tenant_id", 1), ("store_id", 1), ("printed", 1)], name="lucky_draw_entry_print_queue")
    await lucky_draw_entries_collection.create_index([("tenant_id", 1), ("batch_id", 1)], name="lucky_draw_entry_batch")
    await lucky_draw_import_batches_collection.create_index([("tenant_id", 1), ("created_at", -1)], name="lucky_draw_batch_tenant_created")
    await lucky_draw_import_batches_collection.create_index([("tenant_id", 1), ("store_id", 1), ("created_at", -1)], name="lucky_draw_batch_store_created")
    # One announcement record per campaign.
    await lucky_draw_announcements_collection.create_index([("tenant_id", 1), ("campaign_id", 1)], unique=True, name="lucky_draw_announcement_campaign")
    # The resumability key: one recipient row per (campaign, contact), ever.
    await lucky_draw_announcement_recipients_collection.create_index(
        [("tenant_id", 1), ("campaign_id", 1), ("dedupe_key", 1)], unique=True, name="lucky_draw_announcement_recipient_key",
    )
    await lucky_draw_announcement_recipients_collection.create_index(
        [("tenant_id", 1), ("campaign_id", 1), ("status", 1)], name="lucky_draw_announcement_recipient_status",
    )
    await department_upgrade_requests_collection.create_index([("tenant_id", 1), ("status", 1)], name="dept_upgrade_tenant_status")
    await department_upgrade_requests_collection.create_index([("tenant_id", 1), ("department", 1)], name="dept_upgrade_tenant_department")
    await active_sessions_collection.create_index([("admin_id", 1)], name="active_sessions_admin")
    await active_sessions_collection.create_index([("session_id", 1)], unique=True, name="active_sessions_sid")
    await active_sessions_collection.create_index([("expires_at", 1)], expireAfterSeconds=0, name="active_sessions_ttl")
    # Only one *active* (non-redone) result per campaign+store scope; a redo
    # marks the old one superseded rather than deleting it, so the audit
    # trail of who drew what, and why it was redone, is never lost.
    await lucky_draw_results_collection.create_index(
        [("tenant_id", 1), ("campaign_id", 1), ("store_id", 1)],
        unique=True, partialFilterExpression={"superseded": False},
        name="lucky_draw_result_active_unique",
    )
    await lucky_draw_results_collection.create_index([("tenant_id", 1), ("winners.entry_id", 1)], name="lucky_draw_result_winner_lookup")
    await coupons_collection.create_index([("tenant_id", 1), ("code", 1)], unique=True, name="coupon_tenant_code_unique")
    await coupons_collection.create_index([("tenant_id", 1), ("contact_no", 1)], name="coupon_tenant_contact")
    await coupons_collection.create_index([("tenant_id", 1), ("status", 1), ("created_at", -1)], name="coupon_tenant_status_created")
    await error_logs_collection.create_index([("created_at", -1)], name="error_logs_created")
    await error_logs_collection.create_index([("resolved", 1), ("created_at", -1)], name="error_logs_resolved_created")
    await error_logs_collection.create_index([("source", 1), ("created_at", -1)], name="error_logs_source_created")
    await email_failures_collection.create_index([("created_at", -1)], name="email_failures_created")
    await staff_tasks_collection.create_index([("tenant_id", 1), ("assigned_to", 1), ("status", 1)], name="staff_task_assignee_status")
    await staff_tasks_collection.create_index([("tenant_id", 1), ("assigned_by", 1), ("created_at", -1)], name="staff_task_assigner_created")
    await staff_tasks_collection.create_index([("tenant_id", 1), ("store_id", 1), ("status", 1)], name="staff_task_store_status")
    await inventory_current_stock_cache_collection.create_index([("tenant_id", 1), ("sort_key", 1)], name="current_stock_cache_tenant_sort")
    await inventory_current_stock_meta_collection.create_index("tenant_id", unique=True, name="current_stock_meta_tenant_unique")
    await forecast_dashboard_cache_collection.create_index("tenant_id", unique=True, name="forecast_dashboard_cache_tenant_unique")
    await forecast_param_cache_collection.create_index([("tenant_id", 1), ("cache_key", 1)], unique=True, name="forecast_param_cache_tenant_key_unique")
