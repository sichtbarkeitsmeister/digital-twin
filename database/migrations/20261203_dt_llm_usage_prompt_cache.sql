-- Anthropic prompt caching: tokens a call wrote to or read from the prompt cache, apart from
-- input_tokens (which since then counts only the uncached input). Cache writes cost 1.25× the
-- input price (5 minutes) or 2× (1 hour), cache reads 0.1× (0.05× on Sonnet 5.5 and Opus 5.5).
-- The app runs without these columns too; it then records and stores no cache tokens.

ALTER TABLE public.dt_llm_usage_events
  ADD COLUMN IF NOT EXISTS cache_write_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cache_read_tokens integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.dt_llm_usage_events.cache_write_tokens IS
  'Eingabe-Tokens, die in den Prompt-Cache geschrieben wurden (cache_creation_input_tokens). Nicht in input_tokens enthalten.';
COMMENT ON COLUMN public.dt_llm_usage_events.cache_read_tokens IS
  'Eingabe-Tokens, die aus dem Prompt-Cache gelesen wurden (cache_read_input_tokens). Nicht in input_tokens enthalten.';

ALTER TABLE public.dt_content_steps
  ADD COLUMN IF NOT EXISTS cache_write_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cache_read_tokens integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.dt_content_steps.cache_write_tokens IS
  'Summe der in den Prompt-Cache geschriebenen Eingabe-Tokens aller KI-Aufrufe des Schritts. Nicht in input_tokens enthalten.';
COMMENT ON COLUMN public.dt_content_steps.cache_read_tokens IS
  'Summe der aus dem Prompt-Cache gelesenen Eingabe-Tokens aller KI-Aufrufe des Schritts. Nicht in input_tokens enthalten.';
