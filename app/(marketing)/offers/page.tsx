import {
  Check,
  Circle,
  Crown,
  ExternalLink,
  MessageCircle,
} from "lucide-react";
import Link from "next/link";

import { DiscordVerifyButton } from "@/components/offers/discord-verify-button";
import { DiscordAccountControl } from "@/components/profile/discord-account-control";
import { Container } from "@/components/shared/primitives";
import { JsonLd } from "@/components/shared/json-ld";
import { buttonVariants } from "@/components/ui/button";
import {
  launchOfferIncludesFor,
  launchOfferRewardBenefits,
  launchOfferSteamOnlyBlurb,
  launchOfferSteps,
} from "@/content/offer";
import { discordHref } from "@/lib/track";
import { getSession } from "@/lib/auth/session";
import { isDiscordOAuthConfigured } from "@/lib/discord/config";
import { isMongoConfigured } from "@/lib/mongo";
import {
  getLaunchGiveawayMaxWinners,
  getLaunchGiveawayPlayers,
  getLaunchGiveawayStatus,
  getUserPermissions,
  isLaunchGiveawayClosed,
  isLaunchGiveawayDiscordRequired,
  processLaunchGiveaway,
} from "@/lib/permissions/service";
import { announceLaunchGiveawayGrant } from "@/lib/discord/giveaway-announce";
import {
  isPricingPageEnabled,
  isProfilePageEnabled,
  isVipPageEnabled,
} from "@/lib/platform/feature-flags";
import { cn } from "@/lib/utils";
import { breadcrumbJsonLd } from "@/seo/json-ld";
import { createPageMetadata } from "@/seo/metadata";

export const metadata = createPageMetadata({
  title: "Launch VIP",
  description:
    "The WallBang Launch VIP offer has ended. All 50 complimentary VIP spots have been claimed.",
  path: "/offers",
});

function formatExpiry(date: Date): string {
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

type UserGiveawayState =
  | {
      kind: "active";
      position: number;
      expiresAt: Date;
      justGranted: boolean;
    }
  | { kind: "slots_full" }
  | { kind: "needs_discord" }
  | { kind: "not_in_guild"; discordUsername: string | null }
  | { kind: "ineligible" }
  | { kind: "revoked" }
  | { kind: "not_first_login" };

function discordFlashMessage(
  value: string | undefined,
): { tone: "ok" | "warn" | "error"; text: string } | null {
  switch (value) {
    case "granted":
      return { tone: "ok", text: "Discord linked — VIP is now active." };
    case "linked":
      return { tone: "ok", text: "Discord linked successfully." };
    case "not_in_guild":
      return {
        tone: "warn",
        text: "Discord linked, but you're not in the WallBang server yet. Join, then verify.",
      };
    case "slots_full":
      return {
        tone: "warn",
        text: "Discord linked, but launch VIP slots are full.",
      };
    case "already_linked":
      return {
        tone: "error",
        text: "That Discord account is already linked to another WallBang user.",
      };
    case "denied":
      return { tone: "error", text: "Discord authorization was cancelled." };
    case "failed":
    case "session_mismatch":
    case "rate_limit":
    case "unavailable":
    case "database":
    case "ineligible":
      return {
        tone: "error",
        text: "Could not link Discord. Try again in a moment.",
      };
    case "revoked":
      return {
        tone: "warn",
        text: "Discord linked. Launch VIP stays removed for this account.",
      };
    default:
      return null;
  }
}

function StatusIcon({ done }: { done: boolean }) {
  if (done) {
    return (
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
        <Check className="size-5" strokeWidth={2.5} />
      </span>
    );
  }

  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/5 text-muted-foreground ring-1 ring-border">
      <Circle className="size-5" strokeWidth={2} />
    </span>
  );
}

function SpotsRemaining({
  claimed,
  remaining,
  maxWinners,
}: {
  claimed: number | null;
  remaining: number | null;
  maxWinners: number;
}) {
  if (claimed === null || remaining === null) {
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-dashed border-border/80 bg-white/[0.02] px-4 py-1.5 text-sm text-muted-foreground">
        <span className="size-1.5 rounded-full bg-muted-foreground/50" />
        Spot counter coming soon
      </div>
    );
  }

  if (remaining <= 0) {
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-border bg-white/[0.03] px-4 py-1.5 text-sm text-muted-foreground">
        All {maxWinners} spots claimed
      </div>
    );
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-2 rounded-full border border-red-500/25 bg-red-500/10 px-4 py-1.5 text-sm font-medium text-red-400">
        <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
        {claimed} / {maxWinners} claimed
      </div>
      <div className="inline-flex items-center rounded-full border border-border/80 bg-white/[0.03] px-4 py-1.5 text-sm text-muted-foreground">
        {remaining} spots remaining
      </div>
    </div>
  );
}

