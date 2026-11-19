-- FX Journal P0: Stage 2 of 2
-- DO NOT EXECUTE: production was manually updated and validated as of 2026-11-20.
-- Historical reference only. The production migration ledger remains inconsistent.
-- Original execution followed Stage 1 as a separate SQL Editor transaction.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.trades
  VALIDATE CONSTRAINT trades_chart_image_payload_limit_check;

COMMIT;
