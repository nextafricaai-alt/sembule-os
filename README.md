# Sembule Media app

The live app at https://app.sembulemedia.com. Only `app/` is published.

- Database: Sembule's own Supabase project (`stpawtberphnvhcxjmkj`).
- Publishing: `.github/workflows/deploy.yml`, over FTPS. The FTP account
  opens in the main website's folder, so the workflow publishes only into `app/` there and
  stops if the live app is not found. Never change `server-dir` to `./`: that is the website.
- GitHub secrets: `FTP_SERVER`, `FTP_USERNAME`, `FTP_PASSWORD`. Never put these in files.
- First run: Actions > Deploy Sembule app (FTPS) > Run workflow, with `dry_run` ticked.
- To publish on every push to `main`: set the repository variable `APP_DEPLOY_ENABLED` to `true`.
- When releasing, change the version in both `app/config.js` and `app/sw.js`.

The older copy at https://nextos.nextafrica.ai/sembule/ is still in use and is not updated from here.
