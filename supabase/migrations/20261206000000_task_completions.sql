-- Task completion ("Mark as done") for the Classes page.
-- assignment_completions already exists (students insert/delete/read their own rows);
-- teachers could not read it, so class progress always showed 0%.

drop policy if exists "completions teacher read" on public.assignment_completions;
create policy "completions teacher read" on public.assignment_completions
    for select to authenticated
    using (exists (select 1 from public.assignments a
                   where a.id = assignment_completions.assignment_id and public.is_class_teacher(a.class_id)));

-- Students done per task, counting only students still in the class.
-- A function so the API row cap (students x tasks rows) cannot cut the totals short.
-- security invoker: the table policies above still decide what is counted.
create or replace function public.class_completion_counts(p_class uuid)
returns table (assignment_id uuid, done bigint)
language sql stable security invoker set search_path = public as $$
    select c.assignment_id, count(*)
    from assignment_completions c
    join assignments a on a.id = c.assignment_id
    join class_members m on m.class_id = a.class_id and m.student_id = c.student_id
    where a.class_id = p_class
    group by c.assignment_id;
$$;
