import { Link, linkOptions, useNavigate } from "@tanstack/react-router";
import { CircleX } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AgeGate } from "./AgeGate";
import { CoinButton, CoinsDialog, useCheckoutReturn } from "./Coins";
import { ForYouIcon, HeartIcon, Logo, SearchIcon, TopIcon, type IconProps } from "./icons";
import { SuggestionList, useSuggestions } from "./Suggestions";

const TABS = [
  { to: "/", label: "Top", icon: TopIcon },
  { to: "/feed", label: "For You", icon: ForYouIcon },
  { to: "/saved", label: "Library", icon: HeartIcon },
] as const;

const DESKTOP_NAV = [...TABS, { to: "/search", label: "Search", icon: SearchIcon }] as const;

/**
 * The site's main sections, in the header (wide screens) and the footer (every page). A plain,
 * consistent menu on every page is what Google reads to pick the sitelinks under xvideo's result.
 */
const SECTIONS = [
  {
    link: linkOptions({ to: "/trending/$period", params: { period: "today" } }),
    label: "Trending",
  },
  { link: linkOptions({ to: "/trends" }), label: "Trending searches" },
  { link: linkOptions({ to: "/stars" }), label: "Performers" },
  { link: linkOptions({ to: "/articles" }), label: "Weekly top 10" },
];

const FOOTER_LINKS = [
  { link: linkOptions({ to: "/" }), label: "Top videos" },
  { link: linkOptions({ to: "/feed" }), label: "For You" },
  ...SECTIONS,
  {
    link: linkOptions({ to: "/trending/$period", params: { period: "this-week" } }),
    label: "Viral this week",
  },
  { link: linkOptions({ to: "/search" }), label: "Search X videos" },
];

export function AppShell({
  children,
  bare = false,
  hideBar = false,
  headerLeft,
}: {
  children: ReactNode;
  bare?: boolean;
  /** Hides the phone's bottom bar (search and tabs), as the full-screen For you feed does. */
  hideBar?: boolean;
  /** Controls for the header's right side, after the coins (settings, refresh). */
  headerLeft?: ReactNode;
}) {
  useCheckoutReturn();
  return (
    <div className="min-h-dvh bg-background font-sans text-foreground">
      {!bare && (
        <header className="sticky top-0 z-30 border-b border-line/60 bg-background/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 md:grid md:grid-cols-[1fr_auto_1fr]">
            <nav className="hidden items-center gap-1 md:flex">
              {DESKTOP_NAV.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  activeOptions={{ exact: to === "/" }}
                  className="group flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl px-3 text-[15px] font-semibold text-muted-foreground transition-colors hover:bg-surface hover:text-foreground data-[status=active]:text-foreground"
                >
                  <Icon className="size-5 group-data-[status=active]:text-primary" />
                  {label}
                </Link>
              ))}
            </nav>
            <Link
              to="/"
              aria-label="xvideo home"
              className="flex min-h-11 items-center md:col-start-2 md:justify-center"
            >
              <Logo className="max-md:h-[22px]" />
            </Link>
            <div className="ml-auto flex items-center justify-end gap-2 md:col-start-3">
              <nav aria-label="Sections" className="hidden items-center lg:flex">
                {SECTIONS.filter((s) => s.label !== "Trending searches").map(({ link, label }) => (
                  <Link
                    key={label}
                    {...link}
                    className="flex min-h-11 items-center whitespace-nowrap rounded-xl px-3 text-[15px] font-semibold text-muted-foreground transition-colors hover:bg-surface hover:text-foreground data-[status=active]:text-foreground"
                  >
                    {label}
                  </Link>
                ))}
              </nav>
              <CoinButton />
              {headerLeft && <div className="flex items-center gap-2">{headerLeft}</div>}
            </div>
          </div>
        </header>
      )}
      <main
        className={bare ? "" : "pb-[calc(117px+max(0px,env(safe-area-inset-bottom)-8px))] md:pb-10"}
      >
        {children}
        {!bare && <SiteFooter />}
      </main>
      <CoinsDialog />
      <AgeGate />
      <MobileBar dark={bare} hidden={hideBar} />
    </div>
  );
}

