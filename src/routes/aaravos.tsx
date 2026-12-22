import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ExternalLink, LogOut, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Logo } from "@/components/twitpic/icons";
import {
  ADMIN_TOKEN_STORE,
  AdminError,
  adminCall,
  creditsToDollars,
  money,
  type AdminCreator,
  type AdminStats,
  type FeedConfig,
  type Limits,
  type Weights,
  type VideoStat,
} from "@/lib/twitpic/admin";
import { compact } from "@/lib/twitpic/format";
import type { Range } from "@/lib/twitpic/types";

export const Route = createFileRoute("/aaravos")({
  head: () => ({
    meta: [{ title: "Admin — xvideo" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AdminPage,
});

const RANGES: { id: Range; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "24h", label: "24 hours" },
  { id: "3d", label: "3 days" },
  { id: "7d", label: "7 days" },
];

function AdminPage() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setToken(sessionStorage.getItem(ADMIN_TOKEN_STORE));
    setReady(true);
  }, []);
  const signIn = (t: string) => {
    sessionStorage.setItem(ADMIN_TOKEN_STORE, t);
    setToken(t);
  };
  const signOut = () => {
    sessionStorage.removeItem(ADMIN_TOKEN_STORE);
    setToken(null);
  };

  if (!ready) return null;
  if (!token) return <Gate onToken={signIn} />;
  return <Dashboard adminKey={token} onSignOut={signOut} onToken={signIn} />;
}

