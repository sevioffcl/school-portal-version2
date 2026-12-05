-- Anonymous reports (reports.js). Students can submit reports anonymously and later choose to share their name.
-- Students only ever see their own reports; teachers read and update them through the functions below,
-- which hide the reporter's identity on anonymous reports.

-- When a student chose to reveal their name on an anonymous report (null = never shared).
alter table public.reports add column if not exists name_shared_at timestamptz;

-- True when the signed-in user has the teacher role.
create or replace function public.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher');
$$;

-- On insert, the reporter is always the signed-in user, and status, teacher response and name sharing start empty.
create or replace function public.reports_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    new.submitted_by := auth.uid();
    new.status := 'New';
    new.response := null;
    new.name_shared_at := null;
    return new;
end;
$$;

-- Run the guard before every new report.
drop trigger if exists reports_guard on public.reports;
create trigger reports_guard
    before insert on public.reports
    for each row execute function public.reports_guard();

-- Row level security. Remove every old policy on reports first, so only the two below remain.
alter table public.reports enable row level security;

do $$
declare
    pol record;
begin
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'reports' loop
        execute format('drop policy %I on public.reports', pol.policyname);
    end loop;
end;
$$;

-- Students read only their own reports.
create policy "reports own read" on public.reports
    for select to authenticated
    using (submitted_by = auth.uid());

-- Students add reports only as themselves.
create policy "reports own insert" on public.reports
    for insert to authenticated
    with check (submitted_by = auth.uid());

-- Teacher inbox: every report with the reporter's name, which is null for anonymous reports.
-- The submitter id is removed, so teachers cannot find out who sent an anonymous report.
drop function if exists public.report_list();
create function public.report_list()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $$
    select (to_jsonb(r) - 'submitted_by')
        || jsonb_build_object('reporter_name', case when r.is_anonymous then null else p.full_name end)
    from public.reports r
    left join public.profiles p on p.id = r.submitted_by
    where public.is_teacher()
    order by r.created_at desc;
$$;

-- Teachers set a report's status and response.
drop function if exists public.update_report;
create function public.update_report(p_id text, p_status text, p_response text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if not public.is_teacher() then
        raise exception 'Only teachers can update reports';
    end if;

    update public.reports
    set status = p_status, response = nullif(p_response, '')
    where id::text = p_id;
end;
$$;

-- A student reveals their name on one of their own anonymous reports. Cannot be undone.
create or replace function public.share_report_name(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.reports
    set is_anonymous = false, name_shared_at = now()
    where id::text = p_id
      and submitted_by = auth.uid()
      and is_anonymous;

    if not found then
        raise exception 'Report not found or name already shared';
    end if;
end;
$$;

-- Only signed-in users may call these functions (each one checks the role inside).
revoke all on function public.report_list() from public, anon;
revoke all on function public.update_report(text, text, text) from public, anon;
revoke all on function public.share_report_name(text) from public, anon;
grant execute on function public.report_list() to authenticated;
grant execute on function public.update_report(text, text, text) to authenticated;
grant execute on function public.share_report_name(text) to authenticated;
