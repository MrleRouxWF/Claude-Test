-- Beer 1000 — beer lists: festival programmes, tap lists and wish lists that
-- the group pastes in, to see what's new to the group and log from.
--
-- * Lists are shared: everyone in the group can read, make, change and
--   delete any list (as with the beer list itself).
-- * The phone sends a whole list at once; saving replaces all its items.
-- * List items are not beers. Nothing here touches public.beers, so a list
--   never changes the count: an item becomes a beer only when someone logs
--   it, through log_beer as always.
-- * Deleting leaves a stub with deleted_at set, so other phones hear of it.
-- * Like 0001: no write grants on the tables; writes go through the
--   functions below, which call private.require_member().

create table public.beer_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  note text check (note is null or char_length(note) <= 500),
  item_count int not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index beer_lists_updated on public.beer_lists (updated_at);
create trigger touch before update on public.beer_lists for each row execute function private.touch_updated_at();

create table public.beer_list_items (
  list_id uuid not null references public.beer_lists (id) on delete cascade,
  pos int not null check (pos >= 0),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  brewery text not null check (char_length(btrim(brewery)) between 1 and 120),
  style text check (style is null or char_length(style) <= 40),
  abv numeric(4, 1) check (abv is null or (abv >= 0 and abv <= 70)),
  beer_key text not null,
  primary key (list_id, pos),
  unique (list_id, beer_key)
);

-- A list with its items, as the phone stores it.
create or replace function private.list_bundle(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(l) || jsonb_build_object('items', coalesce((
    select jsonb_agg(to_jsonb(i) - 'list_id' order by i.pos)
    from public.beer_list_items i
    where i.list_id = l.id), '[]'::jsonb))
  from public.beer_lists l
  where l.id = p_id;
$$;

-- ===================================================================
-- API
-- ===================================================================
-- Every list once, or (with p_since) the lists changed since then, deleted
-- ones included (with deleted_at set and no items) so phones can drop them.
create or replace function public.get_lists(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_member();
  return jsonb_build_object(
    'server_time', now(),
    'full', p_since is null,
    'lists', coalesce((
      select jsonb_agg(private.list_bundle(l.id) order by l.created_at)
      from public.beer_lists l
      where (p_since is null and l.deleted_at is null)
         or (p_since is not null and l.updated_at >= p_since)), '[]'::jsonb)
  );
end $$;

-- p: { id?, name, note?, items: [{ name, brewery, style?, abv? }, ...] }
-- Creates the list, or replaces an existing one. A beer listed twice (same
-- brewery + name, as beers are matched) is kept once, where it first appears.
create or replace function public.save_beer_list(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
  v_id uuid := coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid());
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_items jsonb := coalesce(p -> 'items', '[]'::jsonb);
  v_list public.beer_lists;
  v_item jsonb;
  v_n int := 0;
  v_pos int := 0;
  v_beer text;
  v_brewery text;
  v_style text;
  v_abv numeric;
begin
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'A list needs a name (up to 80 characters)' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'A list’s note can be up to 500 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'A list needs at least one beer' using errcode = '22023';
  end if;
  if jsonb_array_length(v_items) > 1000 then
    raise exception 'A list can hold up to 1,000 beers' using errcode = '22023';
  end if;

  select * into v_list from public.beer_lists where id = v_id for update;
  if found then
    if v_list.deleted_at is not null then
      raise exception 'That list was deleted' using errcode = 'P0002';
    end if;
    update public.beer_lists set name = v_name, note = v_note, updated_by = v_uid where id = v_id;
    delete from public.beer_list_items where list_id = v_id;
  else
    insert into public.beer_lists (id, name, note, created_by, updated_by) values (v_id, v_name, v_note, v_uid, v_uid);
  end if;

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_n := v_n + 1;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Beer %: not a beer', v_n using errcode = '22023';
    end if;
    v_beer := btrim(coalesce(v_item ->> 'name', ''));
    v_brewery := btrim(coalesce(v_item ->> 'brewery', ''));
    v_style := nullif(btrim(coalesce(v_item ->> 'style', '')), '');
    if v_beer = '' or v_brewery = '' then
      raise exception 'Beer %: needs a name and a brewery', v_n using errcode = '22023';
    end if;
    if char_length(v_beer) > 120 or char_length(v_brewery) > 120 or char_length(coalesce(v_style, '')) > 40 then
      raise exception 'Beer %: name or brewery too long', v_n using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(v_item -> 'abv'), 'null') not in ('null', 'number') then
      raise exception 'Beer %: ABV must be a number', v_n using errcode = '22023';
    end if;
    v_abv := round((v_item ->> 'abv')::numeric, 1);
    if v_abv is not null and (v_abv < 0 or v_abv > 70) then
      raise exception 'Beer %: ABV must be between 0 and 70', v_n using errcode = '22023';
    end if;

    insert into public.beer_list_items (list_id, pos, name, brewery, style, abv, beer_key)
    values (v_id, v_pos, v_beer, v_brewery, v_style, v_abv, private.beer_key(v_brewery, v_beer))
    on conflict (list_id, beer_key) do nothing;
    if found then
      v_pos := v_pos + 1;
    end if;
  end loop;

  update public.beer_lists set item_count = v_pos where id = v_id;
  return private.list_bundle(v_id);
end $$;

create or replace function public.delete_beer_list(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member();
begin
  update public.beer_lists
  set deleted_at = now(), updated_by = v_uid, item_count = 0
  where id = p_id and deleted_at is null;
  if not found then
    raise exception 'That list does not exist' using errcode = 'P0002';
  end if;
  delete from public.beer_list_items where list_id = p_id;
  return jsonb_build_object('id', p_id, 'deleted', true);
end $$;

-- ===================================================================
-- Security: members read; nobody writes to the tables directly
-- ===================================================================
alter table public.beer_lists enable row level security;
alter table public.beer_list_items enable row level security;

create policy "members read" on public.beer_lists for select to authenticated using ((select public.is_member()));
create policy "members read" on public.beer_list_items for select to authenticated using ((select public.is_member()));

revoke all on public.beer_lists, public.beer_list_items from anon, authenticated;
grant select on public.beer_lists, public.beer_list_items to authenticated;

revoke execute on function private.list_bundle(uuid) from public, anon, authenticated;
revoke execute on function
  public.get_lists(timestamptz),
  public.save_beer_list(jsonb),
  public.delete_beer_list(uuid)
from public, anon;
grant execute on function
  public.get_lists(timestamptz),
  public.save_beer_list(jsonb),
  public.delete_beer_list(uuid)
to authenticated;
