-- Class permissions and one-class-per-student enrollment.
-- 1. "Posts tasks" (can_assignments) works on its own, without also ticking Officer.
-- 2. New "Posts announcements" permission (can_announcements).
-- 3. A student can be enrolled in only one class; students cannot edit their own membership row.

-- New per-student permission: may post announcements to their class.
alter table public.class_members
    add column if not exists can_announcements boolean not null default false;

-- Keep current behaviour for officers who could already post (they posted announcements via can_assignments).
update public.class_members set can_announcements = true
where is_officer and can_assignments and not can_announcements;

-- True when the signed-in user has the teacher role.
create or replace function public.is_teacher()
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher');
$$;

-- Assignments: teachers, or students whose membership has can_assignments.
drop policy if exists "assignments permitted students insert" on public.assignments;
create policy "assignments permitted students insert" on public.assignments
    for insert to authenticated
    with check (
        created_by = auth.uid()
        and exists (select 1 from public.class_members m
                    where m.class_id = assignments.class_id and m.student_id = auth.uid() and m.can_assignments)
    );

-- Restrictive policy: whatever other policies allow, inserting a task also needs teacher or can_assignments.
drop policy if exists "assignments insert gate" on public.assignments;
create policy "assignments insert gate" on public.assignments
    as restrictive for insert to authenticated
    with check (
        public.is_teacher()
        or exists (select 1 from public.class_members m
                   where m.class_id = assignments.class_id and m.student_id = auth.uid() and m.can_assignments)
    );

-- Announcements: teachers anywhere; students only to their class and only with can_announcements.
drop policy if exists "announcements permitted students insert" on public.announcements;
create policy "announcements permitted students insert" on public.announcements
    for insert to authenticated
    with check (
        created_by = auth.uid()
        and exists (select 1 from public.class_members m
                    where m.class_id = announcements.class_id and m.student_id = auth.uid() and m.can_announcements)
    );

-- Restrictive policy: the same kind of extra check for announcements.
drop policy if exists "announcements insert gate" on public.announcements;
create policy "announcements insert gate" on public.announcements
    as restrictive for insert to authenticated
    with check (
        public.is_teacher()
        or exists (select 1 from public.class_members m
                   where m.class_id = announcements.class_id and m.student_id = auth.uid() and m.can_announcements)
    );

-- One class per student. Fails loudly instead of deleting data if someone is already in two classes.
do $$
begin
    if exists (select student_id from public.class_members group by student_id having count(*) > 1) then
        raise exception 'Some students are in more than one class. Remove the extra memberships, then run this migration again.';
    end if;
end $$;

-- The database itself refuses a second class for the same student.
create unique index if not exists class_members_one_class_per_student
    on public.class_members (student_id);

-- Trigger on class memberships:
-- - joining: clear error if the student is already in another class;
-- - updating: a membership cannot move to another class or student, and students cannot change their own permissions.
create or replace function public.class_members_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        -- Runs before ON CONFLICT DO NOTHING, so join_class cannot silently "succeed" for a second class.
        if exists (select 1 from public.class_members
                   where student_id = new.student_id and class_id <> new.class_id) then
            raise exception 'You are already enrolled in a class. Students can join only one class.';
        end if;
        return new;
    end if;

    if new.class_id <> old.class_id or new.student_id <> old.student_id then
        raise exception 'Class membership cannot be moved. Remove it and join again instead.';
    end if;
    if auth.uid() = old.student_id then
        raise exception 'Students cannot change their own class permissions.';
    end if;
    return new;
end;
$$;

-- Run the guard before every insert and update.
drop trigger if exists class_members_guard on public.class_members;
create trigger class_members_guard
    before insert or update on public.class_members
    for each row execute function public.class_members_guard();
