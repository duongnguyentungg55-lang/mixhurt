@echo off
REM Backup ban D1 tai khoan cu (336a) truoc khi xoa/sua du lieu token thô.
REM Yeu cau: da dang nhap wrangler va co quyen tren tai khoan cu.
REM Su dung: scripts\backup-old-d1.cmd

setlocal

REM ============================ CAU HINH ============================
REM Tai khoan CU cu mixhurt (KHONG deploy vao day, chi lay backup).
set OLD_ACCOUNT_ID=336a-xxxx-xxxx-xxxx-xxxxxxxxxxxx
REM Database ID cu tai khoan cu (thay bang ID thuc neu biet).
set OLD_DATABASE_ID=1d64b532-xxxx-xxxx-xxxx-xxxxxxxxxxxx
REM Ten database tren tai khoan cu.
set OLD_DATABASE_NAME=mixhurtwolka-db
REM Thu muc luu backup (tao neu chua co).
set BACKUP_DIR=%~dp0..\.backups
REM ==================================================================

if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"

set TIMESTAMP=%DATE:~0,4%%DATE:~5,2%%DATE:~8,2%_%TIME:~0,2%%TIME:~3,2%
set TIMESTAMP=%TIMESTAMP: =0%
set BACKUP_FILE="%BACKUP_DIR%\d1-backup-old-account-%OLD_DATABASE_NAME%-%TIMESTAMP%.sql"

echo [1/3] Tao kho luu backup: %BACKUP_DIR%

echo [2/3] Sao luu schema + du lieu D1 tai khoan cu (%OLD_DATABASE_ID%) ...
REM Lay schema (Dump cac lenh CREATE TABLE).
npx wrangler d1 execute %OLD_DATABASE_NAME% --account-id=%OLD_ACCOUNT_ID% --remote --command=".schema" > "%BACKUP_DIR%\schema-old-account-%TIMESTAMP%.sql" 2>&1

REM Lay toan bo du lieu theo cac bang (INSERT). Chay tung bang de tranh lenh qua dai.
for %%t in (products store_settings sync_queue viber_ingest_items viber_settings api_config admin_fb_config product_images post_history daily_proposals product_interactions product_hot_hit_daily hothit_source_links messenger_seen_mids messenger_human_takeover messenger_conversations orders) do (
  npx wrangler d1 execute %OLD_DATABASE_NAME% --account-id=%OLD_ACCOUNT_ID% --remote --command="SELECT * FROM %%t;" > "%BACKUP_DIR%\data-%%t-%TIMESTAMP%.json" 2>&1
)

echo [3/3] Xong. File backup luu tai: %BACKUP_DIR%
echo.
echo LUU Y: Tai khoan cu (336a) DUOC GIU NGUYEN, KHONG xoa cho den khi da xac nhan backup hoan toan.
echo Sau khi backup, cap nhat 3 Worker Secret tai tai khoan production:
echo   npx wrangler secret put FB_PAGE_TOKEN
echo   npx wrangler secret put VIBER_BOT_TOKEN
echo   npx wrangler secret put BRIDGE_TOKEN
echo Cuoi cung moi chay migration migrations/0009_remove_raw_tokens.sql tren tai khoan production.

endlocal
