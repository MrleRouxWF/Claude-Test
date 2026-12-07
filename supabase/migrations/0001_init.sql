-- Beer 1000 — database schema, security rules and API.
--
-- Design notes
-- * Everyone in the group can READ everything (it's three mates).
-- * Nobody writes to tables directly. Every write goes through a function
--   below that checks who you are and validates the input. Tables have RLS
--   with read-only policies and no write grants for the API roles.
-- * Logs get their id on the phone, so an upload retried after a dropped
--   signal can never create a duplicate.
-- * "Unique" means a distinct row in `beers`. Beers are matched on a
--   normalised brewery + name key, and duplicates that slip through can be
--   merged; merged beers keep a pointer so old references still resolve.
-- * Counting rules (what counts toward the target) are applied by the app
--   from the `settings` row, so the raw data never changes when rules do.

create schema if not exists private;
revoke all on schema private from public;

-- ===================================================================
-- Private config (never exposed through the API)
-- ===================================================================
create table private.app_config (
  key text primary key,
  value text not null
);

-- ===================================================================
-- Text normalisation used for the beer identity key.
-- Mirrored exactly in src/lib/normalize.ts (tests check they agree).
-- ===================================================================
create or replace function private.norm_text(s text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(
    regexp_replace(
      replace(
        replace(replace(replace(replace(replace(replace(replace(replace(replace(
          regexp_replace(normalize(lower(coalesce(s, '')), nfd), '[̀-ͯ]', '', 'g'),
        'ø', 'o'), 'æ', 'ae'), 'œ', 'oe'), 'ß', 'ss'), 'đ', 'd'), 'ł', 'l'), 'ı', 'i'), 'þ', 'th'), 'ð', 'd'),
      '&', ' and '),
    '[''’‘`´]', '', 'g'),
  '[^a-z0-9]+', ' ', 'g'));
$$;

create or replace function private.brewery_key(s text) returns text
language sql immutable parallel safe set search_path = '' as $$
  with n as (select private.norm_text(s) as v),
  stripped as (
    select btrim(regexp_replace(
      regexp_replace(v, '\y(the|brewery|breweries|brewing|company|co|ltd|limited|plc)\y', ' ', 'g'),
      '\s+', ' ', 'g')) as w, v
    from n
  )
  select case when w = '' then v else w end from stripped;
$$;

create or replace function private.beer_key(brewery text, name text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select private.brewery_key(brewery) || '|' || private.norm_text(name);
$$;

-- ===================================================================
-- Tables
-- ===================================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 24),
  -- index into the app's validated colour palette (fixed order, never cycled)
  colour_slot smallint not null default 1 check (colour_slot between 1 and 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.settings (
  id smallint primary key default 1 check (id = 1),
  challenge_name text not null default 'Beer 1000' check (char_length(challenge_name) between 1 and 40),
  target int not null default 1000 check (target between 1 and 100000),
  starts_at timestamptz not null default '2027-01-01T00:00:00Z',
  ends_at timestamptz not null default '2028-01-01T00:00:00Z',
  timezone text not null default 'Europe/London',
  -- 0 = any measure counts (thirds and tasters included)
  min_volume_ml int not null default 0 check (min_volume_ml between 0 and 1000),
  count_alcohol_free boolean not null default true,
  count_cider boolean not null default true,
  photo_required boolean not null default true,
  max_members int not null default 3 check (max_members between 1 and 8),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  check (ends_at > starts_at)
);
insert into public.settings (id) values (1) on conflict do nothing;

create table public.beers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  brewery text not null check (char_length(btrim(brewery)) between 1 and 120),
  style text check (style is null or char_length(style) <= 40),
  abv numeric(4, 1) check (abv is null or (abv >= 0 and abv <= 70)),
  beer_key text not null,
  merged_into uuid references public.beers (id),
  merged_by uuid references public.profiles (id) on delete set null,
  merged_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (merged_into is null or merged_into <> id)
);
create unique index beers_key_live on public.beers (beer_key) where merged_into is null;
create index beers_updated on public.beers (updated_at);

create table public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null default 'pub'
    check (kind in ('pub', 'bar', 'brewery', 'restaurant', 'club', 'shop', 'hotel', 'home', 'other')),
  osm_type text check (osm_type in ('node', 'way', 'relation')),
  osm_id bigint,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  address text check (address is null or char_length(address) <= 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((osm_type is null) = (osm_id is null))
);
create unique index venues_osm on public.venues (osm_type, osm_id) where osm_id is not null;
-- one "Home" per person; homes never store coordinates
create unique index venues_home on public.venues (created_by) where kind = 'home';
create index venues_updated on public.venues (updated_at);

create table public.logs (
  id uuid primary key, -- generated on the phone (idempotent offline uploads)
  user_id uuid not null references public.profiles (id) on delete cascade,
  beer_id uuid not null references public.beers (id),
  venue_id uuid references public.venues (id) on delete set null,
  drunk_at timestamptz not null,
  rating smallint not null check (rating between 1 and 10),
  volume_ml int not null check (volume_ml between 1 and 5000),
  serve text check (serve in ('cask', 'keg', 'can', 'bottle', 'other')),
  price_pence int check (price_pence is null or price_pence between 0 and 100000),
  note text check (note is null or char_length(note) <= 500),
  photo_path text check (photo_path is null or char_length(photo_path) <= 200),
  thumb_path text check (thumb_path is null or char_length(thumb_path) <= 200),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy_m real check (accuracy_m is null or accuracy_m >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index logs_updated on public.logs (updated_at);
create index logs_beer on public.logs (beer_id);
create index logs_user on public.logs (user_id);

-- ===================================================================
-- Triggers
-- ===================================================================
create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger touch before update on public.settings for each row execute function private.touch_updated_at();
create trigger touch before update on public.beers for each row execute function private.touch_updated_at();
create trigger touch before update on public.venues for each row execute function private.touch_updated_at();
create trigger touch before update on public.logs for each row execute function private.touch_updated_at();

create or replace function private.beers_set_key() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.name := btrim(new.name);
  new.brewery := btrim(new.brewery);
  new.beer_key := private.beer_key(new.brewery, new.name);
  return new;
end $$;

create trigger set_key before insert or update of name, brewery on public.beers
  for each row execute function private.beers_set_key();

-- ===================================================================
-- Membership
-- ===================================================================
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid());
$$;

create or replace function private.require_member() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'You need to be signed in as a group member' using errcode = '42501';
  end if;
  return v_uid;
end $$;

-- Sign-ups need the invite code and a free place in the group. There is no
-- email confirmation (Supabase's built-in email only reaches project team
-- members), so this check is what keeps strangers out.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_given text := new.raw_user_meta_data ->> 'invite_code';
  v_name text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  v_count int;
  v_max int;
  v_slot smallint;
begin
  select value into v_code from private.app_config where key = 'invite_code';
  if coalesce(v_code, '') = '' then
    raise exception 'Sign-ups are closed: no invite code has been set';
  end if;
  if v_given is null or lower(btrim(v_given)) <> lower(btrim(v_code)) then
    raise exception 'Invalid invite code';
  end if;

  select count(*) into v_count from public.profiles;
  select max_members into v_max from public.settings where id = 1;
  if v_count >= coalesce(v_max, 3) then
    raise exception 'The group is full';
  end if;

  if v_name = '' then
    v_name := split_part(coalesce(new.email, 'Drinker'), '@', 1);
  end if;
  v_name := left(v_name, 24);

  -- first colour slot nobody is using, in palette order
  select s into v_slot
  from generate_series(1, 8) as s
  where s not in (select colour_slot from public.profiles)
  order by s
  limit 1;

  insert into public.profiles (id, display_name, colour_slot)
  values (new.id, v_name, coalesce(v_slot, 1));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Lets the sign-up screen explain a bad code before trying (the auth
-- server only reports a generic error when the trigger above refuses).
create or replace function public.check_invite(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_code text;
  v_count int;
  v_max int;
begin
  select value into v_code from private.app_config where key = 'invite_code';
  if coalesce(v_code, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'Sign-ups are closed.');
  end if;
  if p_code is null or lower(btrim(p_code)) <> lower(btrim(v_code)) then
    return jsonb_build_object('ok', false, 'reason', 'That invite code is wrong.');
  end if;
  select count(*) into v_count from public.profiles;
  select max_members into v_max from public.settings where id = 1;
  if v_count >= coalesce(v_max, 3) then
    return jsonb_build_object('ok', false, 'reason',
      format('The group is full (%s members). Someone needs to raise the member limit in Me → Rules.', v_count));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ===================================================================
-- Internal helpers for the write functions
-- ===================================================================
create or replace function private.follow_merges(p_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_next uuid;
  v_hops int := 0;
begin
  select merged_into into v_next from public.beers where id = v_id;
  if not found then
    return null;
  end if;
  while v_next is not null and v_hops < 20 loop
    v_id := v_next;
    select merged_into into v_next from public.beers where id = v_id;
    v_hops := v_hops + 1;
  end loop;
  return v_id;
end $$;

-- Finds the beer described by p (by id, following merges, or by its
-- normalised brewery + name), creating it if it is new.
create or replace function private.resolve_beer(p jsonb, p_uid uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_given_id uuid;
  v_name text;
  v_brewery text;
  v_style text;
  v_abv numeric;
  v_key text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A beer is required' using errcode = '22023';
  end if;

  v_given_id := nullif(p ->> 'id', '')::uuid;
  if v_given_id is not null then
    v_id := private.follow_merges(v_given_id);
    if v_id is not null then
      return v_id;
    end if;
    -- unknown id: a beer created offline on a phone; create it from its details
  end if;

  v_name := btrim(coalesce(p ->> 'name', ''));
  v_brewery := btrim(coalesce(p ->> 'brewery', ''));
  if v_name = '' or v_brewery = '' then
    raise exception 'A new beer needs a name and a brewery' using errcode = '22023';
  end if;
  v_style := nullif(btrim(coalesce(p ->> 'style', '')), '');
  v_abv := round(nullif(p ->> 'abv', '')::numeric, 1);
  if v_abv is not null and (v_abv < 0 or v_abv > 70) then
    raise exception 'ABV must be between 0 and 70%%' using errcode = '22023';
  end if;
  v_key := private.beer_key(v_brewery, v_name);

  select id into v_id from public.beers where beer_key = v_key and merged_into is null;
  if found then
    -- same beer typed slightly differently: reuse it, filling any gaps
    update public.beers
    set style = coalesce(style, v_style), abv = coalesce(abv, v_abv)
    where id = v_id
      and ((style is null and v_style is not null) or (abv is null and v_abv is not null));
    return v_id;
  end if;

  insert into public.beers (id, name, brewery, style, abv, created_by)
  values (coalesce(v_given_id, gen_random_uuid()), v_name, v_brewery, v_style, v_abv, p_uid)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then -- lost a race with someone adding the same beer
    select id into v_id from public.beers where beer_key = v_key and merged_into is null;
  end if;
  return v_id;
end $$;

-- Finds or creates the place described by p:
--   null            -> no place
--   {home: true}    -> the caller's own "Home" (no coordinates kept)
--   {id}            -> an existing place
--   {osm_type, osm_id, name, kind, lat, lng, address} -> an OpenStreetMap place
--   {name, ...}     -> a custom place
create or replace function private.resolve_venue(p jsonb, p_uid uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_name text;
  v_kind text;
  v_osm_type text;
  v_osm_id bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return null;
  end if;

  if coalesce((p ->> 'home')::boolean, false) then
    select id into v_id from public.venues where kind = 'home' and created_by = p_uid;
    if not found then
      insert into public.venues (name, kind, created_by) values ('Home', 'home', p_uid)
      on conflict do nothing
      returning id into v_id;
      if v_id is null then
        select id into v_id from public.venues where kind = 'home' and created_by = p_uid;
      end if;
    end if;
    return v_id;
  end if;

  if nullif(p ->> 'id', '') is not null then
    select id into v_id from public.venues where id = (p ->> 'id')::uuid;
    if found then
      return v_id;
    end if;
  end if;

  v_osm_type := nullif(p ->> 'osm_type', '');
  v_osm_id := nullif(p ->> 'osm_id', '')::bigint;
  if v_osm_type is not null and v_osm_id is not null then
    select id into v_id from public.venues where osm_type = v_osm_type and osm_id = v_osm_id;
    if found then
      return v_id;
    end if;
  else
    v_osm_type := null;
    v_osm_id := null;
  end if;

  v_name := btrim(coalesce(p ->> 'name', ''));
  if v_name = '' then
    raise exception 'A new place needs a name' using errcode = '22023';
  end if;
  v_kind := coalesce(nullif(p ->> 'kind', ''), case when v_osm_id is null then 'other' else 'pub' end);
  if v_kind = 'home' then
    v_kind := 'other';
  end if;

  insert into public.venues (id, name, kind, osm_type, osm_id, lat, lng, address, created_by)
  values (
    coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid()),
    left(v_name, 120), v_kind, v_osm_type, v_osm_id,
    nullif(p ->> 'lat', '')::double precision,
    nullif(p ->> 'lng', '')::double precision,
    left(nullif(btrim(coalesce(p ->> 'address', '')), ''), 200),
    p_uid
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.venues where osm_type = v_osm_type and osm_id = v_osm_id;
  end if;
  return v_id;
end $$;

create or replace function private.validate_log(l public.logs, p_uid uuid) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_path_re text := '^' || p_uid::text || '/[A-Za-z0-9._-]{1,80}$';
begin
  if l.rating is null or l.rating < 1 or l.rating > 10 then
    raise exception 'Rating must be a whole number from 1 to 10' using errcode = '22023';
  end if;
  if l.volume_ml is null or l.volume_ml < 1 or l.volume_ml > 5000 then
    raise exception 'The measure must be between 1 ml and 5 litres' using errcode = '22023';
  end if;
  if l.serve is not null and l.serve not in ('cask', 'keg', 'can', 'bottle', 'other') then
    raise exception 'Unknown serve: %', l.serve using errcode = '22023';
  end if;
  if l.drunk_at is null or l.drunk_at > now() + interval '10 minutes' then
    raise exception 'That time is in the future' using errcode = '22023';
  end if;
  if l.drunk_at < timestamptz '2020-01-01T00:00:00Z' then
    raise exception 'That date is too far in the past' using errcode = '22023';
  end if;
  if l.price_pence is not null and (l.price_pence < 0 or l.price_pence > 100000) then
    raise exception 'That price looks wrong' using errcode = '22023';
  end if;
  if l.note is not null and char_length(l.note) > 500 then
    raise exception 'Notes are limited to 500 characters' using errcode = '22023';
  end if;
  if l.photo_path is not null and l.photo_path !~ v_path_re then
    raise exception 'Photos must be stored in your own folder' using errcode = '42501';
  end if;
  if l.thumb_path is not null and l.thumb_path !~ v_path_re then
    raise exception 'Photos must be stored in your own folder' using errcode = '42501';
  end if;
end $$;

create or replace function private.log_bundle(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('log', to_jsonb(l), 'beer', to_jsonb(b), 'venue', to_jsonb(v))
  from public.logs l
  join public.beers b on b.id = l.beer_id
  left join public.venues v on v.id = l.venue_id
  where l.id = p_id;
$$;

-- ===================================================================
-- API: reading
-- ===================================================================
-- Everything the app needs, or (with p_since) everything changed since then.
-- Deleted logs come back with deleted_at set so phones can drop them.
create or replace function public.get_snapshot(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_member();
  return jsonb_build_object(
    'server_time', now(),
    'full', p_since is null,
    'settings', (select to_jsonb(s) from public.settings s where s.id = 1),
    'profiles', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at) from public.profiles p), '[]'::jsonb),
    'beers', coalesce((
      select jsonb_agg(to_jsonb(b)) from public.beers b
      where p_since is null or b.updated_at >= p_since), '[]'::jsonb),
    'venues', coalesce((
      select jsonb_agg(to_jsonb(v)) from public.venues v
      where p_since is null or v.updated_at >= p_since), '[]'::jsonb),
    'logs', coalesce((
      select jsonb_agg(to_jsonb(l)) from public.logs l
      where (p_since is null and l.deleted_at is null)
         or (p_since is not null and l.updated_at >= p_since)), '[]'::jsonb)
  );
end $$;

-- ===================================================================
-- API: writing
-- ===================================================================
create or replace function public.log_beer(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_owner uuid;
  v_log public.logs;
begin
  if v_id is null then
    raise exception 'Missing log id' using errcode = '22023';
  end if;

  -- a retried upload: hand back what is already stored
  select user_id into v_owner from public.logs where id = v_id;
  if found then
    if v_owner <> v_uid then
      raise exception 'That log id belongs to someone else' using errcode = '42501';
    end if;
    return private.log_bundle(v_id);
  end if;

  v_log.id := v_id;
  v_log.user_id := v_uid;
  v_log.beer_id := private.resolve_beer(p -> 'beer', v_uid);
  v_log.venue_id := private.resolve_venue(p -> 'venue', v_uid);
  v_log.drunk_at := coalesce(nullif(p ->> 'drunk_at', '')::timestamptz, now());
  v_log.rating := (p ->> 'rating')::smallint;
  v_log.volume_ml := (p ->> 'volume_ml')::int;
  v_log.serve := nullif(p ->> 'serve', '');
  v_log.price_pence := nullif(p ->> 'price_pence', '')::int;
  v_log.note := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_log.photo_path := nullif(p ->> 'photo_path', '');
  v_log.thumb_path := nullif(p ->> 'thumb_path', '');
  -- coordinates are dropped for logs at someone's home
  if coalesce((p -> 'venue' ->> 'home')::boolean, false) then
    v_log.lat := null;
    v_log.lng := null;
    v_log.accuracy_m := null;
  else
    v_log.lat := nullif(p ->> 'lat', '')::double precision;
    v_log.lng := nullif(p ->> 'lng', '')::double precision;
    v_log.accuracy_m := nullif(p ->> 'accuracy_m', '')::real;
  end if;

  perform private.validate_log(v_log, v_uid);

  insert into public.logs (
    id, user_id, beer_id, venue_id, drunk_at, rating, volume_ml, serve,
    price_pence, note, photo_path, thumb_path, lat, lng, accuracy_m
  ) values (
    v_log.id, v_log.user_id, v_log.beer_id, v_log.venue_id, v_log.drunk_at, v_log.rating,
    v_log.volume_ml, v_log.serve, v_log.price_pence, v_log.note, v_log.photo_path,
    v_log.thumb_path, v_log.lat, v_log.lng, v_log.accuracy_m
  )
  on conflict (id) do nothing;

  select user_id into v_owner from public.logs where id = v_id;
  if v_owner <> v_uid then
    raise exception 'That log id belongs to someone else' using errcode = '42501';
  end if;
  return private.log_bundle(v_id);
end $$;

create or replace function public.update_log(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_log public.logs;
begin
  select * into v_log from public.logs where id = v_id for update;
  if not found or v_log.deleted_at is not null then
    raise exception 'That log no longer exists' using errcode = 'P0002';
  end if;
  if v_log.user_id <> v_uid then
    raise exception 'You can only change your own logs' using errcode = '42501';
  end if;

  if p ? 'beer' then v_log.beer_id := private.resolve_beer(p -> 'beer', v_uid); end if;
  if p ? 'venue' then
    v_log.venue_id := private.resolve_venue(p -> 'venue', v_uid);
    if coalesce((p -> 'venue' ->> 'home')::boolean, false) then
      v_log.lat := null;
      v_log.lng := null;
      v_log.accuracy_m := null;
    end if;
  end if;
  if p ? 'rating' then v_log.rating := (p ->> 'rating')::smallint; end if;
  if p ? 'volume_ml' then v_log.volume_ml := (p ->> 'volume_ml')::int; end if;
  if p ? 'serve' then v_log.serve := nullif(p ->> 'serve', ''); end if;
  if p ? 'price_pence' then v_log.price_pence := nullif(p ->> 'price_pence', '')::int; end if;
  if p ? 'note' then v_log.note := nullif(btrim(coalesce(p ->> 'note', '')), ''); end if;
  if p ? 'drunk_at' then v_log.drunk_at := (p ->> 'drunk_at')::timestamptz; end if;
  if p ? 'photo_path' then v_log.photo_path := nullif(p ->> 'photo_path', ''); end if;
  if p ? 'thumb_path' then v_log.thumb_path := nullif(p ->> 'thumb_path', ''); end if;

  perform private.validate_log(v_log, v_uid);

  update public.logs set
    beer_id = v_log.beer_id, venue_id = v_log.venue_id, rating = v_log.rating,
    volume_ml = v_log.volume_ml, serve = v_log.serve, price_pence = v_log.price_pence,
    note = v_log.note, drunk_at = v_log.drunk_at, photo_path = v_log.photo_path,
    thumb_path = v_log.thumb_path, lat = v_log.lat, lng = v_log.lng, accuracy_m = v_log.accuracy_m
  where id = v_id;

  return private.log_bundle(v_id);
end $$;

create or replace function public.delete_log(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_owner uuid;
begin
  select user_id into v_owner from public.logs where id = p_id and deleted_at is null;
  if not found then
    raise exception 'That log no longer exists' using errcode = 'P0002';
  end if;
  if v_owner <> v_uid then
    raise exception 'You can only delete your own logs' using errcode = '42501';
  end if;
  update public.logs set deleted_at = now() where id = p_id;
  return jsonb_build_object('id', p_id, 'deleted', true);
end $$;

-- Anyone in the group can tidy the shared beer list.
create or replace function public.update_beer(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_beer public.beers;
begin
  select * into v_beer from public.beers where id = nullif(p ->> 'id', '')::uuid for update;
  if not found then
    raise exception 'That beer does not exist' using errcode = 'P0002';
  end if;
  if v_beer.merged_into is not null then
    raise exception 'That beer was merged into another one' using errcode = '22023';
  end if;

  if p ? 'name' then v_beer.name := btrim(coalesce(p ->> 'name', '')); end if;
  if p ? 'brewery' then v_beer.brewery := btrim(coalesce(p ->> 'brewery', '')); end if;
  if p ? 'style' then v_beer.style := nullif(btrim(coalesce(p ->> 'style', '')), ''); end if;
  if p ? 'abv' then v_beer.abv := round(nullif(p ->> 'abv', '')::numeric, 1); end if;
  if v_beer.name = '' or v_beer.brewery = '' then
    raise exception 'A beer needs a name and a brewery' using errcode = '22023';
  end if;

  begin
    update public.beers
    set name = v_beer.name, brewery = v_beer.brewery, style = v_beer.style, abv = v_beer.abv
    where id = v_beer.id;
  exception when unique_violation then
    raise exception 'Another beer already has that brewery and name. Merge them instead.'
      using errcode = '23505';
  end;

  return (select to_jsonb(b) from public.beers b where b.id = v_beer.id);
end $$;

-- Moves every log of p_from onto p_into and retires p_from.
create or replace function public.merge_beers(p_from uuid, p_into uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_from uuid := private.follow_merges(p_from);
  v_into uuid := private.follow_merges(p_into);
begin
  if v_from is null or v_into is null then
    raise exception 'That beer does not exist' using errcode = 'P0002';
  end if;
  if v_from = v_into then
    raise exception 'Those are already the same beer' using errcode = '22023';
  end if;

  update public.logs set beer_id = v_into where beer_id = v_from;
  update public.beers set merged_into = v_into where merged_into = v_from;
  update public.beers set merged_into = v_into, merged_by = v_uid, merged_at = now() where id = v_from;
  update public.beers t
  set style = coalesce(t.style, f.style), abv = coalesce(t.abv, f.abv)
  from public.beers f
  where t.id = v_into and f.id = v_from;

  return jsonb_build_object(
    'beer', (select to_jsonb(b) from public.beers b where b.id = v_into),
    'merged', (select to_jsonb(b) from public.beers b where b.id = v_from)
  );
end $$;

create or replace function public.update_venue(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_venue public.venues;
begin
  select * into v_venue from public.venues where id = nullif(p ->> 'id', '')::uuid for update;
  if not found then
    raise exception 'That place does not exist' using errcode = 'P0002';
  end if;
  if v_venue.kind = 'home' and v_venue.created_by <> v_uid then
    raise exception 'You can only rename your own home' using errcode = '42501';
  end if;
  if p ? 'name' then v_venue.name := left(btrim(coalesce(p ->> 'name', '')), 120); end if;
  if v_venue.name = '' then
    raise exception 'A place needs a name' using errcode = '22023';
  end if;
  update public.venues set name = v_venue.name where id = v_venue.id;
  return (select to_jsonb(v) from public.venues v where v.id = v_venue.id);
end $$;

create or replace function public.update_profile(p_display_name text, p_colour_slot int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
begin
  update public.profiles
  set display_name = coalesce(nullif(left(btrim(coalesce(p_display_name, '')), 24), ''), display_name),
      colour_slot = coalesce(p_colour_slot, colour_slot)
  where id = v_uid;
  return (select to_jsonb(p) from public.profiles p where p.id = v_uid);
end $$;

-- The rules can be changed by anyone until the challenge starts, then they
-- lock (fix them in the Supabase SQL editor if you really must).
create or replace function public.update_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_s public.settings;
  v_members int;
begin
  select * into v_s from public.settings where id = 1 for update;
  if now() >= v_s.starts_at then
    raise exception 'The rules are locked because the challenge has started' using errcode = '42501';
  end if;

  if p ? 'challenge_name' then v_s.challenge_name := btrim(p ->> 'challenge_name'); end if;
  if p ? 'target' then v_s.target := (p ->> 'target')::int; end if;
  if p ? 'starts_at' then v_s.starts_at := (p ->> 'starts_at')::timestamptz; end if;
  if p ? 'ends_at' then v_s.ends_at := (p ->> 'ends_at')::timestamptz; end if;
  if p ? 'timezone' then
    v_s.timezone := p ->> 'timezone';
    perform now() at time zone v_s.timezone; -- errors on an unknown zone
  end if;
  if p ? 'min_volume_ml' then v_s.min_volume_ml := (p ->> 'min_volume_ml')::int; end if;
  if p ? 'count_alcohol_free' then v_s.count_alcohol_free := (p ->> 'count_alcohol_free')::boolean; end if;
  if p ? 'count_cider' then v_s.count_cider := (p ->> 'count_cider')::boolean; end if;
  if p ? 'photo_required' then v_s.photo_required := (p ->> 'photo_required')::boolean; end if;
  if p ? 'max_members' then
    v_s.max_members := (p ->> 'max_members')::int;
    select count(*) into v_members from public.profiles;
    if v_s.max_members < v_members then
      raise exception 'There are already % members', v_members using errcode = '22023';
    end if;
  end if;

  update public.settings set
    challenge_name = v_s.challenge_name, target = v_s.target, starts_at = v_s.starts_at,
    ends_at = v_s.ends_at, timezone = v_s.timezone, min_volume_ml = v_s.min_volume_ml,
    count_alcohol_free = v_s.count_alcohol_free, count_cider = v_s.count_cider,
    photo_required = v_s.photo_required, max_members = v_s.max_members, updated_by = v_uid
  where id = 1;

  return (select to_jsonb(s) from public.settings s where s.id = 1);
end $$;

-- ===================================================================
-- Row level security: members read everything, nobody writes directly
-- ===================================================================
alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.beers enable row level security;
alter table public.venues enable row level security;
alter table public.logs enable row level security;

create policy "members read" on public.profiles for select to authenticated using ((select public.is_member()));
create policy "members read" on public.settings for select to authenticated using ((select public.is_member()));
create policy "members read" on public.beers for select to authenticated using ((select public.is_member()));
create policy "members read" on public.venues for select to authenticated using ((select public.is_member()));
create policy "members read" on public.logs for select to authenticated using ((select public.is_member()));

grant usage on schema public to anon, authenticated;
revoke all on public.profiles, public.settings, public.beers, public.venues, public.logs from anon, authenticated;
grant select on public.profiles, public.settings, public.beers, public.venues, public.logs to authenticated;

revoke all on all tables in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

revoke execute on function
  public.is_member(),
  public.check_invite(text),
  public.get_snapshot(timestamptz),
  public.log_beer(jsonb),
  public.update_log(jsonb),
  public.delete_log(uuid),
  public.update_beer(jsonb),
  public.merge_beers(uuid, uuid),
  public.update_venue(jsonb),
  public.update_profile(text, int),
  public.update_settings(jsonb)
from public, anon;

grant execute on function public.check_invite(text) to anon, authenticated;
grant execute on function
  public.is_member(),
  public.get_snapshot(timestamptz),
  public.log_beer(jsonb),
  public.update_log(jsonb),
  public.delete_log(uuid),
  public.update_beer(jsonb),
  public.merge_beers(uuid, uuid),
  public.update_venue(jsonb),
  public.update_profile(text, int),
  public.update_settings(jsonb)
to authenticated;

-- ===================================================================
-- Photo storage: private bucket, members see all photos, you can only
-- write inside your own folder (<your user id>/...).
-- ===================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "beer1000 members read photos" on storage.objects;
drop policy if exists "beer1000 upload own photos" on storage.objects;
drop policy if exists "beer1000 update own photos" on storage.objects;
drop policy if exists "beer1000 delete own photos" on storage.objects;

create policy "beer1000 members read photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'photos' and (select public.is_member()));

create policy "beer1000 upload own photos" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (select public.is_member())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "beer1000 update own photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "beer1000 delete own photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
