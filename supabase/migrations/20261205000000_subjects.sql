-- Subjects: a teacher's subject (e.g. "Mathematics") linked to one or more classes.
-- Tasks and announcements can be tagged with a subject; posting from a subject sends one row per linked class.
-- Also: class_attendance_dates() lists the days that have a saved attendance sheet.
-- "if not exists" because an earlier prototype may already have made these tables.

create table if not exists public.subjects (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    created_at timestamptz not null default now()
);
alter table public.subjects add column if not exists created_at timestamptz not null default now();

create table if not exists public.subject_classes (
    subject_id uuid not null references public.subjects(id) on delete cascade,
    class_id uuid not null references public.classes(id) on delete cascade,
    primary key (subject_id, class_id)
);

alter table public.assignments add column if not exists subject_id uuid references public.subjects(id) on delete set null;
alter table public.announcements add column if not exists subject_id uuid references public.subjects(id) on delete set null;

alter table public.subjects enable row level security;
alter table public.subject_classes enable row level security;

-- Prototype policies. Permissive policies OR together, so these would widen the ones below
-- (e.g. linking a subject to a class the teacher doesn't teach). Replace them.
drop policy if exists "Teachers can assign their own subjects" on public.subject_classes;
drop policy if exists "Teachers can remove their own subject assignments" on public.subject_classes;
drop policy if exists "Users can view their class subjects" on public.subject_classes;
drop policy if exists "Students can view subjects in their classes" on public.subjects;
drop policy if exists "Teachers can create their own subjects" on public.subjects;
drop policy if exists "Teachers can delete their own subjects" on public.subjects;
drop policy if exists "Teachers can update their own subjects" on public.subjects;
drop policy if exists "Teachers can view their own subjects" on public.subjects;

-- A link is visible to the class's teachers and its students.
-- It must not reference subjects, or the two read policies would recurse.
drop policy if exists "subject classes read" on public.subject_classes;
create policy "subject classes read" on public.subject_classes
    for select to authenticated
    using (
        public.is_class_teacher(class_id)
        or exists (select 1 from public.class_members m
                   where m.class_id = subject_classes.class_id and m.student_id = auth.uid())
    );

-- Only the subject's owner links it, and only to a class they teach.
drop policy if exists "subject classes insert" on public.subject_classes;
create policy "subject classes insert" on public.subject_classes
    for insert to authenticated
    with check (
        public.is_class_teacher(class_id)
        and exists (select 1 from public.subjects s
                    where s.id = subject_classes.subject_id and s.teacher_id = auth.uid())
    );

-- Any teacher of the class may take a subject off it.
drop policy if exists "subject classes delete" on public.subject_classes;
create policy "subject classes delete" on public.subject_classes
    for delete to authenticated
    using (public.is_class_teacher(class_id));

-- Owners see their subjects; everyone else sees the ones linked to a class they can see.
drop policy if exists "subjects read" on public.subjects;
create policy "subjects read" on public.subjects
    for select to authenticated
    using (
        teacher_id = auth.uid()
        or exists (select 1 from public.subject_classes sc where sc.subject_id = subjects.id)
    );

drop policy if exists "subjects owner write" on public.subjects;
drop policy if exists "subjects owner insert" on public.subjects;
create policy "subjects owner insert" on public.subjects
    for insert to authenticated
    with check (teacher_id = auth.uid() and public.is_teacher());

drop policy if exists "subjects owner update" on public.subjects;
create policy "subjects owner update" on public.subjects
    for update to authenticated
    using (teacher_id = auth.uid())
    with check (teacher_id = auth.uid());

drop policy if exists "subjects owner delete" on public.subjects;
create policy "subjects owner delete" on public.subjects
    for delete to authenticated
    using (teacher_id = auth.uid());

-- A task or announcement may only carry a subject that is linked to its class.
drop policy if exists "assignments subject gate insert" on public.assignments;
create policy "assignments subject gate insert" on public.assignments
    as restrictive for insert to authenticated
    with check (subject_id is null or exists (select 1 from public.subject_classes sc
                where sc.subject_id = assignments.subject_id and sc.class_id = assignments.class_id));

drop policy if exists "assignments subject gate update" on public.assignments;
create policy "assignments subject gate update" on public.assignments
    as restrictive for update to authenticated
    using (true)
    with check (subject_id is null or exists (select 1 from public.subject_classes sc
                where sc.subject_id = assignments.subject_id and sc.class_id = assignments.class_id));

drop policy if exists "announcements subject gate insert" on public.announcements;
create policy "announcements subject gate insert" on public.announcements
    as restrictive for insert to authenticated
    with check (subject_id is null or exists (select 1 from public.subject_classes sc
                where sc.subject_id = announcements.subject_id and sc.class_id = announcements.class_id));

-- Days with a saved attendance sheet. security invoker: the attendance table's own policies still apply.
-- A function, not a client-side select, so the row cap cannot cut off older days.
create or replace function public.class_attendance_dates(p_class uuid)
returns table (att_date date, marked bigint)
language sql stable security invoker set search_path = public as $$
    select a.att_date::date, count(*) from attendance a
    where a.class_id = p_class
    group by 1
    order by 1 desc;
$$;
