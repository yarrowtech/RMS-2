import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock3, LockKeyhole, ShieldCheck } from "lucide-react";
import { API_BASE_URL } from "../config/api.js";

const getAdminToken = () => (
  localStorage.getItem("admin_token") ||
  localStorage.getItem("access_token") ||
  localStorage.getItem("token") ||
  ""
);

export default function RetailerPayment() {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const status = query.get("status");
  const paymentLinkId = query.get("razorpay_payment_link_id");
  const reference = query.get("razorpay_payment_link_reference_id") || "";
  // Razorpay may append its query parameters without preserving the status flag.
  const isProcessing = status === "processing" || Boolean(paymentLinkId);
  // A fresh signup has no session yet, so it can only ever be told by email
  // once activated. A renewal is identified by its own reference prefix
  // (RMS-RENEW-...), set by create_retailer_renewal_link regardless of
  // whether THIS browser happens to still hold that tenant's login token --
  // Razorpay can return the payer to any browser/device, logged in or not.
  const hasSession = Boolean(getAdminToken());
  const isRenewal = reference.startsWith("RMS-RENEW-");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!isProcessing || !paymentLinkId) return undefined;
    const token = getAdminToken();

    // Fresh signup, no session: nothing to poll with -- it's activated by
    // the signup webhook's own set-password email instead. Leave as-is.
    if (!token && !isRenewal) return undefined;

    let cancelled = false;
    let attempts = 0;
    const checkVerifiedPayment = async () => {
      try {
        // Prefer the authenticated check when this browser DOES still hold
        // a session token -- it can redirect straight into /admin with no
        // extra login step. But a present token isn't necessarily a VALID
        // one (expired/stale from an earlier session) -- if that call
        // fails for any reason, still fall back to the session-less
        // renewal check below rather than getting stuck, so a genuinely
        // logged-in HQ admin is never wrongly sent to the login page, and
        // a stale-token tab still resolves via the public check instead of
        // silently doing nothing forever.
        let captured = false;
        let redirectPath = null;
        if (token) {
          const response = await fetch(
            `${API_BASE_URL}/api/retailer-subscriptions/payment-return-status?payment_link_id=${encodeURIComponent(paymentLinkId)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (response.ok) {
            const data = await response.json();
            captured = Boolean(data.verified);
            redirectPath = data.redirect_path || null;
          }
        }
        if (!captured && !redirectPath && isRenewal) {
          const response = await fetch(
            `${API_BASE_URL}/api/retailer-subscriptions/public-payment-status?payment_link_id=${encodeURIComponent(paymentLinkId)}&reference=${encodeURIComponent(reference)}`,
          );
          if (response.ok) {
            const data = await response.json();
            captured = Boolean(data.captured);
          }
        }
        if (cancelled) return;

        if (redirectPath) {
          setMessage("Payment verified. Opening your HQ Admin workspace...");
          window.setTimeout(() => window.location.replace(redirectPath), 650);
          return;
        }
        if (captured) {
          setMessage("Renewal confirmed! Redirecting you to log in...");
          window.setTimeout(() => window.location.replace("/admin/login"), 1200);
          return;
        }
        setMessage("Payment received. Waiting for secure verification - this normally takes a few seconds.");
      } catch {
        // Keep waiting: a temporary network problem must never mark payment as verified.
      }
    };

    checkVerifiedPayment();
    const interval = window.setInterval(() => {
      attempts += 1;
      if (attempts >= 20) window.clearInterval(interval);
      else checkVerifiedPayment();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isProcessing, paymentLinkId, isRenewal, reference]);

  return (
    <main className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top,rgba(99,102,241,.18),transparent_32%),#f8fafc] p-4">
      <section className="w-full max-w-xl overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-2xl">
        <header className="bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-900 px-7 py-8 text-white">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10">
            {isProcessing ? <Clock3 size={24} /> : <LockKeyhole size={24} />}
          </div>
          <p className="mt-6 text-xs font-extrabold uppercase tracking-[.18em] text-indigo-200">Secure RMS activation</p>
          <h1 className="mt-2 text-3xl font-black">{isProcessing ? "Payment received" : "Secure payment"}</h1>
        </header>
        <div className="p-7 sm:p-8">
          {isProcessing ? <>
            <CheckCircle2 className="text-emerald-600" size={42} />
            <h2 className="mt-5 text-2xl font-black text-slate-950">We are confirming your payment</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {isRenewal
                ? (hasSession
                    ? "Razorpay has returned you to RMS. Your renewal is confirmed only after the signed Razorpay webhook verifies the payment — once that happens (usually a few seconds), you'll be redirected straight back into your admin workspace automatically. No action needed; keep this tab open."
                    : "Razorpay has returned you to RMS. Your renewal is confirmed only after the signed Razorpay webhook verifies the payment — once that happens (usually a few seconds), we'll send you straight to the login page. No email is sent for a renewal; keep this tab open.")
                : "Razorpay has returned you to RMS. Your workspace is activated only after the signed Razorpay webhook confirms the payment. We will send the set-password email to your registered business email once that is complete."}
            </p>
            {message && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{message}</p>}
          </> : <>
            <ShieldCheck className="text-emerald-600" size={42} />
            <h2 className="mt-5 text-2xl font-black text-slate-950">Pay only through the Razorpay link</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">Your approved onboarding email contains a unique Razorpay-hosted payment link. RMS never asks you to send card, UPI, bank, or payment details by email.</p>
          </>}
          <div className="mt-6 rounded-2xl border border-indigo-100 bg-indigo-50 p-4 text-sm font-semibold leading-6 text-indigo-950">For payment-link help, contact RMS support using the contact details in your approval email.</div>
        </div>
      </section>
    </main>
  );
}