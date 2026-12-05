-- Assignment instructions, teacher editing, total score and per-student scores.
-- Also: joining a class you are already in now fails with a clear message instead of silently "succeeding".

-- assignments.points already exists (unused until now); it is the total possible score.
alter table public.assignments add column if not exists instructions text;

alter table public.assignments drop constraint if exists assignments_points_positive;
alter table public.assignments add constraint assignments_points_positive check (points is null or points > 0);

-- Teachers of the class can edit its tasks (there was no UPDATE policy before).
drop policy if exists "assignments teacher edit" on public.assignments;
create policy "assignments teacher edit" on public.assignments
    for update to authenticated
    using (public.is_class_teacher(class_id))
    with check (public.is_class_teacher(class_id));

-- One score per student per task. Deleting the task or the student removes their scores.
create table if not exists public.assignment_scores (
    assignment_id uuid not null references public.assignments(id) on delete cascade,
    student_id uuid not null references auth.users(id) on delete cascade,
    score numeric not null check (score >= 0),
    primary key (assignment_id, student_id)
);

alter table public.assignment_scores enable row level security;

-- Students see only their own scores; class teachers see all scores for their class.
drop policy if exists "scores read" on public.assignment_scores;
create policy "scores read" on public.assignment_scores
    for select to authenticated
    using (
        student_id = auth.uid()
        or exists (select 1 from public.assignments a
                   where a.id = assignment_scores.assignment_id and public.is_class_teacher(a.class_id))
    );

-- Only class teachers write scores, only for enrolled students, and never above the task's total.
drop policy if exists "scores teacher write" on public.assignment_scores;
create policy "scores teacher write" on public.assignment_scores
    for all to authenticated
    using (
        exists (select 1 from public.assignments a
                where a.id = assignment_scores.assignment_id and public.is_class_teacher(a.class_id))
    )
    with check (
        exists (select 1 from public.assignments a
                join public.class_members m on m.class_id = a.class_id
                where a.id = assignment_scores.assignment_id
                  and public.is_class_teacher(a.class_id)
                  and m.student_id = assignment_scores.student_id
                  and a.points is not null
                  and assignment_scores.score <= a.points)
    );

-- Student joins a class by its code. Teachers cannot join; a wrong code or joining twice gives a clear error.
-- Returns the class name.
create or replace function public.join_class(p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare
    c classes%rowtype;
begin
    if is_teacher() then
        raise exception 'Teachers cannot join a class as students';
    end if;
    select * into c from classes where code = upper(trim(p_code));
    if not found then
        raise exception 'Invalid class code';
    end if;
    if exists (select 1 from class_members where class_id = c.id and student_id = auth.uid()) then
        raise exception 'You are already enrolled in %.', c.name;
    end if;
    -- A second class is rejected by class_members_guard / class_members_one_class_per_student (20261203).
    insert into class_members (class_id, student_id) values (c.id, auth.uid());
    return c.name;
end;
$$;
