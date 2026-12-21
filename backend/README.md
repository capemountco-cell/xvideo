# twitpic backend

Runs on the **fillsign** Supabase project (not Lovable Cloud).

- `twitpic-api/` — the `twitpic-api` Edge Function (Deno). Public, `verify_jwt: false`, GET only.
  - `?action=feed&range=live|24h|3d|7d&sort=trending|likes|views|latest&limit&offset&safe`
  - `?action=search&q=…` (cached 20 min per query, 80 live searches per IP per day)
  - `?action=video&id=…`, `?action=health`
  - Secrets: `GETXAPI_KEY` (or the older `TWITTERAPI_IO_KEY`), `STRIPE_SECRET_KEY`, and `XVIDEO_OPENAI_API_KEY` (this app's own OpenAI key for
    moderation; the shared `OPENAI_API_KEY` is not read). `?action=health` reports each as a boolean.
- `sql/twitpic.sql` — tables it uses (`twitpic_videos`, `twitpic_fetches`, `twitpic_usage`).

Videos come from GetXAPI (api.getxapi.com) advanced search (`filter:native_video min_faves:N since_time:…`),
using the `GETXAPI_KEY` Edge Function secret. While `GETXAPI_KEY` is unset the function falls back to
TwitterAPI.io with `TWITTERAPI_IO_KEY`; `?action=health` reports which `provider` is in use. GetXAPI costs
$0.001 a call, counted as 100 credits against the daily cap ($1 = 100,000 credits). If a result has no media fields, the MP4 is looked up through the
public fxtwitter API. Each trending window is refreshed at most every 5–60 minutes (see `RANGES` in `parse.ts`),
no matter how many people use the apps, which keeps API spend bounded.

Deploy: `supabase functions deploy twitpic-api --project-ref qxicmbqqyedtggaowvrr --no-verify-jwt`
(or the Supabase MCP `deploy_edge_function` with `index.ts` + `parse.ts`).
