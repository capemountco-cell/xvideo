import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { TopNotice } from "@/components/twitpic/TopNotice";
import { installTv } from "@/lib/twitpic/tv";

/** Google Tag Manager container for xvideo.it.com. */
const GTM_ID = "GTM-WXH8W88D";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "xvideo" },
      { name: "description", content: "Trending videos on X, ranked and refreshed live." },
      { name: "theme-color", content: "#000000" },
      // X's video server refuses any request whose Referer is another site (403), and <video> has no
      // per-element referrer setting, so the whole page sends none. API calls still send Origin.
      { name: "referrer", content: "no-referrer" },
      { property: "og:title", content: "xvideo" },
      { property: "og:description", content: "Trending videos on X, ranked and refreshed live." },
      { property: "og:type", content: "website" },
      // The site's name for link previews and Google's site name (with the home page's WebSite data).
      { property: "og:site_name", content: "xvideo" },
      { name: "application-name", content: "xvideo" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      // Connections to the API and X's video and picture servers open while the page loads, so the
      // first ranking and the first video skip the DNS and TLS round trips.
      { rel: "preconnect", href: "https://piyllrrzfbdzhdqnwkzd.supabase.co" },
      { rel: "preconnect", href: "https://video.twimg.com" },
      { rel: "preconnect", href: "https://pbs.twimg.com" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap",
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
    scripts: [
      // Google Tag Manager (Google Analytics is set up inside the container). The data layer is
      // ready first, so tags fire on "gtm.js"; in-app page changes reach GA4 as history changes.
      {
        children:
          "window.dataLayer=window.dataLayer||[];" +
          "function gtag(){dataLayer.push(arguments);}" +
          "gtag('js',new Date());" +
          "dataLayer.push({'gtm.start':new Date().getTime(),event:'gtm.js'});",
      },
      { src: `https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`, async: true },
      // Klout visitor analytics (no cookies; honours Do Not Track and Global Privacy Control).
      {
        src: "https://qxicmbqqyedtggaowvrr.supabase.co/functions/v1/klout-collect/rv.js",
        defer: true,
        "data-key": "rv_d6359e0de6bf227453b87b7b9ea8748b",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // On a smart-TV browser: remote navigation (arrows, OK, Back) and big focus rings.
  useEffect(() => installTv(), []);
  // Google ads, only while sensitive and 18+ videos are hidden.

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster position="bottom-center" theme="dark" />
      <TopNotice />
    </QueryClientProvider>
  );
}