/** Sign in, or, while no admin account exists, create the one account. */
function Gate({ onToken }: { onToken: (t: string) => void }) {
  const status = useQuery({
    queryKey: ["admin-status"],
    queryFn: () => adminCall<{ exists: boolean }>(null, "admin_status"),
  });
  const setup = status.data?.exists === false;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (setup && password !== confirm) return setError("The passwords don't match.");
    setBusy(true);
    try {
      const r = await adminCall<{ token: string }>(null, setup ? "admin_setup" : "admin_login", {
        password,
        pin,
      });
      onToken(r.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sign in");
      if (err instanceof AdminError && err.status === 409) void status.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-secondary/40 px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-4 rounded-xl border bg-background p-6"
      >
        <Logo />
        {status.isPending ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : status.isError ? (
          <p className="text-destructive">{status.error.message}</p>
        ) : (
          <>
            <div>
              <h1 className="text-[20px] font-extrabold">
                {setup ? "Create the admin account" : "Admin center"}
              </h1>
              <p className="text-[14px] text-muted-foreground">
                {setup
                  ? "There's no admin yet. The account you create now is the only one, and nobody else can make another."
                  : "Sign in with your password and PIN."}
              </p>
            </div>
            <label className="block space-y-1 text-[14px] font-semibold">
              Password
              <Input
                type="password"
                autoComplete={setup ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11"
                required
              />
              {setup && (
                <span className="block text-[12px] font-normal text-muted-foreground">
                  At least 10 characters.
                </span>
              )}
            </label>
            {setup && (
              <label className="block space-y-1 text-[14px] font-semibold">
                Confirm password
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className="h-11"
                  required
                />
              </label>
            )}
            <label className="block space-y-1 text-[14px] font-semibold">
              PIN
              <Input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]*"
                maxLength={8}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                className="h-11 tracking-[0.3em]"
                required
              />
              {setup && (
                <span className="block text-[12px] font-normal text-muted-foreground">
                  4 to 8 digits.
                </span>
              )}
            </label>
            {error && <p className="text-[14px] text-destructive">{error}</p>}
            <Button type="submit" className="h-11 w-full" disabled={busy}>
              {busy ? "Please wait…" : setup ? "Create account" : "Sign in"}
            </Button>
          </>
        )}
      </form>
    </div>
  );
}

function Dashboard({
  adminKey,
  onSignOut,
  onToken,
}: {
  adminKey: string;
  onSignOut: () => void;
  onToken: (t: string) => void;
}) {
  const [days, setDays] = useState(7);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin", days],
    queryFn: () => adminCall<AdminStats>(adminKey, "admin_stats", { days }),
    refetchInterval: 60_000,
    retry: (n, e) => !(e instanceof AdminError && e.status === 401) && n < 2,
  });
  useEffect(() => {
    if (q.error instanceof AdminError && q.error.status === 401) onSignOut();
  }, [q.error, onSignOut]);
  const reload = () => qc.invalidateQueries({ queryKey: ["admin"] });

  return (
    <div className="min-h-dvh bg-secondary/40">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2">
          <div className="flex min-h-11 items-center gap-3">
            <Link to="/" aria-label="xvideo home" className="flex min-h-11 items-center">
              <Logo />
            </Link>
            <span className="rounded bg-foreground px-2 py-0.5 text-[12px] font-bold text-background">
              ADMIN
            </span>
          </div>
          <div className="flex items-center gap-1 sm:order-last">
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Reload"
              onClick={reload}
            >
              <RefreshCw className={`size-[18px] ${q.isFetching ? "animate-spin" : ""}`} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Sign out"
              onClick={() => {
                adminCall(adminKey, "admin_logout").catch(() => {});
                onSignOut();
              }}
            >
              <LogOut className="size-[18px]" />
            </Button>
          </div>
          <div
            role="group"
            aria-label="Period"
            className="grid w-full grid-cols-4 gap-1 rounded-xl bg-secondary p-1 sm:ml-auto sm:w-auto"
          >
            {PERIODS.map(([n, label]) => (
              <button
                key={n}
                type="button"
                aria-pressed={days === n}
                onClick={() => setDays(n)}
                className={`h-9 rounded-lg px-3 text-[14px] transition-colors ${
                  days === n
                    ? "bg-background font-bold text-foreground"
                    : "font-semibold text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto min-w-0 max-w-6xl space-y-6 px-4 py-4 sm:py-6">
        {q.isPending ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : q.isError ? (
          <p className="text-destructive">{q.error.message}</p>
        ) : (
          <>
            <Overview data={q.data} />
            <Tabs defaultValue="usage">
              <TabsList className="-mx-4 flex h-auto w-[calc(100%+2rem)] justify-start gap-1.5 overflow-x-auto bg-transparent px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:bg-muted sm:p-1">
                <TabsTrigger value="usage" className={tab}>
                  Usage
                </TabsTrigger>
                <TabsTrigger value="videos" className={tab}>
                  Videos
                </TabsTrigger>
                <TabsTrigger value="searches" className={tab}>
                  Searches
                </TabsTrigger>
                <TabsTrigger value="money" className={tab}>
                  Coins & sales
                </TabsTrigger>
                <TabsTrigger value="rankings" className={tab}>
                  Rankings
                </TabsTrigger>
                <TabsTrigger value="creators" className={tab}>
                  Creators
                </TabsTrigger>
                <TabsTrigger value="limits" className={tab}>
                  Limits
                </TabsTrigger>
                <TabsTrigger value="account" className={tab}>
                  Account
                </TabsTrigger>
              </TabsList>
              <TabsContent value="usage">
                <DailyTable data={q.data} />
              </TabsContent>
              <TabsContent value="videos" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <VideoList
                  title="Most watched on xvideo"
                  videos={q.data.stats.top_viewed}
                  metric={(v) => `${compact(v.views ?? 0)} views`}
                  empty="No views recorded in this period yet."
                />
                <VideoList
                  title="Most engagement"
                  videos={q.data.stats.top_engagement}
                  metric={(v) => `${compact(v.engagement ?? 0)} engagement`}
                  empty="No videos posted in this period."
                />
                <VideoList
                  title="Most votes"
                  videos={q.data.stats.top_voted}
                  metric={(v) => `${v.votes ?? 0} votes`}
                  empty="No votes yet."
                />
              </TabsContent>
              <TabsContent value="searches">
                <SearchTable data={q.data} />
              </TabsContent>
              <TabsContent value="money">
                <Money data={q.data} adminKey={adminKey} />
              </TabsContent>
              <TabsContent value="rankings">
                <Rankings data={q.data} adminKey={adminKey} onDone={reload} />
              </TabsContent>
              <TabsContent value="account">
                <Account adminKey={adminKey} onToken={onToken} />
              </TabsContent>
              <TabsContent value="creators">
                <Creators adminKey={adminKey} />
              </TabsContent>
              <TabsContent value="limits">
                <LimitsForm data={q.data} adminKey={adminKey} onSaved={reload} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>
    </div>
  );
}

function Card({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-xl border bg-background p-4 ${className}`}>
      {title && <h2 className="mb-3 text-[16px] font-extrabold">{title}</h2>}
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-background p-3 sm:p-4">
      <div className="text-[12px] font-semibold text-muted-foreground sm:text-[13px]">{label}</div>
      <div className="mt-1 text-[20px] font-extrabold tabular-nums [overflow-wrap:anywhere] sm:text-[24px]">
        {value}
      </div>
      {sub && <div className="text-[12px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function sum<T>(rows: T[], f: (r: T) => number) {
  return rows.reduce((n, r) => n + Number(f(r) || 0), 0);
}

function Overview({ data }: { data: AdminStats }) {
  const d = data.stats.daily;
  const period = data.stats.days === 1 ? "today" : `last ${data.stats.days} days`;
  const cap = data.limits.dailyCreditCap;
  const pct = cap ? Math.min(100, Math.round((data.creditsToday / cap) * 100)) : 100;
  return (
    <div className="space-y-3">
      {data.limits.paused && (
        <div className="rounded-xl border border-destructive bg-destructive/10 p-3 text-[14px] font-semibold text-destructive">
          X requests are paused. The site serves what it already has; searches and refreshes are
          off.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="GetXAPI credits today"
          value={`${compact(data.creditsToday)} / ${compact(cap)}`}
          sub={`${pct}% of the daily cap · ${creditsToDollars(data.creditsToday)}`}
        />
        <Stat
          label="Free searches left today"
          value={`${data.freeSearchesLeft} / ${data.limits.freeSearchesPerDay}`}
          sub="Shared by everyone"
        />
        <Stat
          label={`Visitors, ${period}`}
          value={compact(data.stats.totals.visitors)}
          sub={`${compact(sum(d, (r) => r.views))} video views`}
        />
        <Stat
          label={`Revenue, ${period}`}
          value={money(sum(d, (r) => r.revenue_cents))}
          sub={`${money(data.stats.totals.revenue_cents)} all time`}
        />
        <Stat
          label={`Searches, ${period}`}
          value={compact(sum(d, (r) => r.searches))}
          sub={`${compact(sum(d, (r) => r.free_searches))} free`}
        />
        <Stat label={`Paid refreshes, ${period}`} value={compact(sum(d, (r) => r.refreshes))} />
        <Stat
          label={`Credits spent, ${period}`}
          value={compact(sum(d, (r) => r.credits))}
          sub={creditsToDollars(sum(d, (r) => r.credits))}
        />
        <Stat
          label="Coins held by users"
          value={compact(data.stats.totals.coins_outstanding)}
          sub={`${data.stats.totals.wallets} wallets`}
        />
      </div>
      <p className="text-[12px] text-muted-foreground">
        Days are UTC. Payments:{" "}
        {data.payments ? `Stripe (${data.stripeMode ?? "unknown"} mode)` : "Stripe key not set"}.
      </p>
    </div>
  );
}

const PERIODS = [
  [1, "Today"],
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
] as const;

/** Tabs: one scrolling row of pills on phones, the usual segmented bar on wider screens. */
const tab =
  "h-10 shrink-0 rounded-full border px-4 text-[14px] data-[state=active]:border-transparent data-[state=active]:bg-foreground data-[state=active]:text-background sm:h-9 sm:rounded-md sm:border-0 sm:data-[state=active]:bg-background sm:data-[state=active]:text-foreground";

const th =
  "whitespace-nowrap px-3 py-2 text-left text-[12px] font-semibold uppercase tracking-wide text-muted-foreground";
const td = "whitespace-nowrap px-3 py-2 tabular-nums";

function DailyTable({ data }: { data: AdminStats }) {
  return (
    <Card title="Day by day">
      <div className="overflow-x-auto">
        <table className="w-full text-[14px]">
          <thead className="border-b">
            <tr>
              {[
                "Day",
                "Visitors",
                "Views",
                "Searches",
                "Free",
                "Refreshes",
                "Coins spent",
                "Coins sold",
                "Revenue",
                "Credits",
              ].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.stats.daily.map((r) => (
              <tr key={r.day}>
                <td className={`${td} font-semibold`}>{r.day}</td>
                <td className={td}>{r.visitors}</td>
                <td className={td}>{r.views}</td>
                <td className={td}>{r.searches}</td>
                <td className={td}>{r.free_searches}</td>
                <td className={td}>{r.refreshes}</td>
                <td className={td}>{r.coins_spent}</td>
                <td className={td}>{r.coins_sold}</td>
                <td className={td}>{money(r.revenue_cents)}</td>
                <td className={td}>
                  {compact(r.credits)}
                  <span className="text-muted-foreground"> · {creditsToDollars(r.credits)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function VideoList({
  title,
  videos,
  metric,
  empty,
}: {
  title: string;
  videos: VideoStat[];
  metric: (v: VideoStat) => string;
  empty: string;
}) {
  return (
    <Card title={title}>
      {!videos.length ? (
        <p className="text-[14px] text-muted-foreground">{empty}</p>
      ) : (
        <ol className="space-y-3">
          {videos.map((v, i) => (
            <li key={v.tweet_id} className="flex gap-3">
              <span className="w-5 shrink-0 pt-1 text-right text-[13px] font-bold text-muted-foreground">
                {i + 1}
              </span>
              {v.poster_url ? (
                <img
                  src={v.poster_url}
                  alt=""
                  className="size-14 shrink-0 rounded-md object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="size-14 shrink-0 rounded-md bg-secondary" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[13px] font-semibold">
                  @{v.author_handle}
                  <a
                    href={v.tweet_url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open on X"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>
                <p className="line-clamp-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                  {v.text || "No caption"}
                </p>
                <p className="text-[12px] font-semibold">
                  {metric(v)} · {compact(v.like_count)} likes
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function SearchTable({ data }: { data: AdminStats }) {
  const rows = data.stats.top_searches;
  return (
    <Card title="Top searches">
      {!rows.length ? (
        <p className="text-[14px] text-muted-foreground">No searches in this period yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead className="border-b">
              <tr>
                <th className={th}>Search</th>
                <th className={th}>Times</th>
                <th className={th}>Free</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.query}>
                  <td className="max-w-[16rem] px-3 py-2 font-semibold [overflow-wrap:anywhere]">
                    {r.query}
                  </td>
                  <td className={td}>{r.searches}</td>
                  <td className={td}>{r.free}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * Creator pages: add an X account (it gets a profile page, its videos now and in every daily
 * harvest) or take one off the site (page, videos and future imports), and undo either.
 */
function Creators({ adminKey }: { adminKey: string }) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["admin-creators"],
    queryFn: () => adminCall<{ creators: AdminCreator[] }>(adminKey, "admin_creators"),
  });
  const [handle, setHandle] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(action: string, h: string) {
    setBusy(action + h);
    setMsg(null);
    try {
      const r = await adminCall<{
        creators?: AdminCreator[];
        creator?: { handle: string; name: string };
        videos?: number;
      }>(adminKey, action, { handle: h });
      if (r.creator) {
        setMsg(
          `Added @${r.creator.handle}: ${r.videos ?? 0} new videos now, more in each daily harvest.`,
        );
        setHandle("");
      } else if (action === "admin_creator_remove") {
        setMsg(`@${h.replace(/^@/, "")} is off the site: no page, no videos.`);
        setHandle("");
      } else {
        setMsg(`@${h.replace(/^@/, "")} is back on the site.`);
      }
      await qc.invalidateQueries({ queryKey: ["admin-creators"] });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "That didn't work");
    } finally {
      setBusy(null);
    }
  }

  const creators = list.data?.creators ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Add or remove a creator">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run("admin_creator_add", handle);
          }}
          className="space-y-3"
        >
          <label className="block space-y-1 text-[13px] font-semibold">
            X handle
            <Input
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="@handle"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <Button type="submit" disabled={!!busy || !handle.trim()}>
              {busy === "admin_creator_add" + handle ? "Adding…" : "Add creator"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!!busy || !handle.trim()}
              onClick={() => void run("admin_creator_remove", handle)}
            >
              Remove page
            </Button>
          </div>
          {msg && <p className="text-[13px]">{msg}</p>}
          <p className="text-[12px] leading-5 text-muted-foreground">
            Adding reads the account&apos;s profile and newest posts now (2 GetXAPI calls) and
            includes it in every daily harvest. Its page is indexed once it has 5 safe videos with
            300+ likes. Removing takes its page and all its videos off the site and stops new ones;
            Restore undoes it.
          </p>
        </form>
      </Card>
      <Card title="Your creators" className="lg:col-span-2">
        {list.isPending ? (
          <p className="text-[14px] text-muted-foreground">Loading…</p>
        ) : list.isError ? (
          <p className="text-[14px] text-destructive">{list.error.message}</p>
        ) : !creators.length ? (
          <p className="text-[14px] text-muted-foreground">
            No creators added or removed yet. Creators found by the daily harvest get pages on their
            own.
          </p>
        ) : (
          <ul className="divide-y">
            {creators.map((c) => (
              <li key={c.screen_name} className="flex items-center gap-3 py-2">
                {c.avatar ? (
                  <img
                    src={c.avatar}
                    alt=""
                    className="size-9 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="size-9 shrink-0 rounded-full bg-secondary" />
                )}
                <div className="min-w-0 flex-1 text-[14px]">
                  <p className="truncate font-semibold">
                    {c.name || c.screen_name}{" "}
                    <span className="font-normal text-muted-foreground">@{c.screen_name}</span>
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {c.removed
                      ? "Removed"
                      : c.unavailable
                        ? "Account gone or suspended"
                        : `${compact(c.followers)} followers · added`}
                    {c.added_at ? ` ${new Date(c.added_at).toLocaleDateString()}` : ""}
                  </p>
                </div>
                {c.removed ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() => void run("admin_creator_restore", c.screen_name)}
                  >
                    Restore
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="ghost" asChild>
                      <Link to="/creator/$handle" params={{ handle: c.screen_name }}>
                        Page
                      </Link>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!busy}
                      onClick={() => void run("admin_creator_remove", c.screen_name)}
                    >
                      Remove
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Money({ data, adminKey }: { data: AdminStats; adminKey: string }) {
  const [device, setDevice] = useState("");
  const [coins, setCoins] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function grant(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminCall<{ balance: number }>(adminKey, "admin_grant", {
        device,
        coins: Number(coins),
      });
      setMsg(`Done. That device now has ${r.balance} coins.`);
      setCoins("");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't change coins");
    } finally {
      setBusy(false);
    }
  }

  const t = data.stats.totals;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Recent purchases" className="lg:col-span-2">
        {!data.stats.purchases.length ? (
          <p className="text-[14px] text-muted-foreground">No purchases yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px]">
              <thead className="border-b">
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>Coins</th>
                  <th className={th}>Paid</th>
                  <th className={th}>Device</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.stats.purchases.map((p) => (
                  <tr key={p.created_at + p.device_id}>
                    <td className={td}>{new Date(p.created_at).toLocaleString()}</td>
                    <td className={td}>{p.coins}</td>
                    <td className={td}>{p.cents == null ? "—" : money(p.cents)}</td>
                    <td className="px-3 py-2 font-mono text-[12px]">
                      <button
                        type="button"
                        className="hover:underline"
                        onClick={() => setDevice(p.device_id)}
                      >
                        {p.device_id}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[13px] text-muted-foreground">
          {t.purchases} purchases · {money(t.revenue_cents)} all time. Refunds are handled in your
          Stripe dashboard.
        </p>
      </Card>
      <Card title="Give or remove coins">
        <form onSubmit={grant} className="space-y-3">
          <label className="block space-y-1 text-[13px] font-semibold">
            Device id
            <Input
              value={device}
              onChange={(e) => setDevice(e.target.value)}
              placeholder="Click one in the purchases list"
              className="font-mono text-[12px]"
            />
          </label>
          <label className="block space-y-1 text-[13px] font-semibold">
            Coins (negative removes)
            <Input
              type="number"
              inputMode="numeric"
              value={coins}
              onChange={(e) => setCoins(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy || !device || !coins} className="w-full">
            {busy ? "Saving…" : "Apply"}
          </Button>
          {msg && <p className="text-[13px]">{msg}</p>}
        </form>
      </Card>
    </div>
  );
}

function Rankings({
  data,
  adminKey,
  onDone,
}: {
  data: AdminStats;
  adminKey: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState<Range | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const byKey = new Map(data.stats.fetches.map((f) => [f.fetch_key, f]));

  async function refresh(range: Range) {
    setBusy(range);
    setMsg(null);
    try {
      const r = await adminCall<{ videos: number }>(adminKey, "admin_refresh", { range });
      setMsg(`${range} refreshed: ${r.videos} videos.`);
      onDone();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Rankings">
      <p className="mb-3 text-[14px] text-muted-foreground">
        Each ranking pulls from X on its own schedule (set under Limits). A refresh here is free for
        you but uses GetXAPI credits (about {compact(100)} per page) and still counts toward the
        daily cap.
      </p>
      <div className="divide-y">
        {RANGES.map(({ id, label }) => {
          const f = byKey.get(`range:${id}`);
          const lim = data.limits.ranges[id];
          return (
            <div key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <div className="font-bold">{label}</div>
                <div className="text-[13px] text-muted-foreground">
                  {f
                    ? `${f.videos} videos · pulled ${new Date(f.fetched_at).toLocaleString()}`
                    : "Never pulled"}
                  {" · "}every {formatMinutes(lim.refreshMin)} · {lim.pages} pages ·{" "}
                  {compact(lim.minFaves)}+ likes
                </div>
                {f?.error && (
                  <div className="text-[13px] text-destructive">Last error: {f.error}</div>
                )}
              </div>
              <Button variant="outline" disabled={busy !== null} onClick={() => refresh(id)}>
                <RefreshCw className={`size-4 ${busy === id ? "animate-spin" : ""}`} />
                Refresh now
              </Button>
            </div>
          );
        })}
      </div>
      {msg && <p className="mt-2 text-[14px]">{msg}</p>}
    </Card>
  );
}

function formatMinutes(m: number) {
  if (m % 1440 === 0) return m === 1440 ? "day" : `${m / 1440} days`;
  if (m % 60 === 0) return m === 60 ? "hour" : `${m / 60} hours`;
  return `${m} min`;
}

function NumberField({
  label,
  help,
  value,
  onChange,
  suffix,
  decimal,
}: {
  label: string;
  help?: string;
  value: number;
  onChange: (n: number) => void;
  suffix?: string;
  decimal?: boolean;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[14px] font-semibold">{label}</span>
      <div className="flex items-center gap-2">
        <Input
          type="number"
          inputMode={decimal ? "decimal" : "numeric"}
          step={decimal ? "any" : undefined}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
          className="h-10 max-w-40 tabular-nums"
        />
        {suffix && <span className="text-[13px] text-muted-foreground">{suffix}</span>}
      </div>
      {help && <span className="block text-[12px] text-muted-foreground">{help}</span>}
    </label>
  );
}

const WEIGHTS: { id: keyof Weights; label: string }[] = [
  { id: "likes", label: "Like" },
  { id: "retweets", label: "Repost" },
  { id: "replies", label: "Reply" },
  { id: "quotes", label: "Quote" },
  { id: "bookmarks", label: "Bookmark" },
  { id: "views", label: "View" },
  { id: "votes", label: "xvideo vote" },
];

function ListField({
  label,
  help,
  value,
  onChange,
}: {
  label: string;
  help: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <label className="block space-y-1">
      <span className="text-[14px] font-semibold">{label}</span>
      <textarea
        value={text}
        rows={5}
        onChange={(e) => {
          setText(e.target.value);
          onChange(
            e.target.value
              .split(/\n|,/)
              .map((w) => w.trim().replace(/^@/, "").toLowerCase())
              .filter(Boolean),
          );
        }}
        className="w-full rounded-md border bg-background px-3 py-2 text-[14px]"
      />
      <span className="block text-[12px] text-muted-foreground">{help}</span>
    </label>
  );
}

function LimitsForm({
  data,
  adminKey,
  onSaved,
}: {
  data: AdminStats;
  adminKey: string;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Limits>(data.limits);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(data.limits);
  const set = <K extends keyof Limits>(k: K, v: Limits[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setRange = (r: Range, k: keyof Limits["ranges"][Range], v: number) =>
    setForm((f) => ({ ...f, ranges: { ...f.ranges, [r]: { ...f.ranges[r], [k]: v } } }));
  const setFeed = <K extends keyof FeedConfig>(k: K, v: FeedConfig[K]) =>
    setForm((f) => ({ ...f, feed: { ...f.feed, [k]: v } }));
  const setWeight = (k: keyof Weights, v: number) =>
    setForm((f) => ({ ...f, feed: { ...f.feed, weights: { ...f.feed.weights, [k]: v } } }));
  // Re-mounts the word lists when the form is reset from outside them.
  const [listKey, setListKey] = useState(0);
  const setPack = (i: number, k: "coins" | "cents" | "id", v: string | number) =>
    setForm((f) => ({ ...f, packs: f.packs.map((p, j) => (j === i ? { ...p, [k]: v } : p)) }));

  // Daily credits if every ranking refreshes on schedule (about 300 credits a page).
  const scheduled = RANGES.reduce(
    (n, { id }) => n + (1440 / form.ranges[id].refreshMin) * form.ranges[id].pages * 300,
    0,
  );

  async function save(limits: Limits) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminCall<{ limits: Limits }>(adminKey, "admin_limits", { limits });
      setForm(r.limits);
      setListKey((k) => k + 1);
      setMsg("Saved. The site and apps use the new limits within a minute.");
      onSaved();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="font-bold">Pause all X requests</div>
            <div className="text-[13px] text-muted-foreground">
              Emergency stop: no GetXAPI calls at all. The site keeps showing what it has.
            </div>
          </div>
          <Switch
            checked={form.paused}
            onCheckedChange={(v) => set("paused", v)}
            aria-label="Pause all X requests"
          />
        </div>
      </Card>

      <Card title="Spending">
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            label="Daily credit cap"
            value={form.dailyCreditCap}
            onChange={(n) => set("dailyCreditCap", n)}
            suffix={
              Number.isFinite(form.dailyCreditCap)
                ? `credits ≈ ${creditsToDollars(form.dailyCreditCap)}/day`
                : "credits"
            }
            help="Nothing calls GetXAPI once today's spend reaches this. $1 = 100,000 credits (a call is 100)."
          />
          <NumberField
            label="Search cache"
            value={form.searchCacheMin}
            onChange={(n) => set("searchCacheMin", n)}
            suffix="minutes"
            help="Repeat searches within this time reuse results and cost no credits."
          />
          <NumberField
            label="Search depth"
            value={form.searchPages ?? 10}
            onChange={(n) => set("searchPages", n)}
            suffix="pages"
            help="Pages of X results per search, about 20 posts each. More pages find more videos but use more credits."
          />
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          Scheduled ranking pulls use about {compact(Math.round(scheduled))} credits a day (
          {creditsToDollars(scheduled)}), before searches and paid refreshes.
        </p>
      </Card>

      <Card title="Searches and refreshes">
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            label="Free searches per day"
            value={form.freeSearchesPerDay}
            onChange={(n) => set("freeSearchesPerDay", n)}
            help="Shared by everyone, resets at midnight UTC. 0 = every search costs coins."
          />
          <NumberField
            label="Search cost"
            value={form.searchCost}
            onChange={(n) => set("searchCost", n)}
            suffix="coins"
            help="After the free searches run out. 0 = searches are always free."
          />
          <NumberField
            label="Refresh cost"
            value={form.refreshCost}
            onChange={(n) => set("refreshCost", n)}
            suffix="coins"
            help="For the visible “refresh now” button. 0 = free."
          />
          <NumberField
            label="Free refreshes"
            value={form.freeRefreshesPerDay ?? 3}
            onChange={(n) => set("freeRefreshesPerDay", n)}
            suffix="per day"
            help="Each device's refreshes before one costs coins. Resets at midnight UTC."
          />
          <NumberField
            label="People filter unlock"
            value={form.peopleFilterCost ?? 1000}
            onChange={(n) => set("peopleFilterCost", n)}
            suffix="coins"
            help="One-time price to show only women or only men. 0 = free for everyone."
          />
          <NumberField
            label="Refresh cooldown"
            value={form.refreshCooldownMin}
            onChange={(n) => set("refreshCooldownMin", n)}
            suffix="minutes"
            help="Nobody can refresh the same ranking again for this long."
          />
        </div>
      </Card>

      <Card title="Rankings">
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead className="border-b">
              <tr>
                <th className={th}>Ranking</th>
                <th className={th}>Auto refresh every (min)</th>
                <th className={th}>Pages per pull</th>
                <th className={th}>Min likes</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {RANGES.map(({ id, label }) => (
                <tr key={id}>
                  <td className="px-3 py-2 font-semibold">{label}</td>
                  {(["refreshMin", "pages", "minFaves"] as const).map((k) => (
                    <td key={k} className="px-3 py-2">
                      <Input
                        type="number"
                        aria-label={`${label} ${k}`}
                        value={Number.isFinite(form.ranges[id][k]) ? form.ranges[id][k] : ""}
                        onChange={(e) =>
                          setRange(id, k, e.target.value === "" ? NaN : Number(e.target.value))
                        }
                        className="h-9 w-28 tabular-nums"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          1440 minutes = once a day. A page is about 20 videos and 300 credits.
        </p>
      </Card>

      <Card title="Feed curation">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-semibold">Show each video once</div>
              <div className="text-[13px] text-muted-foreground">
                Hides re-shares of the same video and re-uploads of the same file, keeping the copy
                with the most engagement. Applies to rankings and searches.
              </div>
            </div>
            <Switch
              checked={form.feed.dedupe}
              onCheckedChange={(v) => setFeed("dedupe", v)}
              aria-label="Show each video once"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <NumberField
              label="Max videos per account"
              value={form.feed.maxPerAuthor}
              onChange={(n) => setFeed("maxPerAuthor", n)}
              help="In any one ranking. 0 = no limit."
            />
            <NumberField
              label="Max videos per hashtag"
              value={form.feed.maxPerTopic}
              onChange={(n) => setFeed("maxPerTopic", n)}
              help="Stops one event's fan clips filling a ranking. 0 = no limit."
            />
            <NumberField
              label="Shortest video"
              value={form.feed.minDurationSec}
              onChange={(n) => setFeed("minDurationSec", n)}
              suffix="seconds"
              help="0 = no limit."
            />
            <NumberField
              label="Longest video"
              value={form.feed.maxDurationSec}
              onChange={(n) => setFeed("maxDurationSec", n)}
              suffix="seconds"
              help="0 = no limit."
            />
          </div>

          <div>
            <div className="font-semibold">Variety (Trending sort)</div>
            <p className="mb-3 text-[13px] text-muted-foreground">
              Like X’s own feed: an account’s 2nd video keeps “decay” of its score, the 3rd decay²,
              and so on, never below “floor”. The same goes for videos sharing a hashtag, so one
              show or fandom can’t fill the page. 1 = off; lower = more variety. X uses 0.5 and 0.25
              for accounts.
            </p>
            <div className="grid gap-4 sm:grid-cols-4">
              <NumberField
                decimal
                label="Account decay"
                value={form.feed.authorDecay}
                onChange={(n) => setFeed("authorDecay", n)}
              />
              <NumberField
                decimal
                label="Account floor"
                value={form.feed.authorFloor}
                onChange={(n) => setFeed("authorFloor", n)}
              />
              <NumberField
                decimal
                label="Hashtag decay"
                value={form.feed.topicDecay}
                onChange={(n) => setFeed("topicDecay", n)}
              />
              <NumberField
                decimal
                label="Hashtag floor"
                value={form.feed.topicFloor}
                onChange={(n) => setFeed("topicFloor", n)}
              />
            </div>
          </div>

          <div>
            <div className="font-semibold">Trending score</div>
            <p className="mb-3 text-[13px] text-muted-foreground">
              Points per interaction, divided by (hours old + 2)^freshness. Higher freshness favours
              new posts; 0 ignores age.
            </p>
            <div className="grid gap-4 sm:grid-cols-4">
              {WEIGHTS.map(({ id, label }) => (
                <NumberField
                  key={id}
                  decimal
                  label={label}
                  value={form.feed.weights[id]}
                  onChange={(n) => setWeight(id, n)}
                />
              ))}
              <NumberField
                decimal
                label="Freshness"
                value={form.feed.gravity}
                onChange={(n) => setFeed("gravity", n)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <ListField
              key={`w${listKey}`}
              label="Blocked words and hashtags"
              help="One per line. Left out of every X search, so they cost no credits, and hidden from what’s already stored."
              value={form.feed.blockedWords}
              onChange={(v) => setFeed("blockedWords", v)}
            />
            <ListField
              key={`h${listKey}`}
              label="Blocked accounts"
              help="X handles, one per line. Left out of every search too."
              value={form.feed.blockedHandles}
              onChange={(v) => setFeed("blockedHandles", v)}
            />
          </div>
        </div>
      </Card>

      <Card title="Coin packs (Stripe)">
        <div className="space-y-2">
          {form.packs.map((p, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-[12px] font-semibold">
                Name
                <Input
                  value={p.id}
                  onChange={(e) => setPack(i, "id", e.target.value)}
                  className="h-9 w-28"
                />
              </label>
              <label className="space-y-1 text-[12px] font-semibold">
                Coins
                <Input
                  type="number"
                  value={Number.isFinite(p.coins) ? p.coins : ""}
                  onChange={(e) => setPack(i, "coins", Number(e.target.value))}
                  className="h-9 w-28"
                />
              </label>
              <label className="space-y-1 text-[12px] font-semibold">
                Price (USD)
                <Input
                  type="number"
                  step="0.01"
                  value={Number.isFinite(p.cents) ? p.cents / 100 : ""}
                  onChange={(e) => setPack(i, "cents", Math.round(Number(e.target.value) * 100))}
                  className="h-9 w-28"
                />
              </label>
              <Button
                variant="ghost"
                disabled={form.packs.length <= 1}
                onClick={() =>
                  set(
                    "packs",
                    form.packs.filter((_, j) => j !== i),
                  )
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {form.packs.length < 6 && (
            <Button
              variant="outline"
              onClick={() =>
                set("packs", [
                  ...form.packs,
                  { id: `pack${form.packs.length + 1}`, coins: 100, cents: 199 },
                ])
              }
            >
              Add pack
            </Button>
          )}
          <p className="text-[12px] text-muted-foreground">
            Minimum price $0.50. Names: lowercase letters, numbers, - or _.
          </p>
        </div>
      </Card>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-xl border bg-background p-3">
        <Button disabled={busy || !dirty} onClick={() => save(form)}>
          {busy ? "Saving…" : "Save limits"}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !dirty}
          onClick={() => {
            setForm(data.limits);
            setListKey((k) => k + 1);
          }}
        >
          Discard changes
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            if (confirm("Reset every limit, price and feed setting to the defaults?")) {
              void save(data.defaults);
            }
          }}
        >
          Reset to defaults
        </Button>
        {msg && <span className="text-[14px]">{msg}</span>}
      </div>
    </div>
  );
}

function Account({ adminKey, onToken }: { adminKey: string; onToken: (t: string) => void }) {
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminCall<{ token: string }>(adminKey, "admin_change", {
        password,
        pin,
        newPassword,
        newPin,
      });
      onToken(r.token);
      setPassword("");
      setPin("");
      setNewPassword("");
      setNewPin("");
      setMsg("Saved. Every other signed-in browser was signed out.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);
  return (
    <Card title="Change password or PIN">
      <form onSubmit={submit} className="grid max-w-xl gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-[14px] font-semibold">
          Current password
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <label className="space-y-1 text-[14px] font-semibold">
          Current PIN
          <Input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(digits(e.target.value))}
            required
          />
        </label>
        <label className="space-y-1 text-[14px] font-semibold">
          New password
          <Input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Leave blank to keep"
          />
        </label>
        <label className="space-y-1 text-[14px] font-semibold">
          New PIN
          <Input
            type="password"
            inputMode="numeric"
            value={newPin}
            onChange={(e) => setNewPin(digits(e.target.value))}
            placeholder="Leave blank to keep"
          />
        </label>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={busy || (!newPassword && !newPin)}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {msg && <span className="text-[14px]">{msg}</span>}
        </div>
      </form>
      <p className="mt-4 text-[13px] text-muted-foreground">
        Five wrong tries lock sign-in for 15 minutes. If you lose both, delete the row in the
        twitpic_admin table in Supabase and create the account again.
      </p>
    </Card>
  );
}
