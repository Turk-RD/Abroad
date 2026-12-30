-- Paste this whole file into Supabase > SQL Editor and press Run. Run it once.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.friendships (
  requester uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  addressee uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
-- One row per pair of people, whoever asked first.
create unique index friendships_pair on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index friendships_addressee on public.friendships (addressee);

-- What each person has unlocked. lng and lat are the middle of the city, taken
-- from the app's city list. A person's own position is never stored here.
create table public.unlocks (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('country', 'region', 'city')),
  ref text not null check (char_length(ref) between 2 and 120),
  country text not null check (country ~ '^([0-9]{3}|XK)$'),
  name text not null check (char_length(name) between 1 and 120),
  lng numeric(6, 3) check (lng between -180 and 180),
  lat numeric(5, 3) check (lat between -90 and 90),
  source text not null check (source in ('location', 'manual')),
  created_at timestamptz not null default now(),
  primary key (user_id, kind, ref),
  check (split_part(ref, '/', 1) = country)
);

-- Built-in hidden gems a person has found. Private: friends only see a total.
create table public.finds (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  gem text not null check (gem ~ '^[a-z0-9-]{1,60}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, gem)
);

-- Gems people leave for their friends. The exact spot, name and note can only
-- be read through list_drops(), which hides them until the friend gets there.
create table public.drops (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  country text not null check (country ~ '^([0-9]{3}|XK)$'),
  city text not null check (char_length(city) between 1 and 120),
  clue text not null check (char_length(clue) between 1 and 200),
  name text not null check (char_length(name) between 1 and 80),
  note text not null default '' check (char_length(note) <= 500),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180)
);
create index drops_user on public.drops (user_id);

create table public.drop_finds (
  user_id uuid not null references public.profiles (id) on delete cascade,
  drop_id uuid not null references public.drops (id) on delete cascade,
  primary key (user_id, drop_id)
);
create index drop_finds_drop on public.drop_finds (drop_id);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  place text not null check (place ~ '^([0-9]{3}|XK)$'),
  spot text check (char_length(spot) between 1 and 80),
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 2000),
  start_date date,
  end_date date,
  photo_path text check (photo_path like user_id::text || '/%'),
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index posts_user on public.posts (user_id, created_at desc);

create table public.likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  primary key (post_id, user_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index comments_post on public.comments (post_id);

-- Functions ---------------------------------------------------------------

create function public.is_me_or_friend(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select other = auth.uid() or exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = auth.uid() and f.addressee = other)
        or (f.addressee = auth.uid() and f.requester = other)));
$$;

create function public.list_drops()
returns table (id uuid, user_id uuid, country text, city text, clue text, name text, note text,
  lat double precision, lng double precision, found boolean)
language sql stable security definer set search_path = '' as $$
  select d.id, d.user_id, d.country, d.city, d.clue,
    case when o.shown then d.name end, case when o.shown then d.note end,
    case when o.shown then d.lat else round(d.lat::numeric, 2)::double precision end,
    case when o.shown then d.lng else round(d.lng::numeric, 2)::double precision end,
    o.found
  from public.drops d
  cross join lateral (select exists (select 1 from public.drop_finds f where f.drop_id = d.id and f.user_id = auth.uid()) as found) x
  cross join lateral (select x.found, (x.found or d.user_id = auth.uid()) as shown) o
  where public.is_me_or_friend(d.user_id);
$$;

-- True, and remembered, when the person is within 150 m of a friend's gem.
create function public.open_drop(drop uuid, my_lat double precision, my_lng double precision) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  g public.drops;
  metres double precision;
begin
  select * into g from public.drops d where d.id = open_drop.drop and public.is_me_or_friend(d.user_id);
  if g.id is null or g.user_id = auth.uid() then return false; end if;
  metres := 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(my_lat - g.lat) / 2), 2)
    + cos(radians(g.lat)) * cos(radians(my_lat)) * power(sin(radians(my_lng - g.lng) / 2), 2))));
  if metres is null or metres > 150 then return false; end if;
  insert into public.drop_finds (user_id, drop_id) values (auth.uid(), g.id) on conflict do nothing;
  return true;
end;
$$;

create function public.gem_counts() returns table (user_id uuid, total bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, (select count(*) from public.finds f where f.user_id = p.id)
             + (select count(*) from public.drop_finds f where f.user_id = p.id)
  from public.profiles p
  where p.id = auth.uid() or p.id in (
    select case when f.requester = auth.uid() then f.addressee else f.requester end
    from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee));
