-- Beer 1000 - map places: pubs, bars and the like that the free map services
-- found, kept by the group so a phone can still list what's nearby when those
-- services are down.
--
-- * A phone shares what its lookup found only when someone logs a beer at a
--   place (never at Home or "No place"), so places around a home aren't shared.
-- * Only the places are kept: not who found them, nor where anyone was. The
--   day a place was last found is kept so places nobody finds any more lapse.
-- * Places are OpenStreetMap places, keyed like venues (osm_type, osm_id).
--   They are not venues: nothing here touches public.venues or the logs.
-- * Like 0001 and 0002: members read; writes only through the functions
--   below, which call private.require_member().

create table public.map_places (
  osm_type text not null check (osm_type in ('node', 'way', 'relation')),
  osm_id bigint not null check (osm_id > 0),
  name text not null check (char_length(name) between 1 and 120 and name = btrim(name)),
  kind text not null check (kind in ('pub', 'bar', 'brewery', 'restaurant', 'club', 'shop', 'hotel', 'other')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  address text check (address is null or char_length(address) between 1 and 200),
  seen_on date not null default current_date,
  primary key (osm_type, osm_id)
);
create index map_places_lat on public.map_places (lat);

-- ===================================================================
-- API
-- ===================================================================
-- p_places: [{ osm_type, osm_id, name, kind, lat, lng, address? }, ...], up to
-- 100: what one lookup found. New places are added and known ones refreshed.
-- A malformed place is skipped rather than refused, so one odd place can't
-- lose the rest. Places nobody has found for a year are dropped.
create or replace function public.save_map_places(p_places jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_place jsonb;
  v_address text;
  v_saved int := 0;
  v_skipped int := 0;
begin
  perform private.require_member();
  if jsonb_typeof(p_places) is distinct from 'array' then
    raise exception 'Places must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_places) > 100 then
    raise exception 'Up to 100 places at a time' using errcode = '22023';
  end if;

  for v_place in select value from jsonb_array_elements(p_places) loop
    begin
      if jsonb_typeof(v_place) is distinct from 'object'
         or jsonb_typeof(v_place -> 'osm_id') is distinct from 'number'
         or jsonb_typeof(v_place -> 'name') is distinct from 'string'
         or jsonb_typeof(v_place -> 'lat') is distinct from 'number'
         or jsonb_typeof(v_place -> 'lng') is distinct from 'number' then
        raise exception 'not a place' using errcode = '22023';
      end if;
      v_address := case when jsonb_typeof(v_place -> 'address') = 'string' then nullif(btrim(v_place ->> 'address'), '') end;
      if char_length(v_address) > 200 then
        v_address := null; -- a place is worth keeping without its address
      end if;
      -- the table's checks reject anything else that's wrong (kind, ranges, lengths)
      insert into public.map_places as m (osm_type, osm_id, name, kind, lat, lng, address, seen_on)
      values (
        v_place ->> 'osm_type',
        (v_place ->> 'osm_id')::bigint,
        btrim(v_place ->> 'name'),
        v_place ->> 'kind',
        (v_place ->> 'lat')::double precision,
        (v_place ->> 'lng')::double precision,
        v_address,
        current_date
      )
      on conflict (osm_type, osm_id) do update
      set name = excluded.name, kind = excluded.kind, lat = excluded.lat, lng = excluded.lng,
          address = excluded.address, seen_on = excluded.seen_on;
      v_saved := v_saved + 1;
    exception when others then
      v_skipped := v_skipped + 1;
    end;
  end loop;

  delete from public.map_places where seen_on < current_date - 365;
  return jsonb_build_object('saved', v_saved, 'skipped', v_skipped);
end $$;

-- Places within p_radius metres (50 to 1,000) of a position, nearest first,
-- at most 100. The position is used for the search and not kept.
create or replace function public.map_places_near(p_lat double precision, p_lng double precision, p_radius integer default 500)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_radius double precision := least(greatest(coalesce(p_radius, 500), 50), 1000);
  v_dlat double precision;
  v_dlng double precision;
begin
  perform private.require_member();
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'A position is needed' using errcode = '22023';
  end if;
  -- a box around the circle first (metres per degree of latitude: 111,195)
  v_dlat := v_radius / 111195.0;
  v_dlng := v_dlat / greatest(cos(radians(p_lat)), 0.01);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'osm_type', n.osm_type, 'osm_id', n.osm_id, 'name', n.name, 'kind', n.kind,
             'lat', n.lat, 'lng', n.lng, 'address', n.address) order by n.metres)
    from (
      select m.*, 2 * 6371000 * asin(least(1, sqrt(
               power(sin(radians(m.lat - p_lat) / 2), 2)
               + cos(radians(p_lat)) * cos(radians(m.lat)) * power(sin(radians(m.lng - p_lng) / 2), 2)))) as metres
      from public.map_places m
      where m.lat between p_lat - v_dlat and p_lat + v_dlat
        and m.lng between p_lng - v_dlng and p_lng + v_dlng
        and m.seen_on >= current_date - 365
      order by metres
      limit 100
    ) n
    where n.metres <= v_radius), '[]'::jsonb);
end $$;

-- ===================================================================
-- Security: members read; nobody writes to the table directly
-- ===================================================================
alter table public.map_places enable row level security;
create policy "members read" on public.map_places for select to authenticated using ((select public.is_member()));

revoke all on public.map_places from anon, authenticated;
grant select on public.map_places to authenticated;

revoke execute on function
  public.save_map_places(jsonb),
  public.map_places_near(double precision, double precision, integer)
from public, anon;
grant execute on function
  public.save_map_places(jsonb),
  public.map_places_near(double precision, double precision, integer)
to authenticated;
