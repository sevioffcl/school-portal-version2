-- Flashcard study sets for the Flashcards & Quiz page (study.js).
-- Each row belongs to one signed-in user; nobody else can read or change it.

-- One row per study set; the cards are stored together as a JSON array. Ids come from the browser (study.js).
create table if not exists public.study_sets (
    id uuid primary key,
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    title text not null check (char_length(title) between 1 and 100),
    subject text not null default '' check (char_length(subject) <= 100),
    description text not null default '' check (char_length(description) <= 1000),
    difficulty text not null default 'Mixed' check (difficulty in ('Mixed', 'Easy', 'Medium', 'Hard')),
    cards jsonb not null default '[]'::jsonb check (jsonb_typeof(cards) = 'array'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    -- Cards may hold small resized images; keep one set under about 5 MB.
    constraint study_sets_cards_size check (pg_column_size(cards) <= 5242880)
);

-- Speeds up loading one user's sets, newest first.
create index if not exists study_sets_user_updated_idx
    on public.study_sets (user_id, updated_at desc);

-- Row level security: every policy below allows only the owner (user_id = the signed-in user).
alter table public.study_sets enable row level security;

drop policy if exists "study sets own read" on public.study_sets;
drop policy if exists "study sets own insert" on public.study_sets;
drop policy if exists "study sets own update" on public.study_sets;
drop policy if exists "study sets own delete" on public.study_sets;

create policy "study sets own read" on public.study_sets
    for select to authenticated
    using (user_id = auth.uid());

create policy "study sets own insert" on public.study_sets
    for insert to authenticated
    with check (user_id = auth.uid());

create policy "study sets own update" on public.study_sets
    for update to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "study sets own delete" on public.study_sets
    for delete to authenticated
    using (user_id = auth.uid());
