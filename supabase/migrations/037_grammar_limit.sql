-- Migration 037: questions per grammar session on the profile.
--
-- NULL = All questions. The column default is 20, so "never set" and "All questions" are
-- different stored values from the start (same convention as session_limit after migration 028).
-- ADD COLUMN ... DEFAULT 20 also fills every existing row with 20.
--
-- Run this BEFORE deploying the code change: the root layout adds `grammar_limit` to its profiles
-- select and the preferences action writes it. If the column is missing, the layout select returns
-- an error (every signed-in user would look like they have no profile row) and every preferences
-- save fails. See ai-docs/implementation/grammar-session-limit.md.

alter table public.profiles
  add column if not exists grammar_limit integer default 20
  check (grammar_limit is null or grammar_limit = any (array[10, 20, 30, 50]));

comment on column public.profiles.grammar_limit is
  'Questions per grammar session: 10/20/30/50, NULL = All questions. Default 20.';
