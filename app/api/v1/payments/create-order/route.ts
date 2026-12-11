import { z } from "zod";

import { isVipPlanId } from "@/lib/payments/quote";
import { isMongoConfigured } from "@/lib/mongo";
import { readRequestAttribution } from "@/lib/tracking/request";
import { jsonError, jsonOk, requireSession } from "@/lib/permissions/authz";
import { isRazorpayConfigured } from "@/lib/payments/razorpay";
import { isRazorpayActive } from "@/lib/payments/provider";
import { createVipOrder } from "@/lib/payments/service";
import {
  isVipCheckoutEnabled,
  isVipPageEnabled,
} from "@/lib/platform/feature-flags";

const accessTypeSchema = z.enum(["INDIVIDUAL_SERVER", "BUNDLE"]);

const bodySchema = z
  .object({
    accessType: accessTypeSchema,
    planId: z.string().min(1),
    serverId: z.string().min(1).optional(),
    serverIds: z.array(z.string().min(1)).optional(),
    bundleId: z.string().min(1).max(64).optional(),
    email: z.string().trim().email("Enter a valid email."),
    phone: z
      .string()
      .trim()
      .regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number."),
    amount: z.number().optional(),
    price: z.number().optional(),
    /** GA4 client id from the browser (best-effort attribution, not PII). */
    gaClientId: z
      .string()
      .trim()
      .regex(/^[0-9a-z._-]{1,64}$/i, "Invalid analytics client id.")
      .optional(),
    /** GA4 session id from the browser (joins the server purchase to the session). */
    gaSessionId: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/, "Invalid analytics session id.")
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.serverIds && value.serverIds.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: "Multiple servers are not supported.",
        path: ["serverIds"],
      });
    }

    if (value.accessType === "INDIVIDUAL_SERVER" && !value.serverId) {
      ctx.addIssue({
        code: "custom",
        message: "Select a server.",
        path: ["serverId"],
      });
    }

    if (value.accessType === "BUNDLE" && !value.bundleId) {
      ctx.addIssue({
        code: "custom",
        message: "Select a bundle.",
        path: ["bundleId"],
      });
    }

    if (value.accessType !== "BUNDLE" && value.bundleId) {
      ctx.addIssue({
        code: "custom",
        message: "Only bundle purchases may include a bundleId.",
        path: ["bundleId"],
      });
    }

    if (value.accessType === "BUNDLE" && (value.serverId || (value.serverIds?.length ?? 0) > 0)) {
      ctx.addIssue({
        code: "custom",
        message: "Bundle purchases must not include individual servers.",
        path: ["bundleId"],
      });
    }
  });

export async function POST(request: Request): Promise<Response> {
  if (!isMongoConfigured()) {
    return jsonError("Database is not configured.", 503);
  }
  if (!isRazorpayConfigured() || !isRazorpayActive()) {
    return jsonError("VIP purchases are not available yet.", 503);
  }
  if (!(await isVipPageEnabled()) || !(await isVipCheckoutEnabled())) {
    return jsonError("VIP checkout is not available yet.", 503);
  }

  const auth = await requireSession();
  if ("response" in auth) return auth.response;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Invalid request body.";
    return jsonError(message, 400);
  }

  if (!isVipPlanId(parsed.data.planId)) {
    return jsonError("Unknown VIP duration.", 400);
  }

  try {
    const order = await createVipOrder({
      userId: auth.user.id,
      steamId: auth.user.steamId,
      personaName: auth.user.personaName,
      accessType: parsed.data.accessType,
      planId: parsed.data.planId,
      serverId: parsed.data.serverId ?? null,
      bundleId: parsed.data.bundleId ?? null,
      email: parsed.data.email,
      phone: parsed.data.phone,
      gaClientId: parsed.data.gaClientId ?? null,
      gaSessionId: parsed.data.gaSessionId ?? null,
      attribution: await readRequestAttribution(),
    });
    return jsonOk({
      ...order,
      prefill: {
        name: auth.user.personaName,
        email: parsed.data.email,
        contact: `+91${parsed.data.phone}`,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to start checkout.";
    const status = message.includes("Too many") ? 429 : 400;
    return jsonError(message, status);
  }
}