$$;

create function public.handle_available(wanted text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where handle = wanted);
$$;

create function public.delete_my_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;

create function public.make_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, handle, name)
  values (new.id, new.raw_user_meta_data ->> 'handle', new.raw_user_meta_data ->> 'name');
  return new;
end;
$$;
create trigger make_profile after insert on auth.users
  for each row execute function public.make_profile();

revoke execute on function public.is_me_or_friend(uuid), public.handle_available(text),
  public.delete_my_account(), public.make_profile(), public.list_drops(), public.gem_counts(),
  public.open_drop(uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function public.is_me_or_friend(uuid), public.delete_my_account(), public.list_drops(), public.gem_counts(),
  public.open_drop(uuid, double precision, double precision) to authenticated;
grant execute on function public.handle_available(text) to anon, authenticated;

-- Who can do what ---------------------------------------------------------

revoke all on public.profiles, public.friendships, public.unlocks, public.finds, public.drops, public.drop_finds,
  public.posts, public.likes, public.comments
  from anon, authenticated;
grant select on public.profiles, public.friendships, public.unlocks, public.finds, public.posts, public.likes, public.comments to authenticated;
grant select (id, user_id) on public.drops to authenticated;
grant update (name) on public.profiles to authenticated;
grant insert (requester, addressee) on public.friendships to authenticated;
grant update (status) on public.friendships to authenticated;
grant delete on public.friendships to authenticated;
grant insert, update, delete on public.unlocks to authenticated;
grant insert, delete on public.finds, public.drops, public.posts, public.likes, public.comments to authenticated;

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.unlocks enable row level security;
alter table public.finds enable row level security;
alter table public.drops enable row level security;
alter table public.drop_finds enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;

-- Signed-in people can look up a username and display name, nothing more.
create policy "read names" on public.profiles for select to authenticated using (true);
create policy "rename myself" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "see my friendships" on public.friendships for select to authenticated
  using ((select auth.uid()) in (requester, addressee));
create policy "ask" on public.friendships for insert to authenticated
  with check (requester = (select auth.uid()));
create policy "accept what I was asked" on public.friendships for update to authenticated
  using (addressee = (select auth.uid())) with check (addressee = (select auth.uid()) and status = 'accepted');
create policy "leave or decline" on public.friendships for delete to authenticated
  using ((select auth.uid()) in (requester, addressee));

create policy "see mine and friends'" on public.unlocks for select to authenticated using (public.is_me_or_friend(user_id));
create policy "add mine" on public.unlocks for insert to authenticated with check (user_id = (select auth.uid()));
create policy "update mine" on public.unlocks for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "delete mine" on public.unlocks for delete to authenticated using (user_id = (select auth.uid()));

create policy "see mine" on public.finds for select to authenticated using (user_id = (select auth.uid()));
create policy "add mine" on public.finds for insert to authenticated with check (user_id = (select auth.uid()));
create policy "delete mine" on public.finds for delete to authenticated using (user_id = (select auth.uid()));

create policy "see mine" on public.drops for select to authenticated using (user_id = (select auth.uid()));
create policy "add mine" on public.drops for insert to authenticated with check (user_id = (select auth.uid()));
create policy "delete mine" on public.drops for delete to authenticated using (user_id = (select auth.uid()));

create policy "see mine and friends'" on public.posts for select to authenticated using (public.is_me_or_friend(user_id));
create policy "add mine" on public.posts for insert to authenticated with check (user_id = (select auth.uid()));
create policy "delete mine" on public.posts for delete to authenticated using (user_id = (select auth.uid()));

-- Likes and comments follow the post: if you can read it, you can react.
create policy "see on visible posts" on public.likes for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "like visible posts" on public.likes for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy "unlike" on public.likes for delete to authenticated using (user_id = (select auth.uid()));

create policy "see on visible posts" on public.comments for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "comment on visible posts" on public.comments for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy "delete my comment or any on my post" on public.comments for delete to authenticated
  using (user_id = (select auth.uid())
    or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid())));

-- Trip photos: a private bucket with one folder per person ----------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-photos', 'trip-photos', false, 5242880, array['image/jpeg']);

create policy "see my and friends' photos" on storage.objects for select to authenticated
  using (case when bucket_id = 'trip-photos'
    then public.is_me_or_friend(((storage.foldername(name))[1])::uuid) else false end);
create policy "upload my photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete my photos" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
