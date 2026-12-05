-- Section (class) access for tasks and announcements.
-- A post sent to several sections is one row per section; post_group links those copies
-- so editing and deleting reach all of them. Reads and inserts are already limited to
-- the class's teachers and members by the existing "read" and "post" policies.

alter table public.assignments add column if not exists post_group uuid not null default gen_random_uuid();
alter table public.announcements add column if not exists post_group uuid not null default gen_random_uuid();
create index if not exists assignments_post_group on public.assignments (post_group);
create index if not exists announcements_post_group on public.announcements (post_group);

-- The sections the signed-in teacher teaches (owner, co-teacher, or via one of their subjects).
-- security invoker: the classes table's own read policies still apply.
create or replace function public.teaching_classes()
returns setof public.classes
language sql stable security invoker set search_path = public as $$
    select * from classes where is_class_teacher(id) order by name;
$$;

-- Before: any teacher could edit any announcement, or move it to a section they don't teach.
drop policy if exists "announcements pin" on public.announcements;
drop policy if exists "announcements teacher edit" on public.announcements;
create policy "announcements teacher edit" on public.announcements
    for update to authenticated
    using ((class_id is null and public.is_teacher()) or public.is_class_teacher(class_id))
    with check ((class_id is null and public.is_teacher()) or public.is_class_teacher(class_id));
