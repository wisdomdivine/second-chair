-- Second Chair: Supabase PostgreSQL Schema
-- Privacy guarantee:
--   * Audio is NEVER stored anywhere (RAM only during streaming).
--   * Raw meeting transcripts are NEVER persisted to the database (RAM only, wiped on finalize).
--   * Only session metadata, pairing codes, AES-256-GCM encrypted OAuth tokens,
--     and user-approved commitments / Notion & Gmail draft references are persisted.

create extension if not exists "pgcrypto";

-- Meeting sessions
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'idle' check (status in ('idle', 'listening', 'reviewing', 'finalized')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  notes_indexed_count integer not null default 0,
  gmail_email text,
  gmail_draft_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Short-lived 6-character pairing codes linking glasses sessions to phone Google sign-in
create table if not exists public.pairing_codes (
  code text primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  linked boolean not null default false,
  gmail_email text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pairing_codes_session_id on public.pairing_codes(session_id);
create index if not exists idx_pairing_codes_expires_at on public.pairing_codes(expires_at);

-- AES-256-GCM encrypted Google OAuth tokens (gmail.compose scope only)
create table if not exists public.oauth_tokens (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  provider text not null default 'google',
  account_email text,
  encrypted_payload text not null,
  iv text not null,
  auth_tag text not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Commitments captured during meetings and reviewed by the user
create table if not exists public.commitments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  text text not null,
  owner text not null default 'me',
  due text,
  evidence text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'skipped', 'created')),
  notion_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commitments_session_id on public.commitments(session_id);

-- Automatic updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_sessions_updated_at on public.sessions;
create trigger trg_sessions_updated_at
  before update on public.sessions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_oauth_tokens_updated_at on public.oauth_tokens;
create trigger trg_oauth_tokens_updated_at
  before update on public.oauth_tokens
  for each row execute function public.set_updated_at();

drop trigger if exists trg_commitments_updated_at on public.commitments;
create trigger trg_commitments_updated_at
  before update on public.commitments
  for each row execute function public.set_updated_at();

-- Row Level Security: lock direct anon access down; server uses service role key
alter table public.sessions enable row level security;
alter table public.pairing_codes enable row level security;
alter table public.oauth_tokens enable row level security;
alter table public.commitments enable row level security;
