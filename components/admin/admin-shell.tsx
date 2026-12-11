"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  ClipboardList,
  LayoutDashboard,
  Megaphone,
  Menu,
  Plus,
  Server,
  Settings,
  Tags,
  Target,
  Shield,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SteamAuthControls } from "@/components/auth/steam-auth-controls";
import { BrandLogo } from "@/components/shared/primitives";
import { filterNavItems, mainNav } from "@/config/navigation";
import { cn } from "@/lib/utils";
import type { AuthUser } from "@/types/auth";
import type { PermissionCode, RoleCode } from "@/types/permissions";

const ROLE_LABELS: Record<RoleCode, string> = {
  USER: "User",
  FOUNDING_MEMBER: "Founding Member",
  VIP: "VIP",
  MODERATOR: "Moderator",
  ADMIN: "Admin",
  OWNER: "Owner",
};

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  match: (path: string) => boolean;
  /** If set, nav item is shown only when the user has this permission. */
  permission?: PermissionCode;
  /** If set, nav item is shown only when the user holds one of these roles. */
  roles?: RoleCode[];
};

const NAV: NavItem[] = [
  {
    href: "/admin",
    label: "Overview",
    icon: LayoutDashboard,
    match: (path) => path === "/admin",
    permission: "admin_panel",
  },
  {
    href: "/admin/analytics",
    label: "Analytics",
    icon: BarChart3,
    match: (path) => path.startsWith("/admin/analytics"),
    permission: "admin_panel",
  },
  {
    href: "/admin/servers",
    label: "Servers",
    icon: Server,
    match: (path) => path.startsWith("/admin/servers"),
    permission: "admin_panel",
  },
  {
    href: "/admin/vip-bundles",
    label: "VIP & Subscriptions",
    icon: Tags,
    match: (path) => path.startsWith("/admin/vip-bundles"),
    permission: "manage_servers",
  },
  {
    href: "/admin/vip-promotions",
    label: "Promotional Offers",
    icon: Megaphone,
    match: (path) => path.startsWith("/admin/vip-promotions"),
    permission: "manage_servers",
  },
  {
    href: "/admin/players",
    label: "Players",
    icon: Users,
    match: (path) => path.startsWith("/admin/players"),
    permission: "manage_users",
  },
  {
    href: "/admin/sessions",
    label: "Sessions",
    icon: Activity,
    match: (path) => path.startsWith("/admin/sessions"),
    permission: "admin_panel",
  },
  {
    href: "/admin/revenue",
    label: "Revenue",
    icon: Wallet,
    match: (path) => path.startsWith("/admin/revenue"),
    permission: "admin_panel",
  },
  {
    href: "/admin/campaigns",
    label: "Campaigns",
    icon: Target,
    match: (path) => path.startsWith("/admin/campaigns"),
    roles: ["ADMIN", "OWNER"],
  },
  {
    href: "/admin/analytics#acquisition",
    label: "Marketing",
    icon: Megaphone,
    match: () => false,
    permission: "admin_panel",
  },
  {
    href: "/admin/moderation",
    label: "Moderation",
    icon: Shield,
    match: (path) => path.startsWith("/admin/moderation"),
    permission: "moderation_access",
  },
  {
    href: "/admin/audit",
    label: "Audit Log",
    icon: ClipboardList,
    match: (path) => path.startsWith("/admin/audit"),
    permission: "admin_panel",
  },
  {
    href: "/admin/settings",
    label: "Settings",
    icon: Settings,
    match: (path) => path.startsWith("/admin/settings"),
    permission: "admin_panel",
  },
  {
    href: "/admin/permissions",
    label: "Grant role",
    icon: Shield,
    match: (path) => path.startsWith("/admin/permissions"),
    permission: "manage_users",
  },
];

function pageMeta(pathname: string): { title: string; subtitle: string } {
  if (pathname.startsWith("/admin/campaigns")) {
    return { title: "Campaigns", subtitle: "YouTube promotion funnel" };
  }
  if (pathname.startsWith("/admin/moderation")) {
    return { title: "Moderation", subtitle: "Global bans and player reports" };
  }
  if (pathname.startsWith("/admin/analytics")) {
    return {
      title: "Analytics",
      subtitle: "Player activity, retention, servers & revenue",
    };
  }
  if (pathname.startsWith("/admin/revenue")) {
    return { title: "Revenue", subtitle: "VIP purchases & monetization" };
  }
  if (pathname.startsWith("/admin/servers")) {
    return { title: "Servers", subtitle: "Fleet registry" };
  }
  if (pathname.startsWith("/admin/vip-bundles")) {
    return { title: "VIP & Subscriptions", subtitle: "Plans & server bundles" };
  }
  if (pathname.startsWith("/admin/vip-promotions")) {
    return { title: "Promotional Offers", subtitle: "Scheduled VIP pricing" };
  }
  if (pathname.startsWith("/admin/players")) {
    return { title: "Players", subtitle: "Directory" };
  }
  if (pathname.startsWith("/admin/sessions")) {
    return { title: "Sessions", subtitle: "Connections" };
  }
  if (pathname.startsWith("/admin/permissions")) {
    return { title: "Permissions", subtitle: "Roles & access" };
  }
  if (pathname.startsWith("/admin/audit")) {
    return { title: "Audit Log", subtitle: "Change history" };
  }
  if (pathname.startsWith("/admin/settings")) {
    return { title: "Settings", subtitle: "Panel config" };
  }
  return { title: "Overview", subtitle: "Dashboard" };
}

