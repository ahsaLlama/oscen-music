-- =====================================================================
-- OSCEN: DATABASE SCHEMA + PERMISSIONS  (run once in Supabase > SQL Editor)
-- =====================================================================
-- Supabase already provides auth.users (emails + password hashes). We never
-- touch that table directly; instead we keep our own "profiles" table, one row
-- per user, holding what Supabase doesn't know about (name, ROLE).
--
-- SECURITY MODEL: the browser holds a public "anon" key that anyone can read in
-- DevTools, so the browser is NEVER trusted. Row Level Security (RLS) makes
-- Postgres itself check, on every query, who is asking and what they may see.
-- Hiding a nav tab is cosmetic; the policies below are the real lock.
-- =====================================================================

-- ---------- 1. PROFILES: who everyone is, and what role they hold ----------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade, -- same id as the login account; deleting the account deletes the profile
  full_name  text not null default '',
  role       text not null default 'student' check (role in ('student','tutor','admin')), -- only these three values are possible
  created_at timestamptz not null default now()
);

-- ---------- 2. SERVICES: what you sell ----------
-- Prices are stored in PENCE (integers). Never store money as decimals:
-- 15.00 becomes 1500, so rounding errors are impossible. Stripe also uses pence.
create table public.services (
  id                    serial primary key,
  name                  text not null unique,
  price_in_person_pence integer not null,
  price_online_pence    integer            -- NULL = no online option (your site says only some products have one)
);

-- ---------- 3. BOOKINGS: one row per lesson ----------
create table public.bookings (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles(id),
  tutor_id    uuid not null references public.profiles(id),
  service_id  integer not null references public.services(id),
  starts_at   timestamptz not null,
  mode        text not null check (mode in ('in_person','online')),
  -- pending = slot held, not paid | paid = Stripe confirmed | cancelled | completed
  status      text not null default 'pending' check (status in ('pending','paid','cancelled','completed')),
  notes       text,                         -- tutor's lesson notes
  created_at  timestamptz not null default now()
);
create index on public.bookings (student_id);   -- speeds up "My Bookings"
create index on public.bookings (tutor_id);     -- speeds up "Tutor Dashboard"

-- ---------- 4. HELPER FUNCTIONS ----------
-- Policies need to ask "what role is the caller?". A normal query on profiles
-- from inside a profiles policy would loop forever, so these run as
-- "security definer" (they bypass RLS for this one lookup only).
create function public.my_role() returns text
language sql security definer set search_path = public stable
as $$ select role from public.profiles where id = auth.uid() $$;

create function public.is_admin() returns boolean
language sql security definer set search_path = public stable
as $$ select coalesce(public.my_role() = 'admin', false) $$;

-- ---------- 5. AUTO-CREATE A PROFILE ON SIGNUP ----------
-- Fires when a new login account is created. The role is ALWAYS 'student'.
-- We ignore any role sent from the browser, otherwise anyone could sign up as
-- an admin by editing the request. Promote tutors/admins yourself.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 6. TURN ON RLS (on with no policy = access denied by default) ----------
alter table public.profiles enable row level security;
alter table public.services enable row level security;
alter table public.bookings enable row level security;

-- ---------- 7. POLICIES: PROFILES ----------
create policy "read own profile or admin reads all" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

-- Users may edit their own row, but "with check" insists the role stays what it
-- already was. This stops a student promoting themselves.
create policy "edit own profile, never own role" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role());

create policy "admin edits any profile (incl. roles)" on public.profiles
  for update using (public.is_admin()) with check (public.is_admin());

-- Students need to see tutor names on the booking page.
create policy "signed-in users can see tutors" on public.profiles
  for select using (role = 'tutor' and auth.uid() is not null);

-- ---------- 8. POLICIES: SERVICES ----------
create policy "anyone can view services" on public.services for select using (true);
create policy "admin manages services" on public.services
  for all using (public.is_admin()) with check (public.is_admin());

-- ---------- 9. POLICIES: BOOKINGS ----------
create policy "student sees own bookings" on public.bookings
  for select using (student_id = auth.uid());
create policy "tutor sees bookings assigned to them" on public.bookings
  for select using (tutor_id = auth.uid());
create policy "admin sees all bookings" on public.bookings
  for select using (public.is_admin());

-- Students may create a booking only for themselves and only as 'pending'.
-- They cannot mark it paid: only the Stripe webhook can, using the server-side
-- service_role key, which bypasses RLS.
create policy "student creates own pending booking" on public.bookings
  for insert with check (student_id = auth.uid() and status = 'pending');

-- Tutors may add notes / mark complete on their own lessons.
create policy "tutor updates own lessons" on public.bookings
  for update using (tutor_id = auth.uid()) with check (tutor_id = auth.uid());
create policy "admin updates any booking" on public.bookings
  for update using (public.is_admin()) with check (public.is_admin());

-- ---------- 10. STARTER DATA (matches your index.html) ----------
insert into public.services (name, price_in_person_pence, price_online_pence) values
  ('Piano',        1500, null),   -- your page shows no online price for Piano; add one here if you offer it
  ('Music Theory', 1500, 1000),
  ('Composition',  1500, 1000);

-- ---------- 11. MAKE YOURSELF ADMIN (after signing up on the site) ----------
-- update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR@EMAIL');
