-- Staging-only: require students to complete first password setup before loading exam questions.
-- Matches the live staging database migration:
-- 20261223_staging_require_student_password_setup_for_questions_v1

create or replace function public.get_student_exam_questions(p_exam_id uuid)
returns table(id uuid, question_text text, options jsonb, marks integer, question_order integer)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_grade integer;
begin
  if v_uid is null then
    raise exception 'Student sign-in required';
  end if;

  select p.grade_level into v_grade
  from public.profiles p
  where p.id = v_uid
    and p.role = 'student'
    and p.school_id = 'CHELENQO'
    and p.must_change_password = false;

  if v_grade is null then
    raise exception 'Verified CHELENQO student account with completed password setup required';
  end if;

  if not exists (
    select 1
    from public.exams e
    where e.id = p_exam_id
      and e.is_published = true
      and e.grade_level = v_grade
      and e.approval_status in ('approved','published')
  ) then
    raise exception 'This examination is not available to this student';
  end if;

  return query
  select q.id, q.question_text, q.options, q.marks, q.question_order
  from public.exam_questions q
  where q.exam_id = p_exam_id
  order by q.question_order;
end;
$function$;

revoke all on function public.get_student_exam_questions(uuid) from public, anon;
grant execute on function public.get_student_exam_questions(uuid) to authenticated, service_role;
