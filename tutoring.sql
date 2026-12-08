-- tutoring.sql: database setup for Tutoring Services (tutoring.js). Run once in the Supabase SQL editor;
-- safe to run again (it uses "if not exists" and drops old policies first).
-- Students' offers start as 'pending' and only appear to others once a teacher approves them.

-- One row per tutoring offer or session. Tutor name and role are copied in so listings show without extra lookups.
create table if not exists public.tutoring_listings (
    id uuid primary key default gen_random_uuid(),
    tutor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    tutor_name text not null default '',
    tutor_role text not null default 'student',
    subject text not null,
    topic text not null,
    meeting_time text not null,
    location text default '',
    slots integer check (slots is null or slots between 1 and 50),
    details text default '',
    status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    is_full boolean not null default false,
    created_at timestamptz not null default now()
);

-- True when the signed-in user has the teacher role. Shared by many policies in this project.
create or replace function public.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher');
$$;

-- Trigger that protects fields users must not set themselves:
-- - on insert: tutor, name and role come from the signed-in user; non-teachers always start as 'pending'.
-- - on update: tutor details and creation time never change; only teachers can change the status.
create or replace function public.tutoring_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    me public.profiles%rowtype;
begin
    select * into me from public.profiles where id = auth.uid();

    if tg_op = 'INSERT' then
        new.tutor_id := auth.uid();
        new.tutor_name := coalesce(me.full_name, '');
        new.tutor_role := coalesce(me.role, 'student');
        if me.role is distinct from 'teacher' then
            new.status := 'pending';
        end if;
    else
        new.tutor_id := old.tutor_id;
        new.tutor_name := old.tutor_name;
        new.tutor_role := old.tutor_role;
        new.created_at := old.created_at;
        if me.role is distinct from 'teacher' then
            new.status := old.status;
        end if;
    end if;

    return new;
end;
$$;

-- Run the guard before every insert and update.
drop trigger if exists tutoring_guard on public.tutoring_listings;
create trigger tutoring_guard
    before insert or update on public.tutoring_listings
    for each row execute function public.tutoring_guard();

-- Row level security: who may read and change listings.
alter table public.tutoring_listings enable row level security;

-- Read: approved listings, your own listings, or everything for teachers.
drop policy if exists "tutoring read" on public.tutoring_listings;
create policy "tutoring read" on public.tutoring_listings
    for select to authenticated
    using (status = 'approved' or tutor_id = auth.uid() or public.is_teacher());

-- Insert: only as yourself.
drop policy if exists "tutoring insert" on public.tutoring_listings;
create policy "tutoring insert" on public.tutoring_listings
    for insert to authenticated
    with check (tutor_id = auth.uid());

-- Update: teachers only (approve/reject, mark full).
drop policy if exists "tutoring update" on public.tutoring_listings;
create policy "tutoring update" on public.tutoring_listings
    for update to authenticated
    using (public.is_teacher())
    with check (public.is_teacher());

-- Delete: a teacher, or the tutor while their offer is not yet approved (cancel pending / remove rejected).
drop policy if exists "tutoring delete" on public.tutoring_listings;
create policy "tutoring delete" on public.tutoring_listings
    for delete to authenticated
    using (public.is_teacher() or (tutor_id = auth.uid() and status <> 'approved'));