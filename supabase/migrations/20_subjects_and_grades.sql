-- =====================================================================
-- 20_subjects_and_grades.sql : matières par classe, affectation des enseignants, saisie réelle des notes
--  * subjects : matières de l'école ; class_subjects : matière d'une classe, maxima (période, examen), enseignant ;
--  * save_grades : seul point d'écriture des notes. Vérifie que l'enseignant est affecté à la matière,
--    contrôle les maxima, crée le bulletin de l'élève si besoin, recalcule totaux, pourcentages et rangs.
--  * Bulletin RDC : 6 évaluations par matière (p1, p2, ex1 = semestre 1 ; p3, p4, ex2 = semestre 2).
-- =====================================================================

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name varchar(120) not null,
  category varchar(60) not null default 'Général',
  created_at timestamptz not null default now()
);
create unique index if not exists uq_subjects_school_name on public.subjects (school_id, lower(name));

create table if not exists public.class_subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  class_section_id uuid not null references public.class_sections(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  max_period numeric(6,2) not null default 20 check (max_period > 0),
  max_exam numeric(6,2) not null default 40 check (max_exam > 0),
  teacher_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_section_id, subject_id)
);
create index if not exists idx_class_subjects_school on public.class_subjects (school_id);
create index if not exists idx_class_subjects_teacher on public.class_subjects (teacher_id);
create index if not exists idx_class_subjects_subject on public.class_subjects (subject_id);
drop trigger if exists trg_set_updated_at on public.class_subjects;
create trigger trg_set_updated_at before update on public.class_subjects
  for each row execute function public.set_updated_at();

alter table public.course_grades add column if not exists max_exam numeric(10,2);

alter table public.subjects enable row level security;
alter table public.class_subjects enable row level security;
revoke all on public.subjects, public.class_subjects from anon;

drop policy if exists subjects_select on public.subjects;
create policy subjects_select on public.subjects for select to authenticated
  using (school_id = public.get_user_school_id() and public.is_school_personnel());
drop policy if exists subjects_write on public.subjects;
create policy subjects_write on public.subjects for all to authenticated
  using (school_id = public.get_user_school_id() and public.is_school_manager())
  with check (school_id = public.get_user_school_id() and public.is_school_manager());
drop policy if exists class_subjects_select on public.class_subjects;
create policy class_subjects_select on public.class_subjects for select to authenticated
  using (school_id = public.get_user_school_id() and public.is_school_personnel());
drop policy if exists class_subjects_write on public.class_subjects;
create policy class_subjects_write on public.class_subjects for all to authenticated
  using (school_id = public.get_user_school_id() and public.is_school_manager())
  with check (school_id = public.get_user_school_id() and public.is_school_manager());

-- Maximum des évaluations déjà saisies (le pourcentage reflète l'avancement de l'année)
create or replace function public.grade_max_entered(
  p1 numeric, p2 numeric, e1 numeric, p3 numeric, p4 numeric, e2 numeric, max_period numeric, max_exam numeric)
returns numeric language sql immutable set search_path = ''
as $$
  select (case when p1 is not null then coalesce(max_period, 0) else 0 end)
       + (case when p2 is not null then coalesce(max_period, 0) else 0 end)
       + (case when p3 is not null then coalesce(max_period, 0) else 0 end)
       + (case when p4 is not null then coalesce(max_period, 0) else 0 end)
       + (case when e1 is not null then coalesce(max_exam, 0) else 0 end)
       + (case when e2 is not null then coalesce(max_exam, 0) else 0 end)
$$;

