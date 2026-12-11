"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ApiResult } from "@/lib/api/waitlist";
import {
  readGaClientId,
  readGaSessionId,
  trackGaEvent,
  vipEcommerceParams,
} from "@/lib/analytics/gtag";
import { isVipPlanId } from "@/lib/payments/quote";
import { vipGaItem } from "@/lib/analytics/items";
import { getVipDurationMeta } from "@/lib/payments/vip-pricing";
import { track } from "@/lib/track";
import type { PaymentProvider } from "@/types/payments";
import type { VipAccessType } from "@/types/vip";

type RazorpayInstance = {
  open: () => void;
  on: (
    event: "payment.failed",
    handler: () => void,
  ) => void;
};

type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

type CreateRazorpayOrderData = {
  orderId: string;
  amount: number;
  currency: "INR";
  plan: string;
  keyId: string;
  description: string;
  originalAmount: number;
  discountAmount: number;
  promotionId: string | null;
  promotionName: string | null;
  promotionEndsAt: string | null;
  prefill: { name: string; email: string; contact: string };
};

type PayuCheckoutParams = Record<string, string | undefined>;

type CreatePayuOrderData = {
  provider: "payu";
  action: string;
  params: PayuCheckoutParams;
};

function loadRazorpayScript(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      "script[data-razorpay-checkout]",
    );
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.Razorpay) resolve(window.Razorpay);
        else reject(new Error("Payment checkout failed to load."));
      });
      existing.addEventListener("error", () =>
        reject(new Error("Payment checkout failed to load.")),
      );
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.razorpayCheckout = "true";
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(new Error("Payment checkout failed to load."));
    };
    script.onerror = () => reject(new Error("Payment checkout failed to load."));
    document.body.appendChild(script);
  });
}

function submitPayuForm(action: string, params: PayuCheckoutParams): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = action;
  form.style.display = "none";

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = key;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidIndianPhone(value: string): boolean {
  return /^[6-9]\d{9}$/.test(value);
}

type BuyVipButtonProps = {
  accessType: VipAccessType;
  planId: string;
  serverId: string | null;
  /** Set for custom bundle purchases. */
  bundleId?: string | null;
  label: string;
  loggedIn: boolean;
  paymentProvider: PaymentProvider;
  disabled?: boolean;
  collectContact?: boolean;
  /** Selected price (paise) for ecommerce events; omit when unknown. */
  amountPaise?: number | null;
  serverShortName?: string | null;
  onPriceChange?: (input: CreateRazorpayOrderData) => void;
};

