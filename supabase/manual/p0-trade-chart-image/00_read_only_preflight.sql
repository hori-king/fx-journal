-- Read-only preflight. Safe to run before either write stage.
-- Returns schema/privilege metadata and aggregate counts only; no IDs or image payloads.
WITH image_rows AS (
  SELECT chart_image
  FROM public.trades
  WHERE chart_image IS NOT NULL AND chart_image <> ''
), parsed_rows AS (
  SELECT
    chart_image,
    CASE
      WHEN octet_length(chart_image) <= 23068672
       AND left(ltrim(chart_image), 1) = '['
       AND pg_input_is_valid(chart_image, 'jsonb')
        THEN chart_image::jsonb
      ELSE NULL
    END AS json_value
  FROM image_rows
), image_values AS (
  SELECT chart_image, chart_image AS data_url
  FROM parsed_rows
  WHERE left(ltrim(chart_image), 1) <> '['

  UNION ALL

  SELECT
    parsed.chart_image,
    CASE WHEN jsonb_typeof(elements.value) = 'string'
      THEN elements.value #>> '{}'
      ELSE NULL
    END AS data_url
  FROM parsed_rows AS parsed
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(parsed.json_value) = 'array'
      THEN parsed.json_value
      ELSE '[]'::jsonb
    END
  ) AS elements(value)
  WHERE left(ltrim(parsed.chart_image), 1) = '['
    AND jsonb_typeof(parsed.json_value) = 'array'
), validated_images AS (
  SELECT
    chart_image,
    CASE
      WHEN data_url IS NULL
        OR data_url !~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$'
        THEN false
      WHEN length(substr(data_url, strpos(data_url, ',') + 1)) % 4 <> 0
        THEN false
      ELSE decode(substr(data_url, strpos(data_url, ',') + 1), 'base64') IS NOT NULL
    END AS is_valid
  FROM image_values
  WHERE octet_length(chart_image) <= 23068672
), row_checks AS (
  SELECT
    parsed.chart_image,
    octet_length(parsed.chart_image) AS stored_bytes,
    CASE
      WHEN octet_length(parsed.chart_image) > 23068672 THEN 'payload_over_22_mib'
      WHEN left(ltrim(parsed.chart_image), 1) = '[' AND parsed.json_value IS NULL THEN 'invalid_json'
      WHEN left(ltrim(parsed.chart_image), 1) = '['
       AND jsonb_typeof(parsed.json_value) <> 'array' THEN 'json_not_array'
      WHEN left(ltrim(parsed.chart_image), 1) = '['
       AND jsonb_array_length(parsed.json_value) > 5 THEN 'more_than_5_images'
      WHEN left(ltrim(parsed.chart_image), 1) = '['
       AND EXISTS (
         SELECT 1 FROM validated_images v
         WHERE v.chart_image = parsed.chart_image AND NOT v.is_valid
       ) THEN 'invalid_data_url_or_base64'
      WHEN left(ltrim(parsed.chart_image), 1) <> '['
       AND NOT EXISTS (
         SELECT 1 FROM validated_images v
         WHERE v.chart_image = parsed.chart_image AND v.is_valid
       ) THEN 'invalid_data_url_or_base64'
      ELSE NULL
    END AS issue
  FROM parsed_rows parsed
)
SELECT
  current_database() AS database_name,
  current_setting('server_version') AS server_version,
  current_user AS executing_role,
  (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS executing_role_is_superuser,
  to_regclass('public.trades') IS NOT NULL AS trades_exists,
  (SELECT data_type FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'trades' AND column_name = 'chart_image') AS chart_image_type,
  to_regnamespace('trade_image_validation') IS NOT NULL AS validation_schema_exists,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'trade_image_validation'
     AND p.proname IN ('is_valid_chart_image_data_url', 'is_valid_trade_chart_image_payload')) AS target_function_count,
  (SELECT count(*) FROM pg_constraint
   WHERE conrelid = 'public.trades'::regclass
     AND conname = 'trades_chart_image_payload_limit_check') AS target_constraint_count,
  has_database_privilege(current_user, current_database(), 'CREATE') AS current_role_can_create_schema,
  (SELECT pg_has_role(current_user, pg_get_userbyid(c.relowner), 'MEMBER')
   FROM pg_class c WHERE c.oid = 'public.trades'::regclass) AS current_role_is_trades_owner_or_member,
  (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) = 3 AS expected_roles_exist,
  (SELECT count(*) FROM image_rows) AS image_bearing_trades,
  (SELECT coalesce(max(octet_length(chart_image)), 0) FROM image_rows) AS max_payload_bytes,
  (SELECT count(*) FROM row_checks WHERE issue IS NOT NULL) AS violating_trade_count,
  (SELECT count(*) FROM row_checks WHERE issue = 'payload_over_22_mib') AS over_22_mib_count,
  (SELECT count(*) FROM row_checks WHERE issue = 'more_than_5_images') AS over_5_images_count,
  (SELECT count(*) FROM row_checks WHERE issue = 'invalid_json') AS invalid_json_count,
  (SELECT count(*) FROM row_checks WHERE issue = 'json_not_array') AS json_not_array_count,
  (SELECT count(*) FROM row_checks WHERE issue = 'invalid_data_url_or_base64') AS invalid_data_url_or_base64_count;
