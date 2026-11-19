-- Read-only verification. Run after Stage 1, then again after Stage 2.
-- No table contents or image payloads are returned.
SELECT
  current_database() AS database_name,
  current_setting('server_version') AS server_version,
  to_regclass('public.trades') IS NOT NULL AS trades_exists,
  (SELECT data_type FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'trades' AND column_name = 'chart_image') AS chart_image_type,
  to_regnamespace('trade_image_validation') IS NOT NULL AS validation_schema_exists,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'trade_image_validation'
     AND p.proname IN ('is_valid_chart_image_data_url', 'is_valid_trade_chart_image_payload')) AS target_function_count,
  (SELECT bool_and(NOT p.prosecdef)
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'trade_image_validation'
     AND p.proname IN ('is_valid_chart_image_data_url', 'is_valid_trade_chart_image_payload')) AS functions_are_invoker,
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=pg_catalog'])
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'trade_image_validation'
     AND p.proname IN ('is_valid_chart_image_data_url', 'is_valid_trade_chart_image_payload')) AS functions_use_catalog_search_path,
  has_schema_privilege('authenticated', 'trade_image_validation', 'USAGE') AS authenticated_schema_usage,
  has_schema_privilege('service_role', 'trade_image_validation', 'USAGE') AS service_role_schema_usage,
  has_schema_privilege('anon', 'trade_image_validation', 'USAGE') AS anon_schema_usage,
  has_function_privilege('authenticated', 'trade_image_validation.is_valid_chart_image_data_url(text)', 'EXECUTE') AS authenticated_data_url_execute,
  has_function_privilege('authenticated', 'trade_image_validation.is_valid_trade_chart_image_payload(text)', 'EXECUTE') AS authenticated_payload_execute,
  has_function_privilege('service_role', 'trade_image_validation.is_valid_chart_image_data_url(text)', 'EXECUTE') AS service_role_data_url_execute,
  has_function_privilege('service_role', 'trade_image_validation.is_valid_trade_chart_image_payload(text)', 'EXECUTE') AS service_role_payload_execute,
  has_function_privilege('anon', 'trade_image_validation.is_valid_chart_image_data_url(text)', 'EXECUTE') AS anon_data_url_execute,
  has_function_privilege('anon', 'trade_image_validation.is_valid_trade_chart_image_payload(text)', 'EXECUTE') AS anon_payload_execute,
  (SELECT count(*) FROM pg_constraint
   WHERE conrelid = 'public.trades'::regclass
     AND conname = 'trades_chart_image_payload_limit_check') AS target_constraint_count,
  (SELECT convalidated FROM pg_constraint
   WHERE conrelid = 'public.trades'::regclass
     AND conname = 'trades_chart_image_payload_limit_check') AS constraint_is_validated,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid = 'public.trades'::regclass
     AND conname = 'trades_chart_image_payload_limit_check') AS constraint_definition;
