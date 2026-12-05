-- Lets the student who sent a report, or a teacher, delete it (reports.js "Remove" button).

create or replace function public.delete_report(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    delete from public.reports
    where id::text = p_id
      and (submitted_by = auth.uid() or public.is_teacher());

    if not found then
        raise exception 'Report not found or not allowed';
    end if;
end;
$$;

-- Only signed-in users may call it.
revoke all on function public.delete_report(text) from public, anon;
grant execute on function public.delete_report(text) to authenticated;