export default async function LaunchOfferPage({
  searchParams,
}: {
  searchParams: Promise<{ discord?: string }>;
}) {
  const session = await getSession();
  const { discord: discordParam } = await searchParams;
  const flash = discordFlashMessage(discordParam);
  const discordReady = isDiscordOAuthConfigured();
  const requireDiscord = isLaunchGiveawayDiscordRequired();
  const totalSteps = requireDiscord ? 2 : 1;
  const [showVip, showProfile, showPricing] = await Promise.all([
    isVipPageEnabled(),
    isProfilePageEnabled(),
    isPricingPageEnabled(),
  ]);
  const showPricingCta = showVip && showPricing;

  let giveawayStatus: {
    maxWinners: number;
    claimed: number;
    remaining: number;
    vipMonths: number;
  } | null = null;
  let giveawayPlayers: Array<{ personaName: string; avatarUrl: string }> = [];
  let userGiveaway: UserGiveawayState | null = null;
  let discordLinked = false;

  if (isMongoConfigured()) {
    [giveawayStatus, giveawayPlayers] = await Promise.all([
      getLaunchGiveawayStatus(),
      getLaunchGiveawayPlayers(),
    ]);

    if (session) {
      const result = await processLaunchGiveaway({ steamId: session.steamId });
      discordLinked = Boolean(result.discordUserId);
      if (result.status === "granted") {
        userGiveaway = {
          kind: "active",
          position: result.position,
          expiresAt: result.expiresAt!,
          justGranted: true,
        };
        void announceLaunchGiveawayGrant(result).catch((err) => {
          console.error("[offers] Discord announcement failed", err);
        });
      } else if (result.status === "already_granted" && result.expiresAt) {
        userGiveaway = {
          kind: "active",
          position: result.position,
          expiresAt: result.expiresAt,
          justGranted: false,
        };
      } else if (result.status === "slots_full") {
        const permissions = await getUserPermissions({
          steamId: session.steamId,
        });
        const hasGiveawayVip = permissions?.activeAssignments.some(
          (a) => a.roleCode === "VIP" && a.source === "GIVEAWAY",
        );
        if (!hasGiveawayVip) {
          userGiveaway = { kind: "slots_full" };
        }
      } else if (result.status === "needs_discord") {
        userGiveaway = { kind: "needs_discord" };
      } else if (result.status === "not_in_guild") {
        userGiveaway = {
          kind: "not_in_guild",
          discordUsername: result.discordUsername ?? null,
        };
      } else if (result.status === "ineligible") {
        userGiveaway = { kind: "ineligible" };
      } else if (result.status === "revoked") {
        userGiveaway = { kind: "revoked" };
      } else if (result.status === "not_first_login") {
        userGiveaway = { kind: "not_first_login" };
      }
    }
  }

  const maxWinners = giveawayStatus?.maxWinners ?? getLaunchGiveawayMaxWinners();
  const vipMonths = giveawayStatus?.vipMonths ?? 3;
  const giveawayClosed = isLaunchGiveawayClosed();
  const claimed = giveawayClosed
    ? maxWinners
    : giveawayStatus?.claimed ?? null;
  const remaining = giveawayClosed ? 0 : giveawayStatus?.remaining ?? null;
  const isOfferOpen = remaining === null || remaining > 0;

  const steamDone = Boolean(session);
  const discordDone = userGiveaway?.kind === "active";
  const stepsCompleted = requireDiscord
    ? (steamDone ? 1 : 0) + (discordDone ? 1 : 0)
    : steamDone
      ? 1
      : 0;
  const progressPercent = (stepsCompleted / totalSteps) * 100;

  const showRewardSuccess = userGiveaway?.kind === "active";
  const isSlotsFull = userGiveaway?.kind === "slots_full";
  const isIneligible = userGiveaway?.kind === "ineligible";
  const isRevoked = userGiveaway?.kind === "revoked";
  const isNotFirstLogin = userGiveaway?.kind === "not_first_login";

  return (
    <div className="relative overflow-hidden py-16 sm:py-24">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(239,68,68,0.12),transparent_60%)]"
      />
      <JsonLd
        id="ld-offers-breadcrumb"
        data={breadcrumbJsonLd([
          { name: "Home", path: "/" },
          { name: "Offers", path: "/offers" },
        ])}
      />
      <Container className="relative">
        {/* Hero */}
        <section className="mx-auto max-w-3xl text-center">
          <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl sm:leading-[1.1]">
            {giveawayClosed
              ? "Launch VIP giveaway has ended"
              : `🎉 Become one of WallBang's first ${maxWinners} players`}
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground text-pretty sm:text-lg">
            {giveawayClosed
              ? `All ${maxWinners} Launch VIP spots have been claimed. Thanks for being part of WallBang.`
              : requireDiscord
              ? `Complete the two steps below to unlock ${vipMonths} months of Launch VIP. This limited-time membership is available only while spots remain.`
              : launchOfferSteamOnlyBlurb(vipMonths)}
          </p>

          <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-border/80 bg-card/80 p-6 text-left shadow-[0_0_0_1px_rgba(255,255,255,0.02)] sm:p-8">
            <div className="mb-4 flex items-center gap-2">
              <Crown className="size-5 text-red-500" />
              <h2 className="text-base font-semibold tracking-tight">
                Launch VIP includes:
              </h2>
            </div>
            <ul className="space-y-3">
              {launchOfferIncludesFor(maxWinners).map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-3 text-sm text-muted-foreground sm:text-[15px]"
                >
                  <Check className="mt-0.5 size-4 shrink-0 text-red-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-6 flex justify-center">
            <SpotsRemaining
              claimed={claimed}
              remaining={remaining}
              maxWinners={maxWinners}
            />
          </div>

          {giveawayPlayers.length > 0 ? (
            <section className="mx-auto mt-6 max-w-xl rounded-xl border border-border/80 bg-card/60 px-4 py-4 text-left">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">Launch VIP players</h2>
                <span className="text-xs text-muted-foreground">
                  {giveawayPlayers.length} claimed
                </span>
              </div>
              <ul
                aria-label="Players who received Launch VIP giveaway access"
                className="flex flex-wrap gap-2"
              >
                {giveawayPlayers.map((player, index) => (
                  <li key={`${player.personaName}-${index}`}>
                    {player.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={player.avatarUrl}
                        alt={player.personaName}
                        title={player.personaName}
                        width={32}
                        height={32}
                        loading="lazy"
                        className="size-8 rounded-full border border-border object-cover"
                      />
                    ) : (
                      <span
                        aria-label={player.personaName}
                        title={player.personaName}
                        className="flex size-8 items-center justify-center rounded-full border border-border bg-secondary text-xs font-medium"
                      >
                        {player.personaName.slice(0, 1).toUpperCase() || "?"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </section>

        {flash ? (
          <div
            className={cn(
              "mx-auto mt-10 max-w-3xl rounded-2xl border px-4 py-3 text-sm",
              flash.tone === "ok" &&
                "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
              flash.tone === "warn" &&
                "border-amber-500/40 bg-amber-500/10 text-amber-100",
              flash.tone === "error" &&
                "border-destructive/40 bg-destructive/10 text-destructive",
            )}
          >
            {flash.text}
          </div>
        ) : null}

        {session && isMongoConfigured() ? (
          <section className="mx-auto mt-6 flex max-w-3xl flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/80 bg-card/70 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold">Discord account</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Link Discord to your WallBang profile for community features.
              </p>
            </div>
            <DiscordAccountControl
              linked={discordLinked}
              configured={discordReady}
              returnTo="/offers"
              className="mt-0"
            />
          </section>
        ) : null}

        {isIneligible ? (
          <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-border bg-card px-6 py-8 sm:px-8">
            <h2 className="text-xl font-semibold">Staff account</h2>
            <p className="mt-2 text-muted-foreground">
              Owner and staff accounts are not eligible for the launch VIP offer.
            </p>
          </div>
        ) : isRevoked ? (
          <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-border bg-card px-6 py-8 sm:px-8">
            <h2 className="text-xl font-semibold">Launch VIP removed</h2>
            <p className="mt-2 text-muted-foreground">
              This account already received launch VIP. Signing in again will
              not restore it after an admin revoke.
            </p>
          </div>
        ) : isNotFirstLogin ? (
          <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-border bg-card px-6 py-8 sm:px-8">
            <h2 className="text-xl font-semibold">Launch VIP already passed</h2>
            <p className="mt-2 text-muted-foreground">
              Launch VIP is applied only on the first Steam sign-in. Later
              sign-ins do not grant it again.
            </p>
          </div>
        ) : isSlotsFull || (!isOfferOpen && !showRewardSuccess) ? (
          <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-border bg-card px-6 py-8 sm:px-8">
            <h2 className="text-xl font-semibold">Launch VIP is full</h2>
            <p className="mt-2 text-muted-foreground">
              All {maxWinners} spots have been claimed
              {session ? (
                <>
                  . You&apos;re signed in as{" "}
                  <strong>{session.personaName}</strong>
                </>
              ) : null}
              .{showPricingCta
                ? " You can get VIP access anytime, or join Discord for community updates."
                : " Join Discord for community updates."}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {showPricingCta ? (
                <a
                  href="/pricing"
                  className={cn(buttonVariants())}
                >
                  VIP access
                </a>
              ) : null}
              <a
                href={discordHref("offers_status")}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: showPricingCta ? "outline" : "default" }))}
              >
                <MessageCircle />
                Join Discord
              </a>
            </div>
          </div>
        ) : (
          <>
            {/* Progress */}
            <section className="mx-auto mt-14 max-w-3xl">
              <div className="mb-3 flex items-center justify-between gap-4">
                <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
                  Progress
                </h2>
                <p className="text-sm text-muted-foreground">
                  {stepsCompleted} of {totalSteps} step
                  {totalSteps === 1 ? "" : "s"} completed
                </p>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/5 ring-1 ring-border/60">
                <div
                  className="h-full rounded-full bg-red-500 transition-[width] duration-500 ease-out"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </section>

            {/* Step cards */}
            <section className="mx-auto mt-10 grid max-w-3xl gap-4 sm:gap-5">
              {/* Step 1 — Steam */}
              <article
                className={cn(
                  "rounded-2xl border p-6 transition-colors sm:p-7",
                  steamDone
                    ? "border-emerald-500/30 bg-emerald-500/[0.06]"
                    : "border-border/80 bg-card/80",
                )}
              >
                <div className="flex gap-4">
                  <StatusIcon done={steamDone} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                        Step 1
                      </p>
                      {steamDone ? (
                        <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                          Complete
                        </span>
                      ) : null}
                    </div>
                    <h3 className="mt-1 text-lg font-semibold tracking-tight">
                      {launchOfferSteps[0].title}
                    </h3>
                    {steamDone ? (
                      <p className="mt-2 flex items-center gap-2 text-sm font-medium text-emerald-400">
                        <Check className="size-4" />
                        {launchOfferSteps[0].successLabel}
                        {session ? (
                          <span className="font-normal text-muted-foreground">
                            · {session.personaName}
                          </span>
                        ) : null}
                      </p>
                    ) : (
                      <>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                          {requireDiscord
                            ? launchOfferSteps[0].description
                            : `Sign in with Steam to claim ${vipMonths} months of Launch VIP. Your Steam account links your player identity for VIP, stats, and loadouts.`}
                        </p>
                        <a
                          href="/api/auth/steam?returnTo=/offers"
                          className={cn(
                            buttonVariants({
                              size: "lg",
                              className: "mt-5 bg-red-500 hover:bg-red-500/90",
                            }),
                          )}
                        >
                          Continue with Steam
                        </a>
                      </>
                    )}
                  </div>
                </div>
              </article>

              {/* Step 2 — Discord (kept; shown only when required) */}
              {requireDiscord ? (
                <article
                  className={cn(
                    "rounded-2xl border p-6 transition-colors sm:p-7",
                    discordDone
                      ? "border-emerald-500/30 bg-emerald-500/[0.06]"
                      : "border-border/80 bg-card/80",
                  )}
                >
                  <div className="flex gap-4">
                    <StatusIcon done={discordDone} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                          Step 2
                        </p>
                        {discordDone ? (
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                            Complete
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-1 text-lg font-semibold tracking-tight">
                        {launchOfferSteps[1].title}
                      </h3>
                      {discordDone ? (
                        <p className="mt-2 flex items-center gap-2 text-sm font-medium text-emerald-400">
                          <Check className="size-4" />
                          {launchOfferSteps[1].successLabel}
                        </p>
                      ) : (
                        <>
                          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            {launchOfferSteps[1].description}
                          </p>
                          {userGiveaway?.kind === "not_in_guild" ? (
                            <p className="mt-3 text-sm text-amber-200/90">
                              Linked as{" "}
                              <strong>
                                {userGiveaway.discordUsername ??
                                  "your Discord account"}
                              </strong>
                              . Join the server, then verify below.
                            </p>
                          ) : null}
                          {steamDone ? (
                            <div className="mt-5 flex flex-wrap items-start gap-3">
                              <a
                                href={discordHref("offers_claim")}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={cn(
                                  buttonVariants({
                                    size: "lg",
                                    className:
                                      "bg-red-500 hover:bg-red-500/90",
                                  }),
                                )}
                              >
                                <MessageCircle />
                                Join Discord
                                <ExternalLink className="size-3.5 opacity-70" />
                              </a>
                              {userGiveaway?.kind === "not_in_guild" ? (
                                <DiscordVerifyButton size="lg" />
                              ) : discordReady ? (
                                <a
                                  href="/api/auth/discord?returnTo=/offers"
                                  className={cn(
                                    buttonVariants({
                                      variant: "outline",
                                      size: "lg",
                                    }),
                                  )}
                                >
                                  I&apos;ve already joined
                                </a>
                              ) : (
                                <p className="self-center text-sm text-muted-foreground">
                                  Discord linking is temporarily unavailable.
                                </p>
                              )}
                            </div>
                          ) : (
                            <p className="mt-4 text-sm text-muted-foreground">
                              Sign in with Steam first to continue.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              ) : null}
            </section>

            {/* Reward section */}
            <section className="mx-auto mt-10 max-w-3xl">
              {showRewardSuccess && userGiveaway?.kind === "active" ? (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] p-6 sm:p-8">
                  <h2 className="text-2xl font-semibold tracking-tight">
                    🎉 Launch VIP Activated
                  </h2>
                  <p className="mt-3 text-muted-foreground">
                    Your VIP privileges are now available on all WallBang servers.
                  </p>
                  <p className="mt-4 text-sm text-muted-foreground">
                    Entry <strong>#{userGiveaway.position}</strong> of{" "}
                    {maxWinners} · Active until{" "}
                    <strong>{formatExpiry(userGiveaway.expiresAt)}</strong>
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-border/80 bg-card/80 p-6 sm:p-8">
                  <div className="mb-4 flex items-center gap-2">
                    <Crown className="size-5 text-red-500" />
                    <h2 className="text-lg font-semibold tracking-tight">
                      Launch hosted server access
                    </h2>
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                    {requireDiscord
                      ? "After both requirements are completed, your Launch VIP is activated automatically."
                      : "After you sign in with Steam, your Launch VIP is activated automatically."}
                  </p>
                  <p className="mt-5 text-sm font-medium text-foreground">
                    What you receive:
                  </p>
                  <ul className="mt-3 space-y-2.5">
                    {launchOfferRewardBenefits.map((benefit) => (
                      <li
                        key={benefit}
                        className="flex items-start gap-3 text-sm text-muted-foreground"
                      >
                        <Check className="mt-0.5 size-4 shrink-0 text-red-500" />
                        <span>{benefit}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Primary CTA */}
            <section className="mx-auto mt-10 flex max-w-3xl flex-col items-center gap-3 sm:flex-row sm:justify-center">
              {!steamDone ? (
                <a
                  href="/api/auth/steam?returnTo=/offers"
                  className={cn(
                    buttonVariants({
                      size: "lg",
                      className:
                        "w-full bg-red-500 px-8 hover:bg-red-500/90 sm:w-auto",
                    }),
                  )}
                >
                  Continue with Steam
                </a>
              ) : showRewardSuccess ? (
                <Link
                  href={showProfile ? "/profile" : showVip ? "/vip" : "/"}
                  className={cn(
                    buttonVariants({
                      size: "lg",
                      className:
                        "w-full bg-red-500 px-8 hover:bg-red-500/90 sm:w-auto",
                    }),
                  )}
                >
                  {showProfile
                    ? "Go to Dashboard"
                    : showVip
                      ? "View VIP"
                      : "Back to home"}
                </Link>
              ) : requireDiscord ? (
                <>
                  <a
                    href={discordHref("offers_cta")}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      buttonVariants({
                        size: "lg",
                        className:
                          "w-full bg-red-500 px-8 hover:bg-red-500/90 sm:w-auto",
                      }),
                    )}
                  >
                    <MessageCircle />
                    Join Discord
                  </a>
                  {userGiveaway?.kind === "not_in_guild" ? (
                    <DiscordVerifyButton size="lg" className="w-full sm:w-auto" />
                  ) : discordReady ? (
                    <a
                      href="/api/auth/discord?returnTo=/offers"
                      className={cn(
                        buttonVariants({
                          variant: "outline",
                          size: "lg",
                          className: "w-full sm:w-auto",
                        }),
                      )}
                    >
                      I&apos;ve already joined
                    </a>
                  ) : null}
                </>
              ) : (
                <a
                  href="/api/auth/steam?returnTo=/offers"
                  className={cn(
                    buttonVariants({
                      size: "lg",
                      className:
                        "w-full bg-red-500 px-8 hover:bg-red-500/90 sm:w-auto",
                    }),
                  )}
                >
                  Continue with Steam
                </a>
              )}
            </section>
          </>
        )}
      </Container>
    </div>
  );
}
