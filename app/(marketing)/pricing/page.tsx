import {
  ChevronRight,
  CreditCard,
  ExternalLink,
  Headset,
  MessageCircle,
  Server,
  Sparkles,
  Timer,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";

import { FaqSection } from "@/components/home/faq-section";
import { LiveServersProvider } from "@/components/servers/live-servers-provider";
import { Container } from "@/components/shared/primitives";
import { JsonLd } from "@/components/shared/json-ld";
import { buttonVariants } from "@/components/ui/button";
import { VipHero } from "@/components/vip/vip-hero";
import {
  VipShop,
  type VipShopRenewTarget,
} from "@/components/vip/vip-shop";
import { getVipShopCatalog } from "@/config/vip-plans";
import { siteConfig } from "@/config/site";
import { discordHref } from "@/lib/track";
import { hostedAccessPlanLabel } from "@/content/business";
import { pricingFaqs } from "@/content/pricing";
import { getSession } from "@/lib/auth/session";
import { isMongoConfigured } from "@/lib/mongo";
import { getUserVipMembership } from "@/lib/payments/entitlements";
import { isVipAccessType } from "@/lib/payments/quote";
import { listVipBundleDocs } from "@/lib/payments/bundles";
import { applyPromotionsToCatalog } from "@/lib/payments/promotions";
import { isPaymentConfigured, isPayuActive } from "@/lib/payments/provider";
import {
  isPricingPageEnabled,
  isVipCheckoutEnabled,
} from "@/lib/platform/feature-flags";
import { getGameServers } from "@/lib/servers/registry";
import { cn } from "@/lib/utils";
import { breadcrumbJsonLd, faqJsonLd, vipPricingJsonLd } from "@/seo/json-ld";
import { createPageMetadata } from "@/seo/metadata";

export const metadata = createPageMetadata({
  title: "Pricing",
  description:
    "Prepaid hosted server access for WallBang Counter-Strike 2 community servers in India. Pick a server, choose 1 / 3 / 6 months or 1 year, and pay once. No auto-renewal. We do not sell the game or in-game items.",
  path: "/pricing",
});

type PricingPageProps = {
  searchParams: Promise<{
    access?: string;
    serverId?: string;
    bundle?: string;
  }>;
};

const howItWorks = [
  {
    icon: Server,
    title: "Select servers",
    body: "Pick the WallBang community server(s) you want hosted access to.",
  },
  {
    icon: Timer,
    title: "Choose duration",
    body: "Pick 1M, 3M, 6M or 1Y that suits you.",
  },
  {
    icon: CreditCard,
    title: "Pay once",
    body: "Make a one-time payment. That's it.",
  },
  {
    icon: Sparkles,
    title: "Enjoy access",
    body: "Reserved access lasts for the term you paid. Renew anytime.",
  },
] as const;

function SteamMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.304 1.265.789.354 1.81.323 2.545-.24.741-.567.948-1.509.55-2.24-.395-.728-1.277-.997-2.083-.786-.263.07-.505.196-.715.366l1.52.628c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012h-.003zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.252 0-2.265-1.014-2.265-2.265z" />
    </svg>
  );
}

