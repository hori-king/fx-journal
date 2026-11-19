-- migration適用前の確認専用SQL。制約に違反する既存行を返します。
-- Base64の文字種、4文字単位、padding位置、PostgreSQLでのdecode可否をmigrationと同じ条件で確認します。
-- このSQLはDBを変更しません。
WITH source_rows AS (
  SELECT id, chart_image
  FROM public.trades
  WHERE chart_image IS NOT NULL AND chart_image <> ''
), parsed_rows AS (
  SELECT
    id,
    chart_image,
    CASE
      WHEN left(ltrim(chart_image), 1) = '['
       AND pg_input_is_valid(chart_image, 'jsonb')
        THEN chart_image::jsonb
      ELSE NULL
    END AS json_value
  FROM source_rows
), image_values AS (
  SELECT id, chart_image, chart_image AS data_url
  FROM parsed_rows
  WHERE left(ltrim(chart_image), 1) <> '['

  UNION ALL

  SELECT
    parsed.id,
    parsed.chart_image,
    CASE
      WHEN jsonb_typeof(elements.value) = 'string' THEN elements.value #>> '{}'
      ELSE NULL
    END AS data_url
  FROM parsed_rows AS parsed
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(parsed.json_value) = 'array' THEN parsed.json_value
      ELSE '[]'::jsonb
    END
  ) AS elements(value)
  WHERE left(ltrim(parsed.chart_image), 1) = '['
    AND jsonb_typeof(parsed.json_value) = 'array'
), validated_images AS (
  SELECT
    id,
    chart_image,
    data_url,
    CASE
      WHEN data_url IS NULL
        OR data_url !~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$'
        THEN false
      WHEN length(substr(data_url, strpos(data_url, ',') + 1)) % 4 <> 0
        THEN false
      ELSE decode(substr(data_url, strpos(data_url, ',') + 1), 'base64') IS NOT NULL
    END AS is_valid
  FROM image_values
), row_issues AS (
  SELECT
    parsed.id,
    parsed.chart_image,
    octet_length(parsed.chart_image) AS stored_bytes,
    CASE
      WHEN octet_length(parsed.chart_image) > 23068672
        THEN 'payload exceeds 22 MiB'
      WHEN left(ltrim(parsed.chart_image), 1) = '[' THEN
        CASE
          WHEN parsed.json_value IS NULL THEN 'invalid JSON array'
          WHEN jsonb_typeof(parsed.json_value) <> 'array' THEN 'JSON value is not an array'
          WHEN jsonb_array_length(parsed.json_value) > 5 THEN 'more than 5 images'
          WHEN EXISTS (
            SELECT 1
            FROM validated_images AS validated
            WHERE validated.id = parsed.id
              AND NOT validated.is_valid
          ) THEN 'array contains invalid Data URL or Base64'
          ELSE NULL
        END
      WHEN EXISTS (
        SELECT 1
        FROM validated_images AS validated
        WHERE validated.id = parsed.id
          AND validated.is_valid
      ) THEN NULL
      ELSE 'not a decodable supported image Data URL'
    END AS validation_issue
  FROM parsed_rows AS parsed
)
SELECT id, stored_bytes, validation_issue
FROM row_issues
WHERE validation_issue IS NOT NULL
ORDER BY id;
