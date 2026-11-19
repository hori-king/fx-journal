# P0画像容量制約の適用記録

## 適用済み・再実行禁止

2026-11-20時点で、ユーザーからmigration `20261113090000_limit_trade_chart_image_payload.sql` の本番Supabaseへの手動適用とCHECK制約の検証完了を確認済みです。直近の読み取り専用確認でも `constraint_is_validated=true` を確認しました。この日付は確認日であり、実際の適用日を示すものではありません。

このフォルダーの第1・第2段階SQLは監査・適用内容の記録として保管します。**本番SQL Editor、`supabase db push`、migration repair等から再実行しないでください。** 手動適用したSQLはSupabase migration履歴へ登録されていません。

リポジトリ内にはmigration SQLが22件、実DBのmigration履歴は5件あり、履歴は不整合です。個別migrationの反映状況を照合する別途承認済み計画ができるまで、migration履歴を変更しないでください。

Vercel Production Branchは`main`、Render Branchは`main`でAuto-DeployはOn Commitとユーザー確認済みです。mainへのpushで両サービスのデプロイが起動する可能性があるため、commit/push前に変更対象を確認してください。

## 適用前の確認SQL（履歴資料）

1. `00_read_only_preflight.sql` を単独で実行します。結果がFX Journal本番の接続先であることを確認します。
2. `trades_exists=true`、`chart_image_type=text`、`violating_trade_count=0`、対象schema/function/constraint件数がすべて `0` であることを確認します。
3. `current_role_can_create_schema=true` と `current_role_is_trades_owner_or_member=true` を確認します。SQL EditorではDB所有者権限のロールを使ってください。想定外ロール・false・NULLがあれば停止します。
4. SupabaseのDBバックアップが利用できること、直近の `public.trades` 復元確認が引き続き利用可能なことを確認します。

これは本番適用前の確認用SQLです。現在は適用済みのため、実行結果に対象オブジェクトが表示されるのが正常です。**現在の本番確認には`03_read_only_postflight.sql`を使い、`00_read_only_preflight.sql`の未適用前提で判断しないでください。**

## 過去の適用順序（参考のみ・再実行禁止）

各ファイルをSQL Editorで**別々に**実行します。2つを連結・同一トランザクションにしないでください。

1. `01_phase1_schema_functions_constraint.sql`
   - 専用schema、検証関数、関数権限を作成し、CHECK制約を `NOT VALID` で追加します。
   - `lock_timeout` はトランザクション内だけ5秒です。必要なlockを5秒以内に取得できない場合は失敗して全体がrollbackされます。タイムアウト時に繰り返し実行せず、負荷・長時間transactionを確認してください。
2. `03_read_only_postflight.sql`
   - schemaと関数が各2件、制約が1件、関数がinvoker、`search_path=pg_catalog`、authenticated/service_role権限がtrue、anon権限がfalse、`constraint_is_validated=false` を確認します。
   - 想定外の値があれば第2段階へ進まず停止します。
3. `02_phase2_validate_constraint.sql`
   - 第1段階とは別transactionで既存行を検証します。ここも5秒のlock timeoutです。テーブル走査自体は5秒で打ち切られる設定ではありません。
   - エラー時は制約は通常 `NOT VALID` のまま残ります。失敗原因を特定し、画像データを勝手に変更せず停止します。SQL Editorがtransaction error状態ならrollbackしてから確認SQLを実行します。
4. `03_read_only_postflight.sql` を再実行し、同じ権限確認に加えて `constraint_is_validated=true` を確認します。

## 停止条件

- 接続先がFX Journal本番と確認できない。
- 既存schema・対象関数・同名制約が事前確認で見つかる。
- 既存行違反が1件以上、または事前検査がエラーになる。
- SQL Editorの実行ロールが必要なDB/table/role権限を持たない。
- Phase 1後に関数数・権限・NOT VALID状態が期待と一致しない。
- lock timeout、制約追加、検証のいずれかが失敗する。
- Phase 2後の `convalidated` がtrueでない。

## migration履歴とデプロイ

本番migration履歴はローカルのmigrationファイル一覧と不整合があります。この手動適用SQLはmigration履歴を登録・修復しません。適用済みSQLについて、判明している実行日時・実行者・各段階の結果・前後postflight結果を運用記録として保管してください。`db push`、`migration repair`、全migrationの一括適用は別途整合計画が承認されるまで行わないでください。

Vercel / Renderの自動デプロイ設定・ブランチ連携は未確認です。公開操作前に各Dashboardで確認してください。本準備ではデプロイ・Git操作をしません。

## SQLと検証済みmigrationの対応

`01_phase1_schema_functions_constraint.sql` はmigration本文の全DDL/権限/CHECK追加文を保持し、`VALIDATE CONSTRAINT` のみ第2段階へ移しています。`02_phase2_validate_constraint.sql` はその最後の文です。追加差分は各独立transactionと `SET LOCAL lock_timeout = '5s'` のみです。ローカルの正規化比較で両段階のSQL本文がmigrationと一致することを確認しています。

`00_read_only_preflight.sql` は集計値だけを返し、取引ID・画像本文を返しません。`03_read_only_postflight.sql` はカタログ確認だけを行います。
