create table public.galleries (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  client_name text not null,
  event_title text not null,
  event_date date not null,
  expires_at date,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.gallery_credentials (
  gallery_id uuid primary key references public.galleries(id) on delete cascade,
  access_code_hash text not null unique,
  phone_hash text unique
);

create table public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  storage_path text not null unique,
  original_name text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, gallery_id)
);

create table public.gallery_favorites (
  gallery_id uuid not null,
  photo_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, photo_id),
  foreign key (photo_id, gallery_id)
    references public.gallery_photos(id, gallery_id) on delete cascade
);

create table public.gallery_album_selections (
  gallery_id uuid not null,
  photo_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, photo_id),
  foreign key (photo_id, gallery_id)
    references public.gallery_photos(id, gallery_id) on delete cascade
);

create index gallery_photos_gallery_id_idx on public.gallery_photos(gallery_id);
create index gallery_favorites_gallery_id_idx on public.gallery_favorites(gallery_id);
create index gallery_album_selections_gallery_id_idx
  on public.gallery_album_selections(gallery_id);

create or replace function public.is_gallery_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role' = 'admin', false)
$$;

create or replace function public.can_access_gallery(target_gallery_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.galleries g
    where g.id = target_gallery_id
      and g.auth_user_id = (select auth.uid())
      and (g.expires_at is null or g.expires_at >= current_date)
  )
$$;

create or replace function public.can_access_gallery_path(folder_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.galleries g
    where g.id::text = folder_id
      and g.auth_user_id = (select auth.uid())
      and (g.expires_at is null or g.expires_at >= current_date)
  )
$$;

revoke all on function public.is_gallery_admin() from public;
revoke all on function public.can_access_gallery(uuid) from public;
revoke all on function public.can_access_gallery_path(text) from public;
grant execute on function public.is_gallery_admin() to authenticated;
grant execute on function public.can_access_gallery(uuid) to authenticated;
grant execute on function public.can_access_gallery_path(text) to authenticated;

grant select on public.galleries to authenticated;
grant update (expires_at) on public.galleries to authenticated;
grant select on public.gallery_photos to authenticated;
grant insert, delete on public.gallery_photos to authenticated;
grant select, insert, delete on public.gallery_favorites to authenticated;
grant select, insert, update, delete on public.gallery_album_selections to authenticated;
grant all on public.galleries, public.gallery_credentials, public.gallery_photos,
  public.gallery_favorites, public.gallery_album_selections to service_role;

alter table public.galleries enable row level security;
alter table public.gallery_credentials enable row level security;
alter table public.gallery_photos enable row level security;
alter table public.gallery_favorites enable row level security;
alter table public.gallery_album_selections enable row level security;

create policy "Clients and admins read galleries"
  on public.galleries for select to authenticated
  using (public.is_gallery_admin() or public.can_access_gallery(id));

create policy "Admins update galleries"
  on public.galleries for update to authenticated
  using (public.is_gallery_admin())
  with check (public.is_gallery_admin());

create policy "Gallery users and admins read photos"
  on public.gallery_photos for select to authenticated
  using (public.is_gallery_admin() or public.can_access_gallery(gallery_id));

create policy "Admins add photos"
  on public.gallery_photos for insert to authenticated
  with check (public.is_gallery_admin());

create policy "Admins update photos"
  on public.gallery_photos for update to authenticated
  using (public.is_gallery_admin())
  with check (public.is_gallery_admin());

create policy "Admins delete photos"
  on public.gallery_photos for delete to authenticated
  using (public.is_gallery_admin());

create policy "Gallery users and admins read favorites"
  on public.gallery_favorites for select to authenticated
  using (public.is_gallery_admin() or (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  ));

create policy "Clients add own favorites"
  on public.gallery_favorites for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  );

create policy "Clients remove own favorites"
  on public.gallery_favorites for delete to authenticated
  using (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  );

create policy "Gallery users and admins read album selections"
  on public.gallery_album_selections for select to authenticated
  using (public.is_gallery_admin() or (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  ));

create policy "Clients add own album selections"
  on public.gallery_album_selections for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  );

create policy "Clients update own album selections"
  on public.gallery_album_selections for update to authenticated
  using (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  )
  with check (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  );

create policy "Clients remove own album selections"
  on public.gallery_album_selections for delete to authenticated
  using (
    user_id = (select auth.uid())
    and public.can_access_gallery(gallery_id)
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'client-galleries',
  'client-galleries',
  false,
  52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Clients and admins read gallery storage"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'client-galleries'
    and (
      public.is_gallery_admin()
      or public.can_access_gallery_path((storage.foldername(name))[1])
    )
  );

create policy "Admins upload gallery photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'client-galleries'
    and public.is_gallery_admin()
  );

create policy "Admins update gallery photos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'client-galleries'
    and public.is_gallery_admin()
  )
  with check (
    bucket_id = 'client-galleries'
    and public.is_gallery_admin()
  );

create policy "Admins delete gallery photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'client-galleries'
    and public.is_gallery_admin()
  );
