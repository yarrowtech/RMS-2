import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight, BadgeCheck, BarChart3, Boxes, Building2, CheckCircle2,
  Factory, Globe2, Handshake, Layers3, LockKeyhole, Mail, Menu, PackageCheck,
  ShieldCheck, ShoppingCart, Store, Truck, UserPlus, Users, Workflow,
  Zap, Crown, TrendingUp, Sparkles, Rocket, Bot, MessageCircle, X, ChevronRight,
  GitBranch, Palette, Megaphone, HeartHandshake,
} from "lucide-react";
import { API_BASE_URL } from "../config/api.js";

const portals = [
  {
    key: "retailer", eyebrow: "Internal access", title: "Retailer Team",
    description: "Secure access for authorized administrators and assigned department teams.",
    path: "/admin/login", icon: Building2,
    accent: "from-indigo-500 to-violet-600", soft: "bg-indigo-50 text-indigo-700 ring-indigo-100",
  },
  {
    key: "vendor", eyebrow: "Partner access", title: "Vendor Partner",
    description: "Dedicated workspace for approved vendors, catalogues, orders, and communication.",
    path: "/merchandiser-seller/login", icon: Store,
    accent: "from-emerald-500 to-teal-600", soft: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  },
];

// Small, deliberately fake-data mock-UI swatches for the capability-preview
// modal — give a visual feel of each department without using real data.
function MockPreview({ index }) {
  const accent = ["text-indigo-600 bg-indigo-50 border-indigo-100", "text-violet-600 bg-violet-50 border-violet-100", "text-emerald-600 bg-emerald-50 border-emerald-100", "text-amber-600 bg-amber-50 border-amber-100"][index % 4];
  const bar = ["bg-indigo-400", "bg-violet-400", "bg-emerald-400", "bg-amber-400"][index % 4];
  switch (index) {
    case 0: return <div className="space-y-1.5">{[["Rahul Dey", "Store Admin"], ["Priya Sen", "Inventory"], ["Amit Roy", "Finance"]].map(([n, r]) => <div key={n} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs"><span className="font-bold text-slate-700">{n}</span><span className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${accent}`}>{r}</span></div>)}</div>;
    case 1: return <div className="space-y-1.5">{[["PO-2041", "Fabrico Mills", "Pending"], ["PO-2042", "Kolkata Trims", "Approved"]].map(([id, vendor, status]) => <div key={id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs"><span className="font-bold text-slate-700">{id} · {vendor}</span><span className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${accent}`}>{status}</span></div>)}</div>;
    case 2: return <div className="flex items-end gap-3 px-1">{[["Store A", 70], ["Store B", 40], ["Store C", 90], ["Godown", 55]].map(([label, h]) => <div key={label} className="flex flex-1 flex-col items-center gap-1"><div className="flex h-16 w-full items-end rounded-md bg-slate-100"><div className={`w-full rounded-md ${bar}`} style={{ height: `${h}%` }} /></div><span className="text-[10px] font-bold text-slate-500">{label}</span></div>)}</div>;
    case 3: return <div className="space-y-1.5">{[["Invoice #4821", "+₹12,400"], ["Vendor Payment", "-₹8,200"], ["Debit Note", "-₹650"]].map(([label, amt]) => <div key={label} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs"><span className="font-bold text-slate-700">{label}</span><span className={`font-black ${amt.startsWith("+") ? "text-emerald-600" : "text-rose-500"}`}>{amt}</span></div>)}</div>;
    case 4: return <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">{[["Cotton Shirt", "₹899"], ["Denim Jeans", "₹1,499"], ["Socks (2)", "₹198"]].map(([item, price]) => <div key={item} className="flex items-center justify-between py-1 text-slate-600"><span>{item}</span><span className="font-bold">{price}</span></div>)}<div className="mt-1.5 flex items-center justify-between border-t border-slate-200 pt-1.5"><span className="font-black text-slate-800">Total</span><span className="font-black text-cyan-600">₹2,596</span></div></div>;
    case 5: return <div className="flex items-center justify-between">{["Concept", "Pattern", "Sample", "Approved"].map((step, i) => <React.Fragment key={step}><div className="flex flex-col items-center gap-1"><div className={`grid h-7 w-7 place-items-center rounded-full text-[10px] font-black ${i < 3 ? "bg-fuchsia-500 text-white" : "border-2 border-fuchsia-300 text-fuchsia-500"}`}>{i < 3 ? "✓" : i + 1}</div><span className="text-[9px] font-bold text-slate-500">{step}</span></div>{i < 3 && <div className="mx-1 h-0.5 flex-1 bg-fuchsia-200" />}</React.Fragment>)}</div>;
    case 6: return <div className="space-y-1.5">{[["JW-118 · Stitching", 80], ["JW-119 · Finishing", 35]].map(([label, pct]) => <div key={label} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5"><div className="flex items-center justify-between text-xs font-bold text-slate-700"><span>{label}</span><span>{pct}%</span></div><div className="mt-1 h-1.5 w-full rounded-full bg-slate-200"><div className="h-1.5 rounded-full bg-amber-400" style={{ width: `${pct}%` }} /></div></div>)}</div>;
    case 7: return <div className="space-y-1.5">{[["Weekly stock count", true], ["Vendor follow-up call", false], ["Shift roster — next week", false]].map(([task, done]) => <div key={task} className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs"><span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${done ? "border-rose-400 bg-rose-400 text-white" : "border-slate-300"}`}>{done ? "✓" : ""}</span><span className={done ? "text-slate-400 line-through" : "font-bold text-slate-700"}>{task}</span></div>)}</div>;
    case 8: return <div className="flex items-center gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50 p-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-violet-500 text-sm font-black text-white">20%</div><div><p className="text-xs font-black text-violet-800">FESTIVE20 · festive season offer</p><p className="text-[10px] text-violet-500">312 redemptions this week</p></div></div>;
    case 9: return <div className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-rose-100 text-sm font-black text-rose-600">AS</div><div className="flex-1"><p className="text-xs font-black text-slate-800">Anita Sharma</p><p className="text-[10px] text-slate-500">14 visits · Last purchase 3 days ago</p></div><span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-black text-rose-600">VIP</span></div>;
    case 10: return <div className="flex items-end gap-2 px-1">{[["Shirts", -30], ["Jeans", 15], ["Jackets", -55], ["Kids", 10]].map(([label, v]) => <div key={label} className="flex flex-1 flex-col items-center gap-1"><div className="flex h-14 w-full items-end justify-center"><div className={`w-4 rounded-t-md ${v < 0 ? "bg-rose-400" : "bg-emerald-400"}`} style={{ height: `${Math.abs(v)}%` }} /></div><span className="text-[9px] font-bold text-slate-500">{label}</span></div>)}</div>;
    default: return <div className="grid grid-cols-3 gap-2">{[["Today's Sales", "₹48.2K"], ["Returns", "3"], ["Footfall", "162"]].map(([label, val]) => <div key={label} className="rounded-lg border border-slate-100 bg-slate-50 p-2 text-center"><p className="text-sm font-black text-slate-800">{val}</p><p className="text-[9px] font-bold text-slate-500">{label}</p></div>)}</div>;
  }
}

// `tabs` and `flow` back the capability-preview modal — an overview ("what
// screens exist, how data flows between them"), not a live demo login. Kept
// as real tab/workflow names from the actual department, not mockup copy.
const capabilities = [
  ["Administration & IT", "Users, permissions, stores, product masters and platform controls", ShieldCheck, "indigo",
    ["Admin Management", "Store/Branch Setup", "Product Master", "Platform Settings"],
    "HQ creates administrators and assigns them only the departments, stores and permissions they manage — every other screen in RMS reads this setup to decide what a user can see."],
  ["Merchandising & Buying", "Vendor discovery, catalogues, purchase orders, planning and comparisons", ShoppingCart, "violet",
    ["Vendor Directory", "Purchase Orders", "Catalogue Comparison", "Buying Plans"],
    "A buyer discovers vendors and catalogues, raises a purchase order, and that order flows straight into Inventory as an expected GRN receipt."],
  ["Inventory & Warehouse", "GRN/GRC, stock allocation, transfers, adjustments and item movement", Boxes, "emerald",
    ["GRN / GRC Receiving", "Stock Allocation", "Store Stock", "Stock Ledger / Movement"],
    "Stock is received against a purchase order, allocated out to specific stores, and every movement after that — sale, return, adjustment — lands in one shared stock ledger."],
  ["Finance", "Invoices, payments, debit notes, vouchers, revenue and financial reporting", BarChart3, "amber",
    ["Invoices & Payments", "Debit/Credit Notes", "Vouchers", "Revenue Reports"],
    "Every billable event elsewhere in RMS — a sale, a purchase, a return — posts here automatically, so Finance reviews real transactions instead of re-entering them."],
  ["Cashier & Store", "Store-based POS, billing, returns, customer records and daily operations", Store, "cyan",
    ["Point of Sale", "Customer", "Shift & Drawer Summary", "Sales Reports"],
    "A cashier opens a shift, bills and returns at the counter, and closes out at day's end — each sale updates store stock and customer history in real time."],
  ["Design & Pattern", "Design projects from idea through pattern and sample approval to release-for-production", Palette, "fuchsia",
    ["Design Projects", "Tech Pack", "Sample Approval", "Release to Production"],
    "A design moves from concept through pattern-making and sample sign-off, then hands off to Production the moment it's approved — no separate re-entry."],
  ["Production & Job Work", "Job-work orders to external workers, receipts and production tracking", Factory, "amber",
    ["Job Work Orders", "Daily Floor Log", "Production Receipts", "Tracking"],
    "Work is assigned out to external job-work partners, tracked daily on the floor, and reconciled against what actually comes back in."],
  ["HR & Operations", "Employees, staff tasks, logistics and third-party coordination", Users, "rose",
    ["Employee Records", "Staff Tasks", "Logistics", "Third-Party Coordination"],
    "HR manages people and task assignment while Logistics coordinates movement between stores and partners — both scoped to the same store/HQ structure as everything else."],
  ["Marketing", "Campaigns, offers, redemptions and engagement tracking", Megaphone, "violet",
    ["Campaigns", "Offers & Coupons", "Redemptions", "Engagement Tracking"],
    "A campaign or coupon created here is redeemable directly at the Cashier POS, and redemption counts feed straight back into this same tracking view."],
  ["Customer CRM", "Customer profiles, follow-ups and feedback — beyond the POS bill", HeartHandshake, "rose",
    ["Customer Profiles", "Follow-ups", "Feedback", "Lucky Draw / Loyalty"],
    "Every POS bill links back to a customer profile here, so follow-ups and loyalty activity build on real purchase history, not a separate contact list."],
  ["Planning & Forecasting", "Demand planning, stock gaps, purchase plans and replenishment insights", Workflow, "blue",
    ["Stock Gap Report", "Forecast & Analytics", "Replenishment Plans", "Data Upload"],
    "Sales and stock data already in the system get compared store-by-store to flag what's overstocked or running out, driving the next purchase plan."],
  ["Reports & Visibility", "Role-scoped dashboards, performance indicators and operational reports", Layers3, "slate",
    ["Dashboards", "Performance Indicators", "Operational Reports", "Export"],
    "Every department's own data rolls up here — what a user sees is scoped to their assigned departments and stores, same access rules as everywhere else."],
];

const partners = [
  ["Vendor", "Manage your profile, catalogue, enquiries, orders and retailer communication.", Handshake, "from-indigo-500 to-violet-600", "bg-indigo-50 text-indigo-700 ring-indigo-100"],
  ["Wholesaler", "Offer bulk assortments and collaborate with retailers through a structured order flow.", PackageCheck, "from-emerald-500 to-teal-600", "bg-emerald-50 text-emerald-700 ring-emerald-100"],
  ["Exporter / Manufacturer", "Present production capabilities, products and fulfilment information.", Globe2, "from-cyan-500 to-blue-600", "bg-cyan-50 text-cyan-700 ring-cyan-100"],
  ["Store Owner / Retailer", "Request an RMS retail workspace for stores, staff, inventory and operations.", Building2, "from-amber-400 to-orange-500", "bg-amber-50 text-amber-700 ring-amber-100"],
];

const partnerCardSurfaces = [
  "from-indigo-50 via-white to-violet-100/70 ring-indigo-200/80",
  "from-emerald-50 via-white to-teal-100/70 ring-emerald-200/80",
  "from-cyan-50 via-white to-blue-100/70 ring-cyan-200/80",
  "from-amber-50 via-white to-orange-100/70 ring-orange-200/80",
];

const partnerSteps = [
  ["1", "Submit registration", "from-indigo-500 to-violet-600", "bg-indigo-50 text-indigo-950 ring-indigo-100"],
  ["2", "Business verification", "from-violet-500 to-fuchsia-600", "bg-violet-50 text-violet-950 ring-violet-100"],
  ["3", "Account approval", "from-cyan-500 to-blue-600", "bg-cyan-50 text-cyan-950 ring-cyan-100"],
  ["4", "Connect and operate", "from-emerald-500 to-teal-600", "bg-emerald-50 text-emerald-950 ring-emerald-100"],
];

const steps = [
  ["01", "Configure the business", "Create the retailer, HQ, stores or branches and core product structure.", Building2, "from-indigo-500 to-violet-600", "bg-indigo-50 text-indigo-700 ring-indigo-100"],
  ["02", "Assign teams securely", "Give each administrator only the departments, store and permissions they manage.", ShieldCheck, "from-emerald-500 to-teal-600", "bg-emerald-50 text-emerald-700 ring-emerald-100"],
  ["03", "Run daily operations", "Teams work in connected buying, inventory, finance, cashier and planning workflows.", Workflow, "from-cyan-500 to-blue-600", "bg-cyan-50 text-cyan-700 ring-cyan-100"],
  ["04", "Track and improve", "Management reviews live operational data, exceptions and performance from one system.", TrendingUp, "from-amber-400 to-orange-500", "bg-amber-50 text-amber-700 ring-amber-100"],
];

const stepNumberTones = [
  "text-indigo-300 group-hover:text-indigo-500",
  "text-emerald-300 group-hover:text-emerald-500",
  "text-cyan-300 group-hover:text-cyan-500",
  "text-amber-300 group-hover:text-orange-500",
];

const tone = {
  indigo: "bg-indigo-50 text-indigo-700 ring-indigo-100", violet: "bg-violet-50 text-violet-700 ring-violet-100",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100", amber: "bg-amber-50 text-amber-700 ring-amber-100",
  cyan: "bg-cyan-50 text-cyan-700 ring-cyan-100", rose: "bg-rose-50 text-rose-700 ring-rose-100",
  blue: "bg-blue-50 text-blue-700 ring-blue-100", slate: "bg-slate-100 text-slate-700 ring-slate-200",
  fuchsia: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100",
};

const VENDOR_THEME = {
  free:     { icon: Zap,        accent: "from-slate-400 to-slate-600",   badge: "bg-slate-100 text-slate-600 ring-slate-200" },
  standard: { icon: TrendingUp, accent: "from-indigo-500 to-violet-600", badge: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  premium:  { icon: Crown,      accent: "from-amber-400 to-orange-500",  badge: "bg-amber-50 text-amber-700 ring-amber-200" },
};

// Static — mirrors PRICE_PER_SEAT_INR (retailer_seat_addon_routes.py),
// PRICE_PER_STORE_INR_PER_MONTH (retailer_store_addon_routes.py), and
// PRICE_PER_POS_INR (retailer_pos_addon_routes.py). All three routes are
// HQ-authenticated, so this public page can't fetch them live; keep these
// numbers in sync with the backend constants by hand.
const RETAILER_ADDONS = [
  {
    key: "seats", icon: UserPlus, price: 5000, unit: "one-time / seat",
    title: "Extra admin seats", accent: "from-indigo-500 to-violet-600",
    description: "Past your plan's admin limit? Add seats one at a time instead of upgrading the whole plan. Permanent — never expires.",
  },
  {
    key: "stores", icon: GitBranch, price: 15000, unit: "/month / store",
    title: "Extra store/branch slots", accent: "from-violet-600 to-fuchsia-600",
    description: "Need one more location than your plan includes? Add store slots on a recurring monthly basis, on Basic or Professional.",
  },
  {
    key: "pos", icon: Store, price: 15000, unit: "one-time / terminal",
    title: "Extra POS terminals", accent: "from-cyan-500 to-blue-600",
    description: "Need more checkout counters than your plan includes? Add POS terminals one at a time — permanent, never expires, available on any plan including Enterprise.",
  },
];

const STORE_THEME = {
  basic:        { icon: Store,  accent: "from-slate-400 to-slate-600",    badge: "bg-slate-100 text-slate-600 ring-slate-200" },
  professional: { icon: Rocket, accent: "from-indigo-500 to-blue-600",    badge: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  enterprise:   { icon: Globe2, accent: "from-violet-600 to-fuchsia-600", badge: "bg-violet-50 text-violet-700 ring-violet-200" },
};

const FALLBACK_VENDOR_TIERS = {
  free: {
    label: "Free", image_limit: 5, visibility_days: 45, business_type_limit: 1,
    inquiry_limit_per_month: 20, price_inr: 0, featured_badge: false,
    network_page_size: 8, network_requests_per_month: 3,
    finance_export: false, finance_retailer_breakdown: false, finance_forecasting: false,
  },
  standard: {
    label: "Standard", image_limit: 10, visibility_days: 45, business_type_limit: 3,
    inquiry_limit_per_month: null, price_inr: 1499, featured_badge: false,
    network_page_size: 20, network_requests_per_month: 25,
    finance_export: true, finance_retailer_breakdown: true, finance_forecasting: false,
  },
  premium: {
    label: "Premium", image_limit: 25, visibility_days: 90, business_type_limit: null,
    inquiry_limit_per_month: null, price_inr: 3499, featured_badge: true,
    network_page_size: 40, network_requests_per_month: null,
    finance_export: true, finance_retailer_breakdown: true, finance_forecasting: true,
  },
};

const FALLBACK_STORE_PLANS = {
  basic: { label: "Basic", price_inr: 50000, max_stores: 1, max_pos: 3, new_permissions: [] },
  professional: { label: "Professional", price_inr: 90000, max_stores: 5, max_pos: 12, new_permissions: ["inventory", "finance", "logistics", "merchandiser_buyer"] },
  enterprise: { label: "Enterprise", price_inr: 125000, max_stores: null, max_pos: 15, new_permissions: ["inventory", "finance", "logistics", "merchandiser_buyer", "hr"] },
};

function vendorBullets(cfg) {
  return [
    `${cfg.image_limit} catalogue images, ${cfg.visibility_days}-day visibility`,
    cfg.inquiry_limit_per_month ? `${cfg.inquiry_limit_per_month} buyer inquiries / month` : "Unlimited buyer inquiries",
    `Business Network — ${cfg.network_page_size}/page${cfg.network_requests_per_month ? `, ${cfg.network_requests_per_month} requests/mo` : ", unlimited requests"}`,
    "Vendor-to-vendor B2B trading",
    cfg.finance_export ? "Finance export & retailer-wise breakdown" : "Finance dashboard view",
    cfg.featured_badge ? "Priority placement + Verified badge" : null,
  ].filter(Boolean);
}

function storeBullets(cfg, key) {
  const posBullet = cfg.max_pos ? `Up to ${cfg.max_pos} POS terminals (extra terminals available as a one-time add-on)` : "Unlimited POS terminals";
  if (key === "basic") {
    return [
      "Single store workspace",
      "Products, stock, purchasing & POS",
      posBullet,
      "Everything a single-store retailer needs day to day",
    ];
  }
  return [
    cfg.max_stores ? `Up to ${cfg.max_stores} stores` : "Unlimited stores",
    posBullet,
    "HQ Admin workspace + delegated department teams",
    (cfg.new_permissions || []).includes("hr")
      ? "All departments — Inventory, Finance, Logistics, HR, Job Work, Design & Third Party"
      : "Core departments — Inventory, Finance, Logistics & Merchandiser Buyer",
  ];
}

function RMSGuide({ navigate }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);

  const topics = [
    {
      key: "retailer",
      label: "I want to run a retailer",
      answer: "Choose Retailer onboarding for a multi-store or HQ business. RMS reviews the application, then activates the workspace after the selected plan is confirmed.",
      action: "Start retailer onboarding",
      onAction: () => navigate("/onboarding?type=retailer"),
    },
    {
      key: "store",
      label: "I own one store",
      answer: "Choose the Single-store owner route. You start with products, purchasing, stock receiving and POS, then can upgrade to a multi-store retailer later.",
      action: "Set up one store",
      onAction: () => navigate("/onboarding?type=single_store"),
    },
    {
      key: "vendor",
      label: "I am a vendor or supplier",
      answer: "Partner registration is for vendors, wholesalers, manufacturers, exporters, distributors, fabric suppliers and job-work partners. Select your business type and plan during registration.",
      action: "Register as a partner",
      onAction: () => navigate("/vendor/register"),
    },
    {
      key: "plans",
      label: "Show plans and pricing",
      answer: "Plans are shown openly below. You can apply directly from your selected plan; RMS reviews every request before access is activated.",
      action: "View pricing",
      onAction: () => document.getElementById("pricing")?.scrollIntoView({ behavior: "smooth" }),
    },
  ];

  const activeTopic = topics.find((topic) => topic.key === selected);

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3 sm:bottom-7 sm:right-7">
      {open && (
        <section className="w-[calc(100vw-2.5rem)] max-w-sm overflow-hidden rounded-3xl border border-indigo-100 bg-white shadow-[0_24px_80px_rgba(30,41,59,0.26)]" aria-label="RMS Guide">
          <header className="flex items-start justify-between gap-3 bg-gradient-to-br from-indigo-700 via-violet-700 to-slate-950 px-5 py-4 text-white">
            <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-white/15"><Bot size={21} /></span><div><p className="text-sm font-black">RMS Guide</p><p className="mt-0.5 text-[11px] text-indigo-100">A quick guide to getting started</p></div></div>
            <button type="button" onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-xl text-indigo-100 transition hover:bg-white/10" aria-label="Close RMS Guide"><X size={18} /></button>
          </header>
          <div className="space-y-4 bg-slate-50 px-4 py-4">
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-3 text-sm leading-6 text-slate-700"><span className="font-extrabold text-indigo-700">Hi! I am the RMS Guide.</span> Choose what describes you and I will point you to the correct secure path.</div>
            {activeTopic && <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm"><p className="text-sm leading-6 text-slate-700">{activeTopic.answer}</p><button type="button" onClick={activeTopic.onAction} className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-extrabold text-white transition hover:bg-indigo-700">{activeTopic.action}<ArrowRight size={14} /></button></div>}
            <div className="grid gap-2">{topics.map((topic) => <button key={topic.key} type="button" onClick={() => setSelected(topic.key)} className={`flex items-center justify-between rounded-xl border px-3.5 py-3 text-left text-xs font-bold transition ${selected === topic.key ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/50"}`}><span>{topic.label}</span><ChevronRight size={15} /></button>)}</div>
            <p className="px-1 text-center text-[10px] leading-4 text-slate-400">This guide does not request passwords, payment details or private business data.</p>
          </div>
        </section>
      )}
      <button type="button" onClick={() => setOpen((current) => !current)} className="group flex items-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-4 py-3 text-sm font-extrabold text-white shadow-[0_14px_36px_rgba(109,40,217,0.35)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_42px_rgba(109,40,217,0.42)]" aria-expanded={open} aria-label="Open RMS Guide"><span className="grid h-7 w-7 place-items-center rounded-xl bg-white/15">{open ? <X size={16} /> : <MessageCircle size={16} />}</span><span>{open ? "Close guide" : "Need help?"}</span><span className="hidden rounded-full bg-white/15 px-2 py-0.5 text-[10px] sm:inline">RMS Guide</span></button>
    </div>
  );
}
export default function ProfessionalRoleSelector() {
  const navigate = useNavigate();
  const [vendorTiers, setVendorTiers] = useState(null);
  const [storePlans, setStorePlans] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeCapability, setActiveCapability] = useState(null);

  useEffect(() => {
    setVendorTiers(FALLBACK_VENDOR_TIERS);
    setStorePlans(FALLBACK_STORE_PLANS);

    fetch(`${API_BASE_URL}/api/subscriptions/tiers`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load vendor plans"))))
      .then((json) => setVendorTiers(json.data || FALLBACK_VENDOR_TIERS))
      .catch(() => setVendorTiers(FALLBACK_VENDOR_TIERS));
    fetch(`${API_BASE_URL}/api/store-upgrades/plans`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load retailer plans"))))
      .then((json) => setStorePlans(json.plans || FALLBACK_STORE_PLANS))
      .catch(() => setStorePlans(FALLBACK_STORE_PLANS));
  }, []);

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#f7f8fc] text-slate-900">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[760px] bg-[radial-gradient(circle_at_top_left,rgba(99,102,241,0.15),transparent_34%),radial-gradient(circle_at_top_right,rgba(16,185,129,0.12),transparent_31%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-emerald-500" />

      <header className="relative z-30 border-b border-slate-200/70 bg-white/75 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-3 sm:px-8 sm:py-5 lg:px-10">
          <a href="#top" className="flex min-w-0 items-center" aria-label="Eretailms home">
            <img src="/rms-preview.png" alt="Eretailms" className="h-12 w-[150px] object-contain object-left sm:h-16 sm:w-[210px]" />
          </a>
          <nav className="hidden items-center gap-8 text-[15px] font-semibold text-slate-600 lg:flex" aria-label="Main navigation">
            <a href="#about" className="hover:text-indigo-700">What is RMS?</a>
            <a href="#workflow" className="hover:text-indigo-700">How it works</a>
            <a href="#departments" className="hover:text-indigo-700">Capabilities</a>
            <a href="#pricing" className="hover:text-indigo-700">Pricing</a>
            <a href="#partners" className="hover:text-indigo-700">For partners</a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <button onClick={() => navigate("/admin/login")} className="rounded-xl bg-slate-950 px-3.5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700 sm:px-5 sm:py-3 sm:text-sm">Sign in</button>
            <button type="button" onClick={() => setMobileMenuOpen((open) => !open)} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:border-indigo-200 hover:text-indigo-700 lg:hidden" aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileMenuOpen}>
              {mobileMenuOpen ? <X size={19} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav className="border-t border-slate-200/70 bg-white px-4 py-3 shadow-lg lg:hidden" aria-label="Mobile navigation">
            <div className="mx-auto grid max-w-7xl gap-1">
              {[
                ["What is RMS?", "#about"], ["How it works", "#workflow"], ["Capabilities", "#departments"], ["Pricing", "#pricing"], ["For partners", "#partners"],
              ].map(([label, href]) => <a key={href} href={href} onClick={() => setMobileMenuOpen(false)} className="rounded-xl px-3.5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700">{label}</a>)}
            </div>
          </nav>
        )}
      </header>

      <main id="top" className="relative z-10">
        <section className="mx-auto grid min-h-[680px] w-full max-w-7xl items-center gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[0.95fr_1.05fr] lg:px-10">
          <div className="max-w-xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-white/85 px-3 py-1.5 text-xs font-bold text-indigo-700 shadow-sm"><BadgeCheck size={15} /> Connected retail operations</div>
            <h1 className="text-4xl font-black leading-[1.07] tracking-[-0.045em] text-slate-950 sm:text-5xl lg:text-6xl">Run retail from one <span className="bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-600 bg-clip-text text-transparent">connected system.</span></h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-slate-600 sm:text-lg">RMS connects retailers, stores, departments and supply partners—from product planning and buying through inventory, billing, finance and reporting.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <button onClick={() => navigate("/onboarding?type=retailer")} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-700">Start retailer onboarding <ArrowRight size={16} /></button>
              <button onClick={() => navigate("/vendor/register")} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-800 shadow-sm transition hover:border-emerald-200 hover:text-emerald-700"><UserPlus size={16} /> Join as a partner</button>
            </div>
            <div className="mt-8 flex flex-wrap gap-5 text-xs font-semibold text-slate-500"><span className="flex items-center gap-2"><LockKeyhole size={15} className="text-indigo-600" /> Role-based access</span><span className="flex items-center gap-2"><ShieldCheck size={15} className="text-emerald-600" /> Tenant and store scoped</span></div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" aria-label="Access portals">
            {portals.map((portal) => { const Icon = portal.icon; return (
              <button key={portal.key} onClick={() => navigate(portal.path)} className="group relative overflow-hidden rounded-3xl border border-white bg-white/90 p-6 text-left shadow-[0_18px_60px_rgba(15,23,42,0.09)] ring-1 ring-slate-200/70 transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_70px_rgba(15,23,42,0.14)] focus:outline-none focus:ring-2 focus:ring-indigo-500">
                <span className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${portal.accent}`} />
                <span className={`grid h-12 w-12 place-items-center rounded-2xl ring-1 ${portal.soft}`}><Icon size={22} /></span>
                <span className="mt-7 block text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">{portal.eyebrow}</span>
                <span className="mt-2 block text-xl font-extrabold tracking-tight text-slate-950">{portal.title}</span>
                <span className="mt-3 block min-h-[72px] text-sm leading-6 text-slate-600">{portal.description}</span>
                <span className="mt-6 flex items-center justify-between border-t border-slate-100 pt-5"><span className="text-sm font-bold text-slate-800">Continue securely</span><span className="grid h-9 w-9 place-items-center rounded-full bg-slate-950 text-white transition group-hover:translate-x-1"><ArrowRight size={17} /></span></span>
              </button>
            ); })}
          </div>
        </section>

        <section id="about" className="relative overflow-hidden border-y border-slate-200/80 bg-[#f8faff] py-20 sm:py-24">
          <div aria-hidden="true" className="pointer-events-none absolute -left-32 top-0 h-80 w-80 rounded-full bg-indigo-100/70 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-cyan-100/60 blur-3xl" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-5 sm:px-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16 lg:px-10">
            <div className="max-w-xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-white px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-indigo-600 shadow-sm"><span className="h-2 w-2 rounded-full bg-indigo-500" />What is RMS?</span>
              <h2 className="mt-6 text-4xl font-black leading-[1.12] tracking-tight text-slate-950 sm:text-5xl">A connected home for <span className="text-indigo-600">modern retail.</span></h2>
              <p className="mt-6 max-w-lg text-base leading-8 text-slate-600">Instead of running stores, orders, stock and finance in disconnected files, RMS gives every authorized team a dedicated workspace while keeping information connected across the business.</p>
              <div className="mt-8 flex flex-wrap items-center gap-3 text-xs font-bold text-slate-500"><span className="rounded-full border border-slate-200 bg-white px-3 py-2">Your stores</span><span aria-hidden="true" className="text-indigo-300">/</span><span className="rounded-full border border-slate-200 bg-white px-3 py-2">Your teams</span><span aria-hidden="true" className="text-indigo-300">/</span><span className="rounded-full border border-slate-200 bg-white px-3 py-2">One workspace</span></div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[[Building2,"Multi-store structure","Manage HQ, stores and branches within one retailer account.","bg-indigo-50 text-indigo-600","01"],[Users,"Department workspaces","Each team sees only its assigned modules and responsibilities.","bg-violet-50 text-violet-600","02"],[Handshake,"Partner collaboration","Retailers and approved vendors coordinate catalogues and orders.","bg-teal-50 text-teal-600","03"],[BarChart3,"Management visibility","Track activity, inventory and performance with scoped reporting.","bg-amber-50 text-amber-600","04"]].map(([Icon,title,text,iconTone,number]) => (
                <article key={title} className="group relative overflow-hidden rounded-3xl border border-slate-200/80 bg-white p-6 shadow-[0_12px_40px_rgba(30,41,59,0.05)] transition duration-300 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-[0_20px_50px_rgba(79,70,229,0.10)] sm:p-7">
                  <div className="flex items-start justify-between gap-4"><span className={`grid h-12 w-12 place-items-center rounded-2xl ${iconTone}`}>{React.createElement(Icon, { size: 22, strokeWidth: 1.8 })}</span><span aria-hidden="true" className="text-xs font-black tracking-wider text-slate-300">{number}</span></div>
                  <h3 className="mt-6 text-base font-extrabold tracking-tight text-slate-900">{title}</h3><p className="mt-2 text-sm leading-6 text-slate-500">{text}</p>
                  <span aria-hidden="true" className="mt-6 block h-1 w-9 rounded-full bg-slate-100 transition-all duration-300 group-hover:w-16 group-hover:bg-indigo-400" />
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="workflow" className="relative overflow-hidden py-20">
          <div className="pointer-events-none absolute inset-x-0 top-8 h-80 bg-[radial-gradient(circle_at_18%_25%,rgba(99,102,241,0.13),transparent_34%),radial-gradient(circle_at_78%_20%,rgba(16,185,129,0.14),transparent_30%),radial-gradient(circle_at_52%_88%,rgba(245,158,11,0.10),transparent_34%)]" />
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
              <div className="max-w-2xl"><p className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-600">Retailer workflow</p><h2 className="mt-4 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">From setup to daily execution.</h2><p className="mt-4 leading-7 text-slate-600">RMS follows the way a retailer actually operates, while keeping access controlled by tenant, store and department.</p></div>
              <div className="hidden rounded-3xl border border-white bg-white/80 p-4 shadow-[0_20px_55px_rgba(15,23,42,0.09)] ring-1 ring-slate-200/70 lg:block"><p className="text-xs font-black uppercase tracking-widest text-slate-400">Connected flow</p><p className="mt-1 text-sm font-bold text-slate-700">Setup / access / operations / insights</p></div>
            </div>
            <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">{steps.map(([number,title,text,Icon,accent,soft], index) => <div key={number} className="group relative overflow-hidden rounded-3xl border border-white bg-white p-6 shadow-[0_18px_55px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70 transition duration-300 hover:-translate-y-1 hover:shadow-[0_26px_70px_rgba(15,23,42,0.13)]"><span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${accent}`} /><div className="flex items-start justify-between gap-4"><span className={`grid h-12 w-12 place-items-center rounded-2xl ring-1 ${soft}`}><Icon size={21}/></span><span className={`text-4xl font-black transition-colors ${stepNumberTones[index]}`}>{number}</span></div><h3 className="mt-6 font-extrabold text-slate-950">{title}</h3><p className="mt-3 text-sm leading-6 text-slate-600">{text}</p><span className="mt-5 inline-flex items-center gap-1.5 text-xs font-black text-indigo-600">Step {number}<ArrowRight size={13}/></span></div>)}</div>
          </div>
        </section>

        <section id="departments" className="relative overflow-hidden border-y border-slate-200 bg-slate-950 py-20 text-white">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_12%_15%,rgba(34,211,238,0.18),transparent_30%),radial-gradient(circle_at_85%_18%,rgba(168,85,247,0.18),transparent_32%),radial-gradient(circle_at_55%_95%,rgba(16,185,129,0.16),transparent_34%)]" />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-400 via-violet-500 to-emerald-400" />
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end"><div className="max-w-3xl"><p className="text-xs font-extrabold uppercase tracking-[0.2em] text-cyan-300">Retail capabilities</p><h2 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">Departments work independently, data works together.</h2><p className="mt-4 leading-7 text-slate-300">These are platform capabilities - not public login options. After authentication, a user sees only the departments assigned by their retailer administrator.</p></div><span className="inline-flex h-fit items-center gap-2 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-4 py-2 text-xs font-bold text-emerald-200 shadow-lg shadow-emerald-950/20"><ShieldCheck size={15}/> Access controlled</span></div>
            <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">{capabilities.map(([title,text,Icon,color,tabs,flow], index) => <button type="button" key={title} onClick={() => setActiveCapability({ title, text, Icon, color, tabs, flow, index })} className="group relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.07] p-5 text-left shadow-[0_20px_70px_rgba(0,0,0,0.18)] backdrop-blur transition duration-300 hover:-translate-y-1 hover:bg-white/[0.11]"><span className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${index % 4 === 0 ? "from-indigo-400 to-violet-400" : index % 4 === 1 ? "from-violet-400 to-fuchsia-400" : index % 4 === 2 ? "from-emerald-400 to-teal-400" : "from-amber-300 to-orange-400"}`} /><span className={`grid h-12 w-12 place-items-center rounded-2xl bg-white text-slate-900 ring-1 ${tone[color]}`}><Icon size={20}/></span><h3 className="mt-5 font-extrabold text-white">{title}</h3><p className="mt-2 text-sm leading-6 text-slate-300">{text}</p><div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4"><span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Module {String(index + 1).padStart(2, "0")}</span><span className="grid h-7 w-7 place-items-center rounded-full bg-white/10 text-cyan-200 transition group-hover:translate-x-1"><ArrowRight size={13}/></span></div></button>)}</div>
            <p className="mx-auto mt-8 max-w-2xl text-center text-xs leading-5 text-slate-400">Production & Job Work and Logistics are opt-in modules any HQ Admin can request in-app after signup — not tied to a plan tier and not a separate charge.</p>
          </div>
        </section>

        {activeCapability && createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4" onClick={() => setActiveCapability(null)}>
            <div className="w-full max-w-lg overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className={`flex items-start justify-between gap-3 bg-gradient-to-r ${activeCapability.index % 4 === 0 ? "from-indigo-600 to-violet-600" : activeCapability.index % 4 === 1 ? "from-violet-600 to-fuchsia-600" : activeCapability.index % 4 === 2 ? "from-emerald-600 to-teal-600" : "from-amber-500 to-orange-600"} px-6 py-5 text-white`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/15"><activeCapability.Icon size={20} /></span>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-white/70">Module {String(activeCapability.index + 1).padStart(2, "0")} overview</p>
                    <h3 className="text-lg font-black">{activeCapability.title}</h3>
                  </div>
                </div>
                <button type="button" onClick={() => setActiveCapability(null)} className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white/15 text-white hover:bg-white/25"><X size={16} /></button>
              </div>
              <div className="space-y-4 p-6">
                <p className="text-sm leading-6 text-slate-600">{activeCapability.text}</p>
                <div>
                  <p className="mb-2 text-[11px] font-black uppercase tracking-widest text-slate-400">A glimpse inside</p>
                  <MockPreview index={activeCapability.index} />
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">Screens in this department</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {activeCapability.tabs.map((tab) => (
                      <span key={tab} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700">{tab}</span>
                    ))}
                  </div>
                </div>
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4">
                  <p className="text-[11px] font-black uppercase tracking-widest text-indigo-500">How it connects</p>
                  <p className="mt-1.5 text-sm leading-6 text-slate-700">{activeCapability.flow}</p>
                </div>
                <p className="text-[11px] leading-5 text-slate-400">This is an overview of real screens and workflow — not a live demo login. Access inside RMS is scoped to the departments your administrator assigns you.</p>
              </div>
            </div>
          </div>,
          document.body
        )}

        <section id="pricing" className="relative overflow-hidden bg-gradient-to-b from-slate-50 via-white to-white py-20">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.10),transparent_60%)]" />
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <div className="mx-auto max-w-3xl text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-extrabold uppercase tracking-[0.18em] text-amber-700"><Sparkles size={14} /> Pricing</span>
              <h2 className="mt-4 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">Transparent pricing for <span className="bg-gradient-to-r from-indigo-600 via-violet-600 to-amber-500 bg-clip-text text-transparent">both sides of RMS.</span></h2>
              <p className="mt-4 leading-7 text-slate-600">Vendors pay for catalogue reach and visibility. Retailers choose the plan that matches their business — from a single store to a full multi-store HQ operation.</p>
            </div>

            <div className="mt-14">
              <h3 className="text-center text-sm font-extrabold uppercase tracking-[0.14em] text-emerald-700">Vendor partner plans</h3>
              <div className="mt-6 grid gap-5 sm:grid-cols-3">
                {vendorTiers ? Object.entries(vendorTiers).map(([key, cfg]) => {
                  const theme = VENDOR_THEME[key] || VENDOR_THEME.free;
                  const Icon = theme.icon;
                  return (
                    <div key={key} className={`group relative overflow-hidden rounded-3xl border border-white bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] ring-1 transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_65px_rgba(15,23,42,0.14)] ${cfg.featured_badge ? "ring-amber-200" : "ring-slate-200/70"}`}>
                      <span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${theme.accent}`} />
                      {cfg.featured_badge && (
                        <span className="absolute right-5 top-5 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white shadow-sm">Most popular</span>
                      )}
                      <span className={`grid h-11 w-11 place-items-center rounded-2xl ring-1 ${theme.badge}`}><Icon size={20} /></span>
                      <p className="mt-5 text-xs font-extrabold uppercase tracking-widest text-slate-400">{cfg.label}</p>
                      <p className="mt-1 flex items-baseline gap-1">
                        <span className="text-3xl font-black tracking-tight text-slate-950">{cfg.price_inr === 0 ? "Free" : `₹${cfg.price_inr.toLocaleString("en-IN")}`}</span>
                        {cfg.price_inr > 0 && <span className="text-xs font-bold text-slate-400">/month</span>}
                      </p>
                      <ul className="mt-5 space-y-2.5">{vendorBullets(cfg).map((line) => <li key={line} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-500" />{line}</li>)}</ul>
                      <button onClick={() => navigate(`/vendor/register?plan=${encodeURIComponent(key)}`)} className={`mt-6 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-extrabold transition ${key === "premium" ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" : key === "standard" ? "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100" : "border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50"}`}>{key === "free" ? "Get started free" : `Apply for ${cfg.label}`} <ArrowRight size={14}/></button>
                    </div>
                  );
                }) : <p className="col-span-3 text-center text-sm text-slate-400">Loading plans…</p>}
              </div>
            </div>

            <div className="mt-16">
              <h3 className="text-center text-sm font-extrabold uppercase tracking-[0.14em] text-indigo-700">Retailer plans</h3>
              <div className="mx-auto mt-6 grid max-w-5xl gap-5 sm:grid-cols-3">
                {storePlans ? Object.entries(storePlans).map(([key, cfg]) => {
                  const theme = STORE_THEME[key] || STORE_THEME.professional;
                  const Icon = theme.icon;
                  const featured = key === "professional";
                  return (
                    <div key={key} className={`group relative overflow-hidden rounded-3xl border border-white bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] ring-1 transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_65px_rgba(15,23,42,0.14)] ${featured ? "ring-violet-200" : "ring-slate-200/70"}`}>
                      <span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${theme.accent}`} />
                      {featured && (
                        <span className="absolute right-5 top-5 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white shadow-sm">Most popular</span>
                      )}
                      <span className={`grid h-11 w-11 place-items-center rounded-2xl ring-1 ${theme.badge}`}><Icon size={20} /></span>
                      <p className="mt-5 text-xs font-extrabold uppercase tracking-widest text-slate-400">{cfg.label}</p>
                      <p className="mt-1 flex items-baseline gap-1">
                        <span className="text-3xl font-black tracking-tight text-slate-950">₹{cfg.price_inr.toLocaleString("en-IN")}</span>
                        <span className="text-xs font-bold text-slate-400">/month</span>
                      </p>
                      <ul className="mt-5 space-y-2.5">{storeBullets(cfg, key).map((line) => <li key={line} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-indigo-500" />{line}</li>)}</ul>
                      <button onClick={() => navigate(`/onboarding?plan=${key}`)} className="mt-6 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 py-2.5 text-xs font-extrabold text-slate-800 transition group-hover:border-indigo-300 group-hover:text-indigo-700">Get started <ArrowRight size={14}/></button>
                    </div>
                  );
                }) : <p className="col-span-3 text-center text-sm text-slate-400">Loading plans…</p>}
              </div>
              <p className="mx-auto mt-5 max-w-xl text-center text-xs text-slate-400">Every plan is reviewed by RMS before activation. Basic keeps your current single-store workflow; Professional and Enterprise start you on the multi-store HQ workspace.</p>
            </div>

            <div className="mx-auto mt-14 max-w-5xl">
              <h3 className="text-center text-sm font-extrabold uppercase tracking-[0.14em] text-slate-500">Need a little more room? Add-ons for Basic &amp; Professional</h3>
              <div className="mt-6 grid gap-5 sm:grid-cols-2">
                {RETAILER_ADDONS.map((addon) => {
                  const Icon = addon.icon;
                  return (
                    <div key={addon.key} className="group relative overflow-hidden rounded-3xl border border-white bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70 transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_65px_rgba(15,23,42,0.14)]">
                      <span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${addon.accent}`} />
                      <div className="flex items-center gap-4">
                        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br ${addon.accent} text-white`}><Icon size={20} /></span>
                        <div>
                          <p className="text-sm font-extrabold text-slate-950">{addon.title}</p>
                          <p className="flex items-baseline gap-1">
                            <span className="text-2xl font-black tracking-tight text-slate-950">₹{addon.price.toLocaleString("en-IN")}</span>
                            <span className="text-xs font-bold text-slate-400">{addon.unit}</span>
                          </p>
                        </div>
                      </div>
                      <p className="mt-4 text-xs leading-6 text-slate-600">{addon.description}</p>
                    </div>
                  );
                })}
              </div>
              <p className="mx-auto mt-5 max-w-xl text-center text-xs text-slate-400">Purchased in-app by your HQ Admin after signup — no need to re-apply or wait for review.</p>
            </div>
          </div>
        </section>

        <section id="partners" className="relative overflow-hidden border-y border-violet-100/70 bg-gradient-to-br from-violet-50 via-white to-cyan-50 py-20">
          <div aria-hidden="true" className="absolute -left-24 top-16 h-72 w-72 rounded-full bg-fuchsia-200/35 blur-3xl" />
          <div aria-hidden="true" className="absolute -right-20 bottom-0 h-80 w-80 rounded-full bg-cyan-200/40 blur-3xl" />
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <div className="mx-auto max-w-3xl text-center"><p className="inline-flex rounded-full bg-gradient-to-r from-violet-100 to-fuchsia-100 px-4 py-2 text-xs font-extrabold uppercase tracking-[0.2em] text-violet-700 ring-1 ring-violet-200/80">Join the RMS network</p><h2 className="mt-5 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">Built for retailers and their supply partners.</h2><p className="mt-4 leading-7 text-slate-600">Apply once, complete verification, and receive access to the workspace appropriate for your business.</p></div>
            <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">{partners.map(([title,text,Icon,accent,soft], index) => <div key={title} className={`group relative overflow-hidden rounded-3xl bg-gradient-to-br ${partnerCardSurfaces[index]} p-6 shadow-[0_18px_55px_rgba(15,23,42,0.08)] ring-1 transition duration-300 hover:-translate-y-1 hover:shadow-[0_26px_70px_rgba(79,70,229,0.16)]`}><span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${accent}`} /><span aria-hidden="true" className={`absolute -right-12 -top-12 h-32 w-32 rounded-full bg-gradient-to-br ${accent} opacity-[0.08] transition duration-300 group-hover:scale-125 group-hover:opacity-[0.16]`} /><span className={`relative grid h-12 w-12 place-items-center rounded-2xl ring-1 shadow-sm ${soft}`}><Icon size={21}/></span><h3 className="relative mt-6 font-extrabold text-slate-950">{title}</h3><p className="relative mt-3 text-sm leading-6 text-slate-600">{text}</p></div>)}</div>
            <div className="mt-10 rounded-3xl border border-white/80 bg-white/75 p-3 shadow-xl shadow-violet-100/60 ring-1 ring-slate-200/70 backdrop-blur sm:p-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{partnerSteps.map(([n,t,accent,soft]) => <div key={n} className={`flex items-center gap-3 rounded-2xl p-3 ring-1 ${soft}`}><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br ${accent} text-xs font-black text-white shadow-md`}>{n}</span><span className="text-sm font-extrabold">{t}</span></div>)}</div></div>
          </div>
        </section>

        <section className="px-5 py-20 sm:px-8 lg:px-10">
          <div className="mx-auto max-w-7xl overflow-hidden rounded-[2rem] bg-gradient-to-br from-indigo-700 via-violet-700 to-slate-950 p-8 text-white shadow-2xl shadow-indigo-950/20 sm:p-12">
            <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center"><div className="max-w-2xl"><p className="text-xs font-extrabold uppercase tracking-[0.2em] text-indigo-200">Ready to get started?</p><h2 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">Bring your retail operation or partner business into RMS.</h2><p className="mt-4 leading-7 text-indigo-100/75">Choose the right onboarding route. Access is created only after your business has been reviewed.</p></div><div className="flex flex-col gap-3 sm:flex-row lg:flex-col"><button onClick={() => navigate("/vendor/register")} className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-indigo-700 transition hover:bg-indigo-50"><UserPlus size={17}/> Join as a Partner</button><button onClick={() => navigate("/onboarding?type=retailer")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/15"><Building2 size={17}/> Retailer onboarding</button><button onClick={() => navigate("/onboarding?type=single_store")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/15"><Store size={17}/> Single-store owner</button></div></div>
          </div>
        </section>
      </main>

      <RMSGuide navigate={navigate} />

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-5 py-7 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-10"><span>© {new Date().getFullYear()} RMS. Protected business access.</span><div className="flex gap-5"><a href="#about" className="hover:text-indigo-700">About RMS</a><a href="#pricing" className="hover:text-indigo-700">Pricing</a><a href="#partners" className="hover:text-indigo-700">Partner onboarding</a><button onClick={() => navigate("/admin/login")} className="hover:text-indigo-700">Sign in</button></div></div>
      </footer>
    </div>
  );
}