export default async function PricingPage({ searchParams }: PricingPageProps) {
  if (!(await isPricingPageEnabled())) {
    redirect("/");
  }

  const params = await searchParams;
  const servers = await getGameServers();
  const baseCatalog = getVipShopCatalog(servers, {
    bundles: await listVipBundleDocs(),
  });
  const catalog = await applyPromotionsToCatalog(baseCatalog);
  const session = await getSession();
  const purchasesEnabled = isPaymentConfigured();
  const paymentProvider = isPayuActive() ? "payu" : "razorpay";
  const checkoutEnabled = await isVipCheckoutEnabled();

  let lifetime = false;
  if (session && isMongoConfigured()) {
    const membership = await getUserVipMembership({
      userId: session.id,
      eligibleServers: servers.map((server) => ({
        id: server.id,
        shortName: server.shortName || server.name,
        name: server.name,
      })),
    });
    lifetime = membership.lifetime;
  }

  const accessParam = params.access;
  const renewTarget: VipShopRenewTarget | null =
    accessParam && isVipAccessType(accessParam)
      ? {
          accessType: accessParam,
          serverId: params.serverId ?? null,
          bundleId: params.bundle ?? null,
        }
      : params.serverId
        ? {
            accessType: "INDIVIDUAL_SERVER",
            serverId: params.serverId,
            bundleId: null,
          }
        : null;

  const defaultOffers = (catalog.servers[0]?.durationOptions ?? [])
    .filter((option) => option.amountPaise > 0)
    .map((option) => ({
      name: hostedAccessPlanLabel(option.name),
      pricePaise: option.amountPaise,
    }));

  return (
    <div>
      <JsonLd
        id="ld-pricing-breadcrumb"
        data={breadcrumbJsonLd([
          { name: "Home", path: "/" },
          { name: "Pricing", path: "/pricing" },
        ])}
      />
      <JsonLd id="ld-pricing-faq" data={faqJsonLd(pricingFaqs)} />
      {defaultOffers.length > 0 ? (
        <JsonLd id="ld-pricing-offers" data={vipPricingJsonLd(defaultOffers)} />
      ) : null}

      <VipHero />

      <div className="py-10 sm:py-12">
        <Container>
          {session ? (
            <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-5 py-4">
              <div className="flex items-center gap-3">
                {session.avatarUrl ? (
                  <Image
                    src={session.avatarUrl}
                    alt=""
                    width={32}
                    height={32}
                    className="size-8 rounded-full border border-border object-cover"
                    unoptimized
                  />
                ) : (
                  <SteamMark className="size-8 text-foreground" />
                )}
                <p className="text-sm text-muted-foreground">
                  Signed in as{" "}
                  <span className="font-medium text-foreground">
                    {session.personaName}
                  </span>
                  . VIP server access will be applied to this Steam account.
                </p>
              </div>
            </div>
          ) : (
            <div className="mb-8 flex flex-col gap-4 rounded-xl border border-border bg-card/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <SteamMark className="size-8 text-foreground" />
                <p className="text-sm">
                  <span className="font-semibold">Sign in with Steam</span>
                  <span className="text-muted-foreground">
                    {" "}
                    — Get VIP server access on the same Steam account you use in Counter-Strike 2.
                  </span>
                </p>
              </div>
              <a
                href="/api/auth/steam?returnTo=/pricing"
                className={cn(buttonVariants({ size: "lg" }), "h-11 shrink-0 gap-2")}
              >
                Continue with Steam
                <ExternalLink />
              </a>
            </div>
          )}

          <LiveServersProvider>
            {!checkoutEnabled ? (
              <div className="mb-6 rounded-xl border border-primary/25 bg-primary/5 px-5 py-4">
                <p className="font-semibold text-foreground">VIP Purchases via Discord</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  We&apos;re currently experiencing a high number of payment failures with Razorpay, so online payments are temporarily unavailable. We&apos;re working to restore them as soon as possible.
                  <br /><br />
                  In the meantime, you can still purchase VIP by creating a support ticket on our Discord server. Our team will help you complete your purchase and activate your VIP.
                </p>
              </div>
            ) : null}
            <VipShop
              catalog={catalog}
              loggedIn={Boolean(session)}
              purchasesEnabled={purchasesEnabled}
              paymentProvider={paymentProvider}
              checkoutEnabled={checkoutEnabled}
              discordVipTicketUrl={siteConfig.discordVipTicketUrl}
              hideBuy={lifetime}
              renewTarget={renewTarget}
            />
          </LiveServersProvider>

          <section className="mt-16">
            <h2 className="text-center text-lg font-semibold">How it works</h2>
            <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {howItWorks.map((step, index) => (
                <li key={step.title} className="relative text-center">
                  {index < howItWorks.length - 1 ? (
                    <ChevronRight
                      className="pointer-events-none absolute top-5 -right-3 hidden size-5 text-muted-foreground/40 lg:block"
                      aria-hidden
                    />
                  ) : null}
                  <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <step.icon className="size-5" />
                  </span>
                  <p className="mt-3 text-sm font-semibold">{step.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
          </section>

          <section className="mt-12 flex flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-card/60 px-6 py-6 sm:flex-row sm:items-center">
            <div>
              <p className="font-semibold">Need help?</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Join our Discord or contact support.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <a
                href={discordHref("pricing")}
                rel="noopener noreferrer"
                className={cn(buttonVariants({ size: "lg" }), "h-11")}
              >
                <MessageCircle />
                Join Discord
              </a>
              <Link
                href="/contact"
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" }),
                  "h-11",
                )}
              >
                <Headset />
                Contact Support
              </Link>
            </div>
          </section>
        </Container>
      </div>

      <FaqSection
        items={pricingFaqs}
        showViewAll
        title="Pricing questions"
        description="Prepaid terms, what you receive, and how checkout works."
      />
    </div>
  );
}
