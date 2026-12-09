-- Beer 1000 - a place typed in by hand gets linked to the map.
--
-- Venues match on their OpenStreetMap type/id (0001), so a place typed in by
-- hand (when the map services were down, say) was never recognised again: once
-- the map worked, the same pub was listed twice, and picking the map's copy
-- made a second venue. The app now lists the group's typed place in place of
-- the map's copy (same name, close by) and, when it's picked, sends both: the
-- venue's id and the map place. This private.resolve_venue is the one in 0001
-- plus that link:
--
-- * Only a venue with no map link yet, never Home, and only while no other
--   venue has that map place (else the venue stays as it was).
-- * A venue that has a position is only linked to a map place within 500 m of
--   it (the app asks for 150 m), so a slip can't move a pub across town.
-- * The venue takes the map's position (a typed place was pinned where a phone
--   was, or nowhere), the map's address if it had none, and the map's kind if
--   it was "other". Its name stays: the group chose it, and it can be renamed.
-- * Linking is best effort: it can never stop a log from saving.

create or replace function private.resolve_venue(p jsonb, p_uid uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_name text;
  v_kind text;
  v_osm_type text;
  v_osm_id bigint;
  v_venue public.venues;
  v_lat double precision;
  v_lng double precision;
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
    select * into v_venue from public.venues where id = (p ->> 'id')::uuid;
    if found then
      -- new in 0004: a venue picked as a map place takes that place's link
      if v_venue.osm_id is null and v_venue.kind <> 'home'
         and p ->> 'osm_type' in ('node', 'way', 'relation')
         and jsonb_typeof(p -> 'osm_id') = 'number' then
        begin
          v_osm_type := p ->> 'osm_type';
          v_osm_id := (p ->> 'osm_id')::bigint;
          if jsonb_typeof(p -> 'lat') = 'number' and jsonb_typeof(p -> 'lng') = 'number' then
            v_lat := (p ->> 'lat')::double precision;
            v_lng := (p ->> 'lng')::double precision;
          end if;
          if v_osm_id > 0
             and v_lat between -90 and 90 and v_lng between -180 and 180
             and not exists (select 1 from public.venues where osm_type = v_osm_type and osm_id = v_osm_id)
             and (v_venue.lat is null or v_venue.lng is null
                  or 2 * 6371000 * asin(least(1, sqrt(
                       power(sin(radians(v_lat - v_venue.lat) / 2), 2)
                       + cos(radians(v_venue.lat)) * cos(radians(v_lat)) * power(sin(radians(v_lng - v_venue.lng) / 2), 2)))) <= 500) then
            update public.venues set
              osm_type = v_osm_type,
              osm_id = v_osm_id,
              lat = v_lat,
              lng = v_lng,
              address = coalesce(address, left(nullif(btrim(coalesce(p ->> 'address', '')), ''), 200)),
              kind = case
                when kind = 'other' and p ->> 'kind' in ('pub', 'bar', 'brewery', 'restaurant', 'club', 'shop', 'hotel')
                then p ->> 'kind' else kind end
            where id = v_venue.id and osm_id is null;
          end if;
        exception when unique_violation or check_violation or invalid_text_representation or numeric_value_out_of_range then
          null; -- leave the venue as it was
        end;
      end if;
      return v_venue.id;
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