-- Recalcul des totaux par matière, des totaux et pourcentages des bulletins, et des rangs de la classe
create or replace function public.recompute_report_cards(p_school uuid, p_year text, p_class text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.course_grades g
     set total_semester1 = case when g.first_period is null and g.second_period is null and g.first_exam is null then null
                                else coalesce(g.first_period, 0) + coalesce(g.second_period, 0) + coalesce(g.first_exam, 0) end,
         total_semester2 = case when g.third_period is null and g.fourth_period is null and g.second_exam is null then null
                                else coalesce(g.third_period, 0) + coalesce(g.fourth_period, 0) + coalesce(g.second_exam, 0) end
   where g.school_id = p_school
     and g.report_card_id in (select id from public.report_cards where school_id = p_school and academic_year = p_year and class_name = p_class and term = 'Année');

  update public.course_grades g
     set annual_total = case when g.total_semester1 is null and g.total_semester2 is null then null
                             else coalesce(g.total_semester1, 0) + coalesce(g.total_semester2, 0) end,
         percentage = case
           when public.grade_max_entered(g.first_period, g.second_period, g.first_exam, g.third_period, g.fourth_period, g.second_exam, g.max_points, g.max_exam) > 0
           then round(100 * (coalesce(g.total_semester1, 0) + coalesce(g.total_semester2, 0))
                      / public.grade_max_entered(g.first_period, g.second_period, g.first_exam, g.third_period, g.fourth_period, g.second_exam, g.max_points, g.max_exam), 2)
           else null end
   where g.school_id = p_school
     and g.report_card_id in (select id from public.report_cards where school_id = p_school and academic_year = p_year and class_name = p_class and term = 'Année');

  update public.report_cards rc
     set total_obtained = coalesce(agg.obtained, 0),
         total_max = coalesce(agg.maximum, 0),
         percentage = case when coalesce(agg.maximum, 0) > 0 then round(100 * agg.obtained / agg.maximum, 2) else 0 end
    from (select g.report_card_id,
                 sum(coalesce(g.annual_total, 0)) as obtained,
                 sum(public.grade_max_entered(g.first_period, g.second_period, g.first_exam, g.third_period, g.fourth_period, g.second_exam, g.max_points, g.max_exam)) as maximum
            from public.course_grades g
           where g.school_id = p_school
           group by g.report_card_id) agg
   where rc.id = agg.report_card_id and rc.school_id = p_school and rc.academic_year = p_year and rc.class_name = p_class and rc.term = 'Année';

  update public.report_cards rc
     set rank = ranked.r, class_size = ranked.n
    from (select id, dense_rank() over (order by percentage desc) as r, count(*) over () as n
            from public.report_cards
           where school_id = p_school and academic_year = p_year and class_name = p_class and term = 'Année') ranked
   where rc.id = ranked.id;
end $$;
revoke all on function public.recompute_report_cards(uuid, text, text) from public, anon, authenticated;

-- Saisie des notes d'une évaluation pour toute une classe
-- p_grades : [{ "student_id": "...", "score": 14.5 }, ...]  (score null = effacer la note)
create or replace function public.save_grades(p_class_subject_id uuid, p_slot text, p_grades jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid := public.get_user_school_id();
  v_cs record;
  v_col text;
  v_max numeric;
  v_year text;
  v_item jsonb;
  v_student record;
  v_card uuid;
  v_score numeric;
  v_count integer := 0;
begin
  if v_school is null then raise exception 'Non autorisé'; end if;
  if p_grades is null or jsonb_typeof(p_grades) <> 'array' or jsonb_array_length(p_grades) > 500 then
    raise exception 'Liste de notes invalide';
  end if;

  select cs.id, cs.teacher_id, cs.max_period, cs.max_exam, sec.name as class_name, sub.name as subject_name, sub.category
    into v_cs
    from public.class_subjects cs
    join public.class_sections sec on sec.id = cs.class_section_id
    join public.subjects sub on sub.id = cs.subject_id
   where cs.id = p_class_subject_id and cs.school_id = v_school;
  if not found then raise exception 'Matière introuvable dans votre école'; end if;
  -- coalesce : une matière sans titulaire (teacher_id nul) ne doit autoriser que les responsables
  if not (public.is_school_manager() or coalesce(v_cs.teacher_id = (select auth.uid()), false)) then
    raise exception 'Vous n''êtes pas affecté(e) à cette matière';
  end if;

  v_col := case p_slot when 'p1' then 'first_period' when 'p2' then 'second_period' when 'ex1' then 'first_exam'
                       when 'p3' then 'third_period' when 'p4' then 'fourth_period' when 'ex2' then 'second_exam' end;
  if v_col is null then raise exception 'Évaluation inconnue'; end if;
  v_max := case when p_slot in ('ex1', 'ex2') then v_cs.max_exam else v_cs.max_period end;

  select current_academic_year into v_year from public.schools where id = v_school;
  if v_year is null or btrim(v_year) = '' then
    raise exception 'Renseignez l''année scolaire dans les paramètres de l''école avant de saisir des notes';
  end if;

  for v_item in select * from jsonb_array_elements(p_grades) loop
    v_score := nullif(v_item->>'score', '')::numeric;
    if v_score is not null and (v_score < 0 or v_score > v_max) then
      raise exception 'Note hors limites (0 à %)', v_max;
    end if;

    select s.id, s.first_name, s.last_name, s.matricule, s.class_name, s.section into v_student
      from public.students s
     where s.id = (v_item->>'student_id')::uuid and s.school_id = v_school and s.class_name = v_cs.class_name;
    if not found then raise exception 'Un élève n''appartient pas à cette classe'; end if;

    select id into v_card from public.report_cards
     where student_id = v_student.id and academic_year = v_year and term = 'Année';
    if v_card is null then
      insert into public.report_cards (school_id, student_id, student_name, matricule, class_name, section, academic_year, term,
                                       total_obtained, total_max, percentage, rank, class_size, conduct, application, decision, issue_date)
      values (v_school, v_student.id, v_student.last_name || ' ' || v_student.first_name, v_student.matricule, v_student.class_name,
              v_student.section, v_year, 'Année', 0, 0, 0, 1, 1, 'Bonne', 'Bonne', 'En cours', current_date)
      returning id into v_card;
    end if;

    insert into public.course_grades (school_id, report_card_id, course_id, course_name, category, max_points, max_exam)
    values (v_school, v_card, p_class_subject_id::text, v_cs.subject_name, v_cs.category, v_cs.max_period, v_cs.max_exam)
    on conflict (report_card_id, course_id)
      do update set max_points = excluded.max_points, max_exam = excluded.max_exam,
                    course_name = excluded.course_name, category = excluded.category;

    execute format('update public.course_grades set %I = $1 where report_card_id = $2 and course_id = $3', v_col)
      using v_score, v_card, p_class_subject_id::text;
    v_count := v_count + 1;
  end loop;

  perform public.recompute_report_cards(v_school, v_year, v_cs.class_name);
  return jsonb_build_object('saved', v_count, 'academic_year', v_year);
end $$;
revoke all on function public.save_grades(uuid, text, jsonb) from public, anon;
grant execute on function public.save_grades(uuid, text, jsonb) to authenticated;
