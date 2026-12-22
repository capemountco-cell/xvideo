-- twitpic schema, applied to the "fillsign" Supabase project (qxicmbqqyedtggaowvrr) as migration twitpic_init.
-- Kept here for reference; it is not a Lovable-managed migration. All tables are service-role only
-- (RLS on, no client policies); the twitpic-api edge function is the only reader/writer.

create table if not exists public.twitpic_videos (
  tweet_id text primary key,
  tweet_url text not null,
  text text not null default '',
  author_handle text not null default '',
  author_name text not null default '',
  author_avatar text,
  author_verified boolean not null default false,
  video_url text not null,
  poster_url text,
  duration_ms integer,
  width integer,
  height integer,
  like_count bigint not null default 0,
  retweet_count bigint not null default 0,
  reply_count bigint not null default 0,
  quote_count bigint not null default 0,
  view_count bigint not null default 0,
  bookmark_count bigint not null default 0,
  lang text,
  sensitive boolean not null default false,
  tweeted_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists twitpic_videos_tweeted_at_idx on public.twitpic_videos (tweeted_at desc);
create index if not exists twitpic_videos_likes_idx on public.twitpic_videos (like_count desc);
create index if not exists twitpic_videos_first_seen_idx on public.twitpic_videos (first_seen_at desc);
alter table public.twitpic_videos enable row level security;

create table if not exists public.twitpic_fetches (
  fetch_key text primary key,
  tweet_ids text[] not null default '{}',
  fetched_at timestamptz not null default now(),
  error text
);
alter table public.twitpic_fetches enable row level security;

create table if not exists public.twitpic_usage (
  caller text not null,
  day date not null default current_date,
  calls integer not null default 0,
  primary key (caller, day)
);
alter table public.twitpic_usage enable row level security;

create or replace function public.twitpic_bump_usage(p_caller text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into twitpic_usage (caller, day, calls) values (p_caller, current_date, 1)
  on conflict (caller, day) do update set calls = twitpic_usage.calls + 1
  returning calls into n;
  return n;
end $$;
revoke all on function public.twitpic_bump_usage(text) from public, anon, authenticated;

-- migration twitpic_votes: thumbs-up votes (one per install per video)
alter table public.twitpic_videos add column if not exists vote_count integer not null default 0;

create table if not exists public.twitpic_votes (
  tweet_id text not null references public.twitpic_videos(tweet_id) on delete cascade,
  voter text not null,
  created_at timestamptz not null default now(),
  primary key (tweet_id, voter)
);
alter table public.twitpic_votes enable row level security;

create or replace function public.twitpic_vote(p_tweet_id text, p_voter text, p_on boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if p_on then
    insert into twitpic_votes (tweet_id, voter) values (p_tweet_id, p_voter) on conflict do nothing;
  else
    delete from twitpic_votes where tweet_id = p_tweet_id and voter = p_voter;
  end if;
  select count(*) into n from twitpic_votes where tweet_id = p_tweet_id;
  update twitpic_videos set vote_count = n where tweet_id = p_tweet_id;
  return n;
end $$;
revoke all on function public.twitpic_vote(text, text, boolean) from public, anon, authenticated;
-- twitpic coins (bought with Stripe) and the daily GetXAPI credit guard. Service role only.
create table if not exists public.twitpic_wallets (
  device_id text primary key check (device_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.twitpic_coin_ledger (
  id bigserial primary key,
  device_id text not null,
  delta integer not null,
  reason text not null,
  ref text unique,
  created_at timestamptz not null default now()
);
create index if not exists twitpic_coin_ledger_device on public.twitpic_coin_ledger (device_id, created_at desc);
create table if not exists public.twitpic_credit_spend (
  day date primary key,
  credits integer not null default 0
);
alter table public.twitpic_wallets enable row level security;
alter table public.twitpic_coin_ledger enable row level security;
alter table public.twitpic_credit_spend enable row level security;

-- Takes p_amount coins; returns the new balance, or -1 if the balance is too low (nothing taken).
create or replace function public.twitpic_spend_coins(p_device text, p_amount integer, p_reason text)
returns integer language plpgsql security definer set search_path = public as $$
declare b integer;
begin
  update twitpic_wallets set balance = balance - p_amount, updated_at = now()
    where device_id = p_device and balance >= p_amount
    returning balance into b;
  if b is null then return -1; end if;
  insert into twitpic_coin_ledger (device_id, delta, reason) values (p_device, -p_amount, p_reason);
  return b;
end $$;

-- Adds coins once per ref (a Stripe Checkout session id, or a refund id). Returns the balance.
create or replace function public.twitpic_grant_coins(p_device text, p_amount integer, p_reason text, p_ref text)
returns integer language plpgsql security definer set search_path = public as $$
declare b integer;
begin
  if p_ref is not null then
    insert into twitpic_coin_ledger (device_id, delta, reason, ref) values (p_device, p_amount, p_reason, p_ref)
      on conflict (ref) do nothing;
    if not found then
      select balance into b from twitpic_wallets where device_id = p_device;
      return coalesce(b, 0);
    end if;
  else
    insert into twitpic_coin_ledger (device_id, delta, reason) values (p_device, p_amount, p_reason);
  end if;
  insert into twitpic_wallets (device_id, balance) values (p_device, p_amount)
    on conflict (device_id) do update set balance = twitpic_wallets.balance + excluded.balance, updated_at = now()
    returning balance into b;
  return b;
end $$;

-- Adds GetXAPI credits spent today (UTC); returns today's total.
create or replace function public.twitpic_add_credits(p_credits integer)
returns integer language plpgsql security definer set search_path = public as $$
declare t integer;
begin
  insert into twitpic_credit_spend (day, credits) values ((now() at time zone 'utc')::date, p_credits)
    on conflict (day) do update set credits = twitpic_credit_spend.credits + excluded.credits
    returning credits into t;
  return t;
end $$;

revoke all on function public.twitpic_spend_coins(text, integer, text) from public, anon, authenticated;
revoke all on function public.twitpic_grant_coins(text, integer, text, text) from public, anon, authenticated;
revoke all on function public.twitpic_add_credits(integer) from public, anon, authenticated;
-- migration xvideo_admin: editable limits, usage tracking and the admin center's stats. Service role only.
create table if not exists public.twitpic_settings (
  id integer primary key default 1 check (id = 1),
  limits jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
-- One row per device per video per UTC day: a site view.
create table if not exists public.twitpic_views (
  tweet_id text not null references public.twitpic_videos(tweet_id) on delete cascade,
  device_id text not null,
  day date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now(),
  primary key (tweet_id, device_id, day)
);
create index if not exists twitpic_views_day on public.twitpic_views (day);
-- One row per device per UTC day it opened xvideo.
create table if not exists public.twitpic_active (
  day date not null default (now() at time zone 'utc')::date,
  device_id text not null,
  primary key (day, device_id)
);
create table if not exists public.twitpic_search_log (
  id bigserial primary key,
  query text not null,
  device_id text not null,
  free boolean not null,
  cached boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists twitpic_search_log_created on public.twitpic_search_log (created_at desc);
alter table public.twitpic_coin_ledger add column if not exists cents integer;
alter table public.twitpic_settings enable row level security;
alter table public.twitpic_views enable row level security;
alter table public.twitpic_active enable row level security;
alter table public.twitpic_search_log enable row level security;

-- Everything the admin center shows, for the last p_days UTC days (today included).
create or replace function public.twitpic_admin_stats(p_days integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d integer := greatest(1, least(coalesce(p_days, 7), 365));
  since date := (now() at time zone 'utc')::date - (d - 1);
  since_ts timestamptz := since::timestamp at time zone 'utc';
  result jsonb;
begin
  select jsonb_build_object(
    'days', d,
    'daily', (
      select coalesce(jsonb_agg(row_to_json(x) order by x.day desc), '[]') from (
        select g.day::date as day,
          coalesce((select credits from twitpic_credit_spend c where c.day = g.day), 0) as credits,
          (select count(*) from twitpic_search_log s where (s.created_at at time zone 'utc')::date = g.day) as searches,
          (select count(*) from twitpic_search_log s where (s.created_at at time zone 'utc')::date = g.day and s.free) as free_searches,
          (select count(*) from twitpic_coin_ledger l where (l.created_at at time zone 'utc')::date = g.day and l.reason like 'refresh:%') as refreshes,
          (select coalesce(-sum(delta), 0) from twitpic_coin_ledger l where (l.created_at at time zone 'utc')::date = g.day and l.delta < 0) as coins_spent,
          (select coalesce(sum(delta), 0) from twitpic_coin_ledger l where (l.created_at at time zone 'utc')::date = g.day and l.reason like 'purchase:%') as coins_sold,
          (select coalesce(sum(cents), 0) from twitpic_coin_ledger l where (l.created_at at time zone 'utc')::date = g.day and l.reason like 'purchase:%') as revenue_cents,
          (select count(*) from twitpic_active a where a.day = g.day) as visitors,
          (select count(*) from twitpic_views v where v.day = g.day) as views
        from generate_series(since, (now() at time zone 'utc')::date, interval '1 day') g(day)
      ) x
    ),
    'totals', jsonb_build_object(
      'wallets', (select count(*) from twitpic_wallets),
      'coins_outstanding', (select coalesce(sum(balance), 0) from twitpic_wallets),
      'revenue_cents', (select coalesce(sum(cents), 0) from twitpic_coin_ledger where reason like 'purchase:%'),
      'purchases', (select count(*) from twitpic_coin_ledger where reason like 'purchase:%'),
      'videos', (select count(*) from twitpic_videos),
      'votes', (select count(*) from twitpic_votes),
      'visitors', (select count(distinct device_id) from twitpic_active where day >= since)
    ),
    'top_viewed', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select v.tweet_id, count(*) as views, t.author_handle, t.text, t.poster_url, t.tweet_url, t.like_count, t.vote_count
        from twitpic_views v join twitpic_videos t using (tweet_id)
        where v.day >= since group by v.tweet_id, t.author_handle, t.text, t.poster_url, t.tweet_url, t.like_count, t.vote_count
        order by views desc limit 20
      ) x
    ),
    'top_voted', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select tweet_id, vote_count as votes, author_handle, text, poster_url, tweet_url, like_count
        from twitpic_videos where vote_count > 0 order by vote_count desc, like_count desc limit 20
      ) x
    ),
    'top_engagement', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select tweet_id, author_handle, text, poster_url, tweet_url, like_count, retweet_count, reply_count, view_count, vote_count,
          (like_count + 2 * retweet_count + reply_count + quote_count + bookmark_count + 50 * vote_count) as engagement
        from twitpic_videos where tweeted_at >= since_ts order by engagement desc limit 20
      ) x
    ),
    'top_searches', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select lower(query) as query, count(*) as searches, count(*) filter (where free) as free
        from twitpic_search_log where created_at >= since_ts group by lower(query) order by searches desc limit 25
      ) x
    ),
    'purchases', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select created_at, device_id, delta as coins, cents, reason from twitpic_coin_ledger
        where reason like 'purchase:%' order by created_at desc limit 25
      ) x
    ),
    'fetches', (
      select coalesce(jsonb_agg(row_to_json(x)), '[]') from (
        select fetch_key, fetched_at, error, coalesce(array_length(tweet_ids, 1), 0) as videos
        from twitpic_fetches where fetch_key like 'range:%' order by fetch_key
      ) x
    )
  ) into result;
  return result;