/** Phones: the search field on top, the three tabs (icons only, no labels) under it. */
function MobileBar({ dark, hidden = false }: { dark: boolean; hidden?: boolean }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const suggestions = useSuggestions(text, focused);
  const input = useRef<HTMLInputElement>(null);
  // Once the field is tapped the bar rises to the top of the screen, its suggestions drop down from
  // it, and the page behind is covered. The same input stays mounted, so the keyboard stays up.
  const typing = focused && !hidden;
  const view = useVisibleArea(typing);
  // With the keyboard up, iPhones scroll the page so a field at the bottom stays in sight; "the top
  // of the page" is then off screen. The search screen fills the area actually visible instead.
  const place: CSSProperties | undefined = typing
    ? { top: view.top, height: view.height, bottom: "auto" }
    : undefined;
  const search = (value: string) => {
    const q = value.trim();
    if (!q) return;
    (document.activeElement as HTMLElement | null)?.blur();
    void navigate({ to: "/search", search: { q, go: 1 } });
  };
  return (
    <>
      {typing && (
        // An opaque sheet behind the search screen, past every edge of the screen. The visible area
        // Safari reports ends above its keyboard bar, so without it a strip of the page showed
        // between the search screen and the keyboard.
        <div
          aria-hidden
          onPointerDown={() => input.current?.blur()}
          className="fixed inset-x-0 -top-[50vh] -bottom-[50vh] z-40 bg-background md:hidden"
        />
      )}
      <div
        inert={hidden}
        aria-hidden={hidden || undefined}
        style={place}
        // A tap on the empty area under the suggestions closes search, as on any phone search screen.
        // On touch-down, not click: the tap that focuses the field moves it to the top, and its click
        // then lands on this empty area.
        onPointerDown={(e) => {
          if (typing && e.target === e.currentTarget) input.current?.blur();
        }}
        className={`fixed inset-x-0 z-40 space-y-2.5 overflow-y-auto px-4 transition-opacity duration-200 md:hidden ${
          typing
            ? "bg-background pt-[calc(env(safe-area-inset-top)+0.75rem)] animate-in fade-in duration-200"
            : `bottom-0 border-t pt-3 pb-[max(0px,calc(env(safe-area-inset-bottom)-16px))] ${
                // Over the feed the bar has no edge: a shadow fades up from the bottom so the video runs behind it.
                dark
                  ? "border-transparent bg-gradient-to-t bg-origin-border from-black/85 via-black/55 to-transparent pt-8 text-white"
                  : "bg-background/95 backdrop-blur"
              }`
        } ${hidden ? "pointer-events-none opacity-0" : ""}`}
      >
        <div className="flex items-center gap-3">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              search(text);
            }}
            className={`relative flex h-[50px] min-w-0 flex-1 items-center gap-3 rounded-full border px-[18px] focus-within:ring-2 focus-within:ring-primary ${
              dark ? "border-white/20 bg-white/15 backdrop-blur-md" : "bg-secondary"
            }`}
          >
            <SuggestionList
              items={suggestions}
              typed={text}
              onPick={(q) => {
                setText(q);
                search(q);
              }}
              onFill={(q) => setText(`${q} `)}
              plain={typing}
              className={
                typing
                  ? "absolute inset-x-0 top-full mt-3.5 animate-in fade-in duration-200"
                  : "absolute inset-x-0 bottom-full mb-2"
              }
            />
            <SearchIcon className="size-5" />
            <input
              ref={input}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFocused(true);
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoComplete="off"
              placeholder="Search videos"
              aria-label="Search videos"
              enterKeyHint="search"
              maxLength={100}
              className={`h-full min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none ${
                dark ? "placeholder:text-white/60" : "placeholder:text-muted-foreground"
              }`}
            />
            {text && (
              <button
                type="button"
                aria-label="Clear search"
                // Before the input's blur, so focus stays in the field.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setText("")}
                className="-mr-3 flex size-11 shrink-0 items-center justify-center"
              >
                <CircleX
                  className={`size-5 ${dark ? "fill-white/60 text-black" : "fill-muted-foreground text-background"}`}
                  aria-hidden
                />
              </button>
            )}
          </form>
        </div>
        <nav aria-label="Tabs" hidden={typing} className="grid grid-cols-3 gap-2 pt-2">
          {TABS.map(({ to, label, icon: Icon }) => (
            <TabLink key={to} to={to} label={label} Icon={Icon} dark={dark} />
          ))}
        </nav>
      </div>
    </>
  );
}

/**
 * The part of the screen the user can see (above the keyboard, at the page's scroll), in px from the
 * top of the layout viewport. Tracked only while `on`; otherwise the whole window.
 */
function useVisibleArea(on: boolean): { top: number; height: number } {
  const read = () => {
    const vv = typeof window === "undefined" ? null : window.visualViewport;
    return vv
      ? { top: vv.offsetTop, height: vv.height }
      : { top: 0, height: typeof window === "undefined" ? 0 : window.innerHeight };
  };
  const [area, setArea] = useState(read);
  useEffect(() => {
    if (!on) return;
    const vv = window.visualViewport;
    const update = () => setArea(read());
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [on]);
  return area;
}

/** One bottom-bar tab: just the icon (filled once selected); its name is for screen readers. */
function TabLink({
  to,
  label,
  Icon,
  dark,
}: {
  to: (typeof TABS)[number]["to"];
  label: string;
  Icon: (p: IconProps) => ReactNode;
  dark: boolean;
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === "/" }}
      aria-label={label}
      className={`group flex min-h-[44px] items-center justify-center rounded-2xl ${
        dark
          ? "text-white/60 data-[status=active]:text-white"
          : "text-muted-foreground data-[status=active]:text-primary"
      }`}
    >
      {({ isActive }) => (
        <span className="grid h-8 w-[60px] place-items-center">
          <Icon className="size-[26px]" filled={isActive} />
        </span>
      )}
    </Link>
  );
}

/** The same links to the main sections on every page, for people and for search engines. */
function SiteFooter() {
  return (
    <footer className="mx-auto mt-12 max-w-6xl border-t border-line/60 px-4 pt-6 pb-4">
      <nav aria-label="xvideo sections">
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] font-semibold text-muted-foreground">
          {FOOTER_LINKS.map(({ link, label }) => (
            <li key={label}>
              <Link {...link} className="inline-flex min-h-10 items-center hover:text-foreground">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}
