create table if not exists public.student_id_counters (
  grade_level integer primary key check (grade_level in (9,10,11,12)),
  next_number integer not null check (next_number > 0)
);

alter table public.student_id_counters enable row level security;
revoke all on table public.student_id_counters from public, anon, authenticated;

insert into public.student_id_counters (grade_level, next_number)
select g.grade_level,
       coalesce(max(nullif(regexp_replace(p.student_code, '^CHS-' || lpad(g.grade_level::text,2,'0') || '-', ''), p.student_code)::integer), 0) + 1
from (values (9),(10),(11),(12)) as g(grade_level)
left join public.profiles p
  on p.student_code ~ ('^CHS-' || lpad(g.grade_level::text,2,'0') || '-[0-9]+$')
group by g.grade_level
on conflict (grade_level) do update
set next_number = greatest(public.student_id_counters.next_number, excluded.next_number);

create or replace function public.reserve_student_code_range(p_grade_level integer, p_count integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_start integer;
begin
  if p_grade_level not in (9,10,11,12) or p_count < 1 or p_count > 100 then
    raise exception 'Invalid student code reservation request';
  end if;

  insert into public.student_id_counters (grade_level, next_number)
  values (p_grade_level, p_count + 1)
  on conflict (grade_level) do update
    set next_number = public.student_id_counters.next_number + p_count
  returning next_number - p_count into v_start;

  return v_start;
end;
$$;

revoke all on function public.reserve_student_code_range(integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_student_code_range(integer, integer) to service_role;

create unique index if not exists profiles_student_code_unique
on public.profiles (student_code)
where student_code is not null;
