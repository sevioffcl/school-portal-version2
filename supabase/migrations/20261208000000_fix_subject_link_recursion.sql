-- Fix "infinite recursion detected in policy for relation subject_classes" when creating or linking a subject.
-- The insert check read subjects, whose read policy reads subject_classes again. The existing security definer
-- helper owns_subject(p_subject_id) checks ownership without going through the subjects policies.

drop policy if exists "subject classes insert" on public.subject_classes;
create policy "subject classes insert" on public.subject_classes
    for insert to authenticated
    with check (public.is_class_teacher(class_id) and public.owns_subject(subject_id));