export function BuyVipButton({
  accessType,
  planId,
  serverId,
  bundleId = null,
  label,
  loggedIn,
  paymentProvider,
  disabled = false,
  collectContact = true,
  amountPaise = null,
  serverShortName = null,
  onPriceChange,
}: BuyVipButtonProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [collectingContact, setCollectingContact] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [priceChangeOrder, setPriceChangeOrder] = useState<CreateRazorpayOrderData | null>(null);

  function beginCheckout(): void {
    setError(null);
    if (!loggedIn) {
      window.location.href = `/api/auth/steam?returnTo=${encodeURIComponent("/pricing")}`;
      return;
    }
    if (collectContact) {
      setCollectingContact(true);
      return;
    }
    void openCheckout();
  }

  async function openCheckout(): Promise<void> {
    setError(null);

    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim().replace(/\s+/g, "");

    if (collectContact) {
      if (!isValidEmail(trimmedEmail)) {
        setError("Enter a valid email address.");
        return;
      }
      if (!isValidIndianPhone(trimmedPhone)) {
        setError("Enter a valid 10-digit Indian mobile number.");
        return;
      }
    }

    setBusy(true);
    try {
      trackBeginCheckout();
      if (paymentProvider === "payu") {
        await openPayuCheckout(trimmedEmail, trimmedPhone);
        return;
      }
      await openRazorpayCheckout(trimmedEmail, trimmedPhone);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start checkout.");
      setBusy(false);
    }
  }

  /** Consent-free ecommerce start; purchase itself is confirmed server-side. */
  function trackBeginCheckout(): void {
    if (!amountPaise || amountPaise <= 0) return;
    if (!isVipPlanId(planId)) return;
    track("vip_checkout_start", {
      plan: planId,
      duration_months: getVipDurationMeta(planId)?.months ?? 0,
      value: amountPaise / 100,
    });
    trackGaEvent(
      "begin_checkout",
      vipEcommerceParams({
        value: amountPaise / 100,
        items: [
          vipGaItem({
            accessType,
            bundleKind:
        accessType === "ALL_RETAKES"
          ? "all"
          : accessType === "BUNDLE"
            ? "custom"
            : "server",
            plan: planId,
            amountPaise,
            serverId,
            serverShortName,
          }),
        ],
      }),
    );
  }

  async function openPayuCheckout(
    trimmedEmail: string,
    trimmedPhone: string,
  ): Promise<void> {
    const response = await fetch("/api/v1/payments/payu/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessType,
        planId,
        ...(serverId ? { serverId } : {}),
        ...(bundleId ? { bundleId } : {}),
        email: trimmedEmail,
        phone: trimmedPhone,
        gaClientId: readGaClientId() ?? undefined,
        gaSessionId: readGaSessionId() ?? undefined,
      }),
    });
    const payload = (await response.json()) as ApiResult<CreatePayuOrderData>;
    if (!payload.ok) {
      throw new Error(payload.error);
    }

    submitPayuForm(payload.data.action, payload.data.params);
  }

  async function openRazorpayCheckout(
    trimmedEmail: string,
    trimmedPhone: string,
  ): Promise<void> {
    const response = await fetch("/api/v1/payments/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessType,
        planId,
        ...(serverId ? { serverId } : {}),
        ...(bundleId ? { bundleId } : {}),
        email: trimmedEmail,
        phone: trimmedPhone,
        gaClientId: readGaClientId() ?? undefined,
        gaSessionId: readGaSessionId() ?? undefined,
      }),
    });
    const payload = (await response.json()) as ApiResult<CreateRazorpayOrderData>;
    if (!payload.ok) {
      throw new Error(payload.error);
    }

    if (amountPaise !== null && payload.data.amount !== amountPaise) {
      setPriceChangeOrder(payload.data);
      onPriceChange?.(payload.data);
      setBusy(false);
      setCollectingContact(false);
      return;
    }

    await launchRazorpay(payload.data);
  }

  async function launchRazorpay(order: CreateRazorpayOrderData): Promise<void> {
    const Razorpay = await loadRazorpayScript();

    const orderId = order.orderId;
    let checkoutSettled = false;
    const checkout = new Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      description: order.description,
      order_id: orderId,
      prefill: order.prefill,
      theme: { color: "#e8242a" },
      modal: {
        ondismiss: () => {
          if (checkoutSettled) return;
          checkoutSettled = true;
          setBusy(false);
          setCollectingContact(false);
          setError(null);
          router.push("/vip/payment?paid=0");
          router.refresh();
        },
      },
      handler: () => {
        // Checkout success is not fulfillment. The webhook grants VIP.
        checkoutSettled = true;
        setBusy(false);
        setCollectingContact(false);
        setError(null);
        router.push(`/vip/payment?paid=pending&txnid=${encodeURIComponent(orderId)}`);
        router.refresh();
      },
    });

    checkout.on("payment.failed", () => {
      // Checkout failure is not the payment record. The webhook marks it failed.
      checkoutSettled = true;
      setBusy(false);
      setCollectingContact(false);
      setError(null);
      router.push(`/vip/payment?paid=pending&txnid=${encodeURIComponent(orderId)}`);
      router.refresh();
    });

    checkout.open();
  }

  if (priceChangeOrder) {
    return (
      <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
        <p className="text-sm font-medium">Pricing changed before checkout.</p>
        <p className="text-xs text-muted-foreground">
          {priceChangeOrder.promotionName ? `${priceChangeOrder.promotionName} · ` : ""}
          New payable amount: ₹{(priceChangeOrder.amount / 100).toFixed(2)}. Confirm to continue.
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={() => setPriceChangeOrder(null)}>
            Cancel
          </Button>
          <Button type="button" className="flex-1" onClick={() => {
            const order = priceChangeOrder;
            setPriceChangeOrder(null);
            setBusy(true);
            void launchRazorpay(order).catch((err) => {
              setError(err instanceof Error ? err.message : "Unable to open checkout.");
              setBusy(false);
            });
          }}>
            Confirm updated price
          </Button>
        </div>
      </div>
    );
  }

  if (collectingContact && loggedIn && collectContact && !disabled) {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="vip-checkout-email">Email</Label>
          <Input
            id="vip-checkout-email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={busy}
            className="h-10"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="vip-checkout-phone">Mobile number</Label>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-10 items-center rounded-lg border border-input px-2.5 text-sm text-muted-foreground">
              +91
            </span>
            <Input
              id="vip-checkout-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="9876543210"
              maxLength={10}
              value={phone}
              onChange={(event) =>
                setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))
              }
              disabled={busy}
              className="h-10"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1"
            size="lg"
            disabled={busy}
            onClick={() => {
              setCollectingContact(false);
              setError(null);
            }}
          >
            Back
          </Button>
          <Button
            type="button"
            className="h-11 flex-[1.4]"
            size="lg"
            disabled={busy}
            onClick={() => void openCheckout()}
          >
            {busy ? "Opening checkout…" : "Continue to Payment"}
          </Button>
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Button
        className="h-11 w-full"
        size="lg"
        disabled={disabled || busy}
        onClick={beginCheckout}
      >
        {busy ? "Opening checkout…" : label}
      </Button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