type AdminShellProps = {
  user: AuthUser;
  displayRole: RoleCode;
  permissions: PermissionCode[];
  /** Active role codes (for role-gated nav items). */
  roles?: RoleCode[];
  children: React.ReactNode;
  healthLabel?: string;
  healthOk?: boolean;
  steamAuthEnabled?: boolean;
  showVip?: boolean;
  showLoadout?: boolean;
  showFeatures?: boolean;
  showPricing?: boolean;
  showProfile?: boolean;
  showSettings?: boolean;
};

export function AdminShell({
  user,
  displayRole,
  permissions,
  roles = [],
  children,
  healthLabel = "Checking systems…",
  healthOk = true,
  steamAuthEnabled = true,
  showVip = false,
  showLoadout = false,
  showFeatures = false,
  showPricing = true,
  showProfile = false,
  showSettings = false,
}: AdminShellProps) {
  const pathname = usePathname();
  const analyticsPage = pathname.startsWith("/admin/analytics");
  const [mobileOpen, setMobileOpen] = useState(false);
  const meta = pageMeta(pathname);
  const canManageServers = permissions.includes("manage_servers");
  const canAccessAdminPanel = permissions.includes("admin_panel");
  const siteNav = filterNavItems(mainNav, {
    vipPage: showVip,
    loadoutPage: showLoadout,
    featuresPage: showFeatures,
    pricingPage: showPricing,
  });

  const visibleNav = NAV.filter(
    (item) =>
      (!item.permission || permissions.includes(item.permission)) &&
      (!item.roles || item.roles.some((role) => roles.includes(role))),
  );

  function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <nav aria-label="Admin" className="flex flex-1 flex-col gap-1 px-3">
        <p className="text-muted-foreground mb-2 px-2 text-[10px] font-semibold tracking-[0.2em] uppercase">
          Admin
        </p>
        {visibleNav.map((item) => {
          const active = item.match(pathname);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? analyticsPage
                    ? "bg-primary/20 text-foreground shadow-[inset_2px_0_0_var(--primary)]"
                    : "bg-primary/15 text-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              )}
            >
              <span
                className={cn(
                  "h-5 w-0.5 rounded-full",
                  active ? "bg-primary" : "bg-transparent",
                )}
                aria-hidden
              />
              <Icon className="size-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    );
  }

  function UserChip() {
    return (
      <div className="border-sidebar-border flex items-center gap-3 border-t px-4 py-4">
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.avatarUrl}
            alt=""
            width={36}
            height={36}
            className="size-9 rounded-full"
          />
        ) : (
          <span className="bg-secondary flex size-9 items-center justify-center rounded-full text-xs">
            {user.personaName.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{user.personaName}</p>
          <span className="bg-primary/20 text-primary mt-0.5 inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
            {ROLE_LABELS[displayRole] ?? displayRole}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background flex min-h-screen">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "border-sidebar-border bg-sidebar sticky top-0 hidden h-screen shrink-0 flex-col overflow-y-auto border-r md:flex",
          analyticsPage ? "w-48" : "w-60",
        )}
      >
        <div className="flex items-center gap-2.5 px-5 py-5">
          <BrandLogo alt="" className="size-8" />
          <div className="min-w-0">
            <Link
              href={canAccessAdminPanel ? "/admin" : "/admin/moderation"}
              className="block truncate text-base font-semibold tracking-tight"
            >
              WallBang
            </Link>
            {analyticsPage ? (
              <span className="text-muted-foreground block truncate text-[10px]">
                CS2 Retake Servers
              </span>
            ) : null}
          </div>
        </div>
        <NavLinks />
        <UserChip />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="bg-sidebar relative flex h-full w-64 flex-col overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-4 py-4">
              <div className="flex items-center gap-2.5">
                <BrandLogo alt="" className="size-8" />
                <span className="text-base font-semibold">WallBang</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setMobileOpen(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
            <NavLinks onNavigate={() => setMobileOpen(false)} />
            <div className="border-sidebar-border border-t px-3 py-3">
              <p className="text-muted-foreground mb-2 px-2 text-[10px] font-semibold tracking-[0.2em] uppercase">
                Site
              </p>
              <Link
                href="/"
                onClick={() => setMobileOpen(false)}
                className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground block rounded-lg px-3 py-2 text-sm"
              >
                Home
              </Link>
              {siteNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground block rounded-lg px-3 py-2 text-sm"
                >
                  {item.title}
                </Link>
              ))}
            </div>
            <UserChip />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={cn(
            "border-border bg-background/90 sticky top-0 z-40 items-center gap-3 border-b px-4 backdrop-blur-md sm:px-6",
            analyticsPage ? "flex h-12 md:hidden" : "flex h-14",
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-4" />
            <span className="sr-only">Open menu</span>
          </Button>

          <div className={cn("min-w-0 shrink-0", analyticsPage && "md:hidden")}>
            <p className="truncate text-sm font-semibold">{meta.title}</p>
            <p className="text-muted-foreground truncate text-xs">{meta.subtitle}</p>
          </div>

          <nav
            aria-label="Site"
            className="ml-2 hidden min-w-0 flex-1 items-center gap-0.5 lg:flex"
          >
            <Link
              href="/"
              className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
            >
              Home
            </Link>
            {siteNav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
              >
                {item.title}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <span
              className={cn(
                "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs xl:inline-flex",
                healthOk
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-400",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  healthOk ? "bg-emerald-400" : "bg-amber-400",
                )}
              />
              {healthLabel}
            </span>

            {canManageServers ? (
              <Button
                render={<Link href="/admin/servers?new=1" />}
                size="sm"
                className="hidden sm:inline-flex"
              >
                <Plus className="size-3.5" data-icon="inline-start" />
                Add Server
              </Button>
            ) : null}

            <SteamAuthControls
              user={user}
              enabled={steamAuthEnabled}
              showAdmin
              showVip={showVip}
              showProfile={showProfile}
              showSettings={showSettings}
            />
          </div>
        </header>

        <main id="main-content" className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
