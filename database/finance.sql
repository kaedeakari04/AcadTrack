-- finance.sql: adds what the Super Admin Finance pages need. Run once in the Supabase SQL editor.
-- Matches the existing schema (has_role / has_any_role helpers, same role names as the other policies).

-- 1) Fee plans (Finance > Fee Plans). Managed by the Cashier, readable by Super Admin, Admin, Registrar.
create table if not exists fee_plans (
  fee_plan_id  int4 generated always as identity primary key,
  plan_code    text    not null unique,            -- e.g. FP-A
  plan_name    text    not null,                   -- e.g. Tuition plan A (full payment)
  applies_to   text,                               -- e.g. Grade 11, Grades 11-12 (blank = all grades)
  total_amount numeric not null check (total_amount >= 0),
  installments int4    not null default 1 check (installments >= 1),
  is_active    bool    not null default true
);
alter table fee_plans enable row level security;
create policy fee_plans_select on fee_plans for select to authenticated
  using (has_any_role(array['Super Admin','Admin','Registrar','Cashier']));
create policy fee_plans_insert on fee_plans for insert to authenticated with check (has_role('Cashier'));
create policy fee_plans_update on fee_plans for update to authenticated
  using (has_role('Cashier')) with check (has_role('Cashier'));

-- 2) What a financial hold does (Finance > Financial Holds).
-- Existing holds default to 'Warning only' so nothing starts blocking documents by accident;
-- the Cashier can change them.
alter table payment_holds
  add column if not exists hold_effect text not null default 'Warning only'
  check (hold_effect in ('Blocks document release', 'Warning only'));
