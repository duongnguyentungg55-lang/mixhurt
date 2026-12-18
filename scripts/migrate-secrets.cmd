@echo off
REM Chuyen 3 token Facebook/Viber/Bridge tu D1 (van ban thong) sang Worker Secrets.
REM Yeu cau: da dang nhap wrangler tren tai khoan production (account_id da pin trong wrangler.jsonc).
REM Sau khi chay xong, admin DAN DAN dán token moi vao moi promt cua wrangler.
REM Sau do chay migration migrations/0009_remove_raw_tokens.sql de xoa gia tri thô trong D1.

setlocal

echo [1/3] Dat FB_PAGE_TOKEN (Facebook Page Access Token) ...
npx wrangler secret put FB_PAGE_TOKEN

echo [2/3] Dat VIBER_BOT_TOKEN (Viber Bot Auth Token) ...
npx wrangler secret put VIBER_BOT_TOKEN

echo [3/3] Dat BRIDGE_TOKEN (Viber Desktop Bridge token) ...
npx wrangler secret put BRIDGE_TOKEN

echo.
echo Da yeu cau cap nhat 3 Worker Secret. Ban DA DAT xong token moi o trên, moi chay tiep:
echo   npx wrangler deploy --dry-run
echo   npx wrangler d1 execute mixhurtwolka-db --remote --file=migrations/0009_remove_raw_tokens.sql
echo.
echo LUU Y: KHONG luu token vao file .env / .dev.vars / code nguyen goc.

endlocal
