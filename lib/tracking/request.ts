import "server-only";

import { cookies, headers } from "next/headers";

import {
  ATTRIBUTION_COOKIE,
  SESSION_ID_COOKIE,
  decodeAttribution,
  isValidSessionId,
  type Attribution,
} from "@/lib/attribution";
import { clientIpFrom, hashIp } from "@/lib/tracking/events";
import { classifyUserAgent, type UaClass } from "@/lib/tracking/logic";

export type RequestTrackingContext = {
  sid: string | null;
  attribution: Attribution | null;
  ipHash: string | null;
  uaClass: UaClass;
};

/** Attribution, visit id, UA class and IP hash for the current request. */
export async function readRequestTracking(): Promise<RequestTrackingContext> {
  const [jar, headerList] = await Promise.all([cookies(), headers()]);
  const sid = jar.get(SESSION_ID_COOKIE)?.value;
  return {
    sid: isValidSessionId(sid) ? sid : null,
    attribution: decodeAttribution(jar.get(ATTRIBUTION_COOKIE)?.value),
    ipHash: hashIp(clientIpFrom(headerList)),
    uaClass: classifyUserAgent(headerList.get("user-agent")),
  };
}

/** Just the attribution cookie (order creation, sign-in). */
export async function readRequestAttribution(): Promise<Attribution | null> {
  const jar = await cookies();
  return decodeAttribution(jar.get(ATTRIBUTION_COOKIE)?.value);
}