end $$;
revoke all on function public.twitpic_admin_stats(integer) from public, anon, authenticated;

-- migration xvideo_admin_account: the single admin account (id is always 1, so a second account can't
-- exist) and its sign-in sessions. Password and PIN are stored as PBKDF2-SHA256 hashes.
create table if not exists public.twitpic_admin (
  id integer primary key default 1 check (id = 1),
  password_hash text not null,
  pin_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.twitpic_admin_sessions (
  token_hash text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.twitpic_admin enable row level security;
alter table public.twitpic_admin_sessions enable row level security;

-- ---------- personalization ("For you"), migration twitpic_foryou ----------
-- Engagement events per anonymous device id, and a taste profile of feature weights
-- (a:<author handle>, h:<hashtag>, k:<keyword>) that halves every 7 days.
create table if not exists public.twitpic_events (
  id bigserial primary key,
  device_id text not null,
  tweet_id text,
  kind text not null check (kind in ('view', 'watch', 'skip', 'like', 'unlike', 'share', 'open_x', 'search')),
  value real,
  created_at timestamptz not null default now()
);
create index if not exists twitpic_events_device on public.twitpic_events (device_id, created_at desc);
alter table public.twitpic_events enable row level security;

create table if not exists public.twitpic_taste (
  device_id text not null,
  feature text not null,
  weight real not null,
  updated_at timestamptz not null default now(),
  primary key (device_id, feature)
);
alter table public.twitpic_taste enable row level security;

-- Adds deltas to a device's features, decaying the stored weight first (7-day half-life).
create or replace function public.twitpic_taste_add(p_device text, p_features text[], p_deltas real[])
returns void language sql security definer set search_path = public as $$
  insert into twitpic_taste (device_id, feature, weight, updated_at)
  select p_device, f, greatest(-50, least(50, d)), now()
  from unnest(p_features, p_deltas) as t(f, d)
  on conflict (device_id, feature) do update set
    weight = greatest(-50, least(50,
      twitpic_taste.weight * power(0.5, extract(epoch from now() - twitpic_taste.updated_at) / 604800.0)
      + excluded.weight)),
    updated_at = now();
$$;
revoke all on function public.twitpic_taste_add(text, text[], real[]) from public, anon, authenticated;

-- A device's strongest features, decayed to now.
create or replace function public.twitpic_taste_of(p_device text)
returns table (feature text, weight real) language sql stable security definer set search_path = public as $$
  select feature, (weight * power(0.5, extract(epoch from now() - updated_at) / 604800.0))::real as w
  from twitpic_taste where device_id = p_device
  order by abs(weight * power(0.5, extract(epoch from now() - updated_at) / 604800.0)) desc
  limit 300;
$$;
revoke all on function public.twitpic_taste_of(text) from public, anon, authenticated;

-- Migration twitpic_videos_adult: the 18+ check of sensitive videos (null = not checked yet).
alter table public.twitpic_videos add column if not exists adult boolean;
create index if not exists twitpic_videos_adult_pending_idx on public.twitpic_videos (tweeted_at desc) where sensitive and adult is null;
alter table public.twitpic_videos add column if not exists hidden boolean not null default false; -- migration twitpic_videos_hidden: hidden from every mode
alter table public.twitpic_videos add column if not exists adult_score real, add column if not exists minor_score real;

-- Who a video mainly shows (for the paid Women / Men filter); null until classified.
alter table public.twitpic_videos add column if not exists people text
  check (people in ('female', 'male', 'mixed', 'none'));
create index if not exists twitpic_videos_people_idx on public.twitpic_videos (people);
-- One-time coin unlocks per device (e.g. 'people'). Service role only.
create table if not exists public.twitpic_unlocks (
  device_id text not null,
  feature text not null,
  coins integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (device_id, feature)
);
alter table public.twitpic_unlocks enable row level security;

-- Creator profiles for /creator/<handle> pages: each account's X bio, picture, follower count and own
-- link, read from GetXAPI weekly by the twitpic-api "tick". handle is lowercase. Service role only.
create table if not exists public.twitpic_creators (
  handle text primary key,
  screen_name text not null,
  name text not null default '',
  bio text not null default '',
  avatar text,
  banner text,
  website text,
  followers bigint not null default 0,
  verified boolean not null default false,
  unavailable boolean not null default false,
  refreshed_at timestamptz not null default now()
);
alter table public.twitpic_creators enable row level security;

-- Runs the twitpic-api background jobs (harvest, profiles, trends, performers) every two minutes.
-- select cron.schedule('twitpic-tick', '*/2 * * * *', $$
--   select net.http_get(
--     url := 'https://qxicmbqqyedtggaowvrr.supabase.co/functions/v1/twitpic-api?action=tick',
--     timeout_milliseconds := 60000)
-- $$);

-- Admin creator list (Creators tab): pinned = added by the admin (harvested daily), removed = taken off
-- the site (no page, no videos, never stored again).
alter table public.twitpic_creators
  add column if not exists pinned boolean not null default false,
  add column if not exists removed boolean not null default false,
  add column if not exists added_at timestamptz;
