-- 1) Tutoring: students can no longer mark their approved listings full or remove them.
--    Only teachers update listings (approve/reject, mark full). Students may still cancel or remove
--    their own offers while they are pending or rejected.
drop policy if exists "tutoring update" on public.tutoring_listings;
create policy "tutoring update" on public.tutoring_listings
    for update to authenticated
    using (public.is_teacher())
    with check (public.is_teacher());

drop policy if exists "tutoring delete" on public.tutoring_listings;
create policy "tutoring delete" on public.tutoring_listings
    for delete to authenticated
    using (public.is_teacher() or (tutor_id = auth.uid() and status <> 'approved'));


-- 2) Evaluation survey: teachers list individual responses (no names, to keep answers anonymous)
--    and delete a whole response, comment included.
create or replace function public.survey_response_list(p_role text default null)
returns table (id public.survey_responses.id%type, role text, comment text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
    select r.id, r.role, r.comment, r.created_at
    from public.survey_responses r
    where public.is_teacher() and (p_role is null or r.role = p_role)
    order by r.created_at desc;
$$;

create or replace function public.survey_delete_response(p_id public.survey_responses.id%type)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if not public.is_teacher() then
        raise exception 'Only teachers can remove survey responses' using errcode = '42501';
    end if;
    delete from public.survey_responses where id = p_id;
    if not found then
        raise exception 'Response not found' using errcode = 'P0002';
    end if;
end;
$$;

revoke all on function public.survey_response_list from public, anon;
revoke all on function public.survey_delete_response from public, anon;
grant execute on function public.survey_response_list to authenticated;
grant execute on function public.survey_delete_response to authenticated;


-- 3) Student ID pictures: one image per user at id-photos/<user id>/id.
--    Private bucket (no public links); any signed-in portal user can view, only the owner can upload/replace/delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('id-photos', 'id-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "id photos read" on storage.objects;
create policy "id photos read" on storage.objects
    for select to authenticated
    using (bucket_id = 'id-photos');

drop policy if exists "id photos insert" on storage.objects;
create policy "id photos insert" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'id-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "id photos update" on storage.objects;
create policy "id photos update" on storage.objects
    for update to authenticated
    using (bucket_id = 'id-photos' and (storage.foldername(name))[1] = auth.uid()::text)
    with check (bucket_id = 'id-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "id photos delete" on storage.objects;
create policy "id photos delete" on storage.objects
    for delete to authenticated
    using (bucket_id = 'id-photos' and (storage.foldername(name))[1] = auth.uid()::text);
