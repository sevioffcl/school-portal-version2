-- Class access: a teacher sees and manages only the classes they own, co-teach, or teach a subject in.
-- 1. A leftover policy let every teacher read every class. With it, a teacher could open someone else's class,
--    and its task form posted to their own sections instead. "classes read" (is_class_teacher or is_class_member)
--    already covers everyone who should see a class.
-- 2. class_teacher_list skipped co-teachers added by email (class_teachers), so they never showed in the Teachers tab.

drop policy if exists "Teachers can view class list" on public.classes;

create or replace function public.class_teacher_list(p_class uuid)
returns table (teacher_id uuid, full_name text, is_owner boolean)
language sql stable security definer set search_path = public as $$
    select p.id, coalesce(nullif(p."Username"::text, ''), p.full_name::text, 'unknown'), t.is_owner
    from (
        select c.owner_id as id, true as is_owner from classes c where c.id = p_class
        union
        select ct.teacher_id, false from class_teachers ct where ct.class_id = p_class
        union
        select s.teacher_id, false from subjects s join subject_classes sc on sc.subject_id = s.id where sc.class_id = p_class
    ) t
    join profiles p on p.id = t.id
    where is_class_teacher(p_class)
      -- The owner appears once, as owner, even if they also teach a subject here.
      and (t.is_owner or t.id <> (select owner_id from classes where id = p_class));
$$;
