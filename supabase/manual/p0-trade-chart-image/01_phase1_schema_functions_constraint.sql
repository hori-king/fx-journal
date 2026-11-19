-- FX Journal P0: Stage 1 of 2
-- DO NOT EXECUTE: production was manually updated and validated as of 2026-11-20.
-- Historical reference only. The production migration ledger remains inconsistent.
-- Original execution was one transaction; retained only to document that procedure.
-- Stops quickly if the required table lock cannot be acquired.
-- The original migration's statements are preserved; only transaction/lock settings
-- and the split before VALIDATE are added.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1取引あたりのチャート画像保存量を制限し、複数画像は最大5枚にする。
-- Base64の文字種だけでなく、長さ・paddingとPostgreSQLでのデコード可否を確認する。

-- 専用スキーマに検証関数を置く。PostgRESTの公開schema設定には追加しないこと。
CREATE SCHEMA IF NOT EXISTS trade_image_validation;
REVOKE ALL ON SCHEMA trade_image_validation FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA trade_image_validation TO authenticated, service_role;

CREATE OR REPLACE FUNCTION trade_image_validation.is_valid_chart_image_data_url(p_data_url text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  encoded_payload text;
BEGIN
  IF p_data_url IS NULL
     OR p_data_url !~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$' THEN
    RETURN false;
  END IF;

  encoded_payload := pg_catalog.substr(
    p_data_url,
    pg_catalog.strpos(p_data_url, ',') + 1
  );

  -- Base64データは4文字単位。末尾のpaddingも正しい位置と個数に限定する。
  IF pg_catalog.length(encoded_payload) % 4 <> 0 THEN
    RETURN false;
  END IF;

  BEGIN
    PERFORM pg_catalog.decode(encoded_payload, 'base64');
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION trade_image_validation.is_valid_trade_chart_image_payload(p_chart_image text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  image_array jsonb;
  image_item jsonb;
BEGIN
  IF p_chart_image IS NULL OR p_chart_image = '' THEN
    RETURN true;
  END IF;

  -- 画像をJSONとして解析・デコードする前に、保存文字列全体の上限を確認する。
  IF pg_catalog.octet_length(p_chart_image) > 23068672 THEN
    RETURN false;
  END IF;

  IF pg_catalog.left(pg_catalog.ltrim(p_chart_image), 1) = '[' THEN
    BEGIN
      image_array := p_chart_image::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN false;
    END;

    IF pg_catalog.jsonb_typeof(image_array) IS DISTINCT FROM 'array'
       OR pg_catalog.jsonb_array_length(image_array) > 5 THEN
      RETURN false;
    END IF;

    FOR image_item IN
      SELECT elements.value
      FROM pg_catalog.jsonb_array_elements(image_array) AS elements(value)
    LOOP
      IF pg_catalog.jsonb_typeof(image_item) IS DISTINCT FROM 'string'
         OR NOT trade_image_validation.is_valid_chart_image_data_url(image_item #>> '{}') THEN
        RETURN false;
      END IF;
    END LOOP;

    RETURN true;
  END IF;

  RETURN trade_image_validation.is_valid_chart_image_data_url(p_chart_image);
END;
$$;

REVOKE ALL ON FUNCTION trade_image_validation.is_valid_chart_image_data_url(text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION trade_image_validation.is_valid_trade_chart_image_payload(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION trade_image_validation.is_valid_chart_image_data_url(text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION trade_image_validation.is_valid_trade_chart_image_payload(text)
  TO authenticated, service_role;

ALTER TABLE public.trades
  ADD CONSTRAINT trades_chart_image_payload_limit_check
  CHECK (trade_image_validation.is_valid_trade_chart_image_payload(chart_image)) NOT VALID;

COMMIT;
