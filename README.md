# Miller Website

## Cloudflare Worker and GitHub Pages

The Worker URL is the address members visit. The Worker serves the sign-in page, proxies the public frontend from GitHub Pages, and checks each API request against D1. Direct Pages access only serves static files. Public frontend files must never contain private information. Any Discord account can currently read roster and project data after sign-in.

For local checks in Windows CMD, use `npm ci`, `npm test`, `npm run check:worker` and `npm run build:pages`. These do not deploy. The Worker test uses a temporary D1 simulator, a simulated Pages origin and fake Discord accounts. The existing `npm start` server still uses local SQLite.

Before an approved deployment:

1. Confirm the three application tables from d1/schema.sql and apply d1/sessions.sql to D1. Sessions expire after eight hours. Expired records are purged at the next successful login. Existing local records require a separate migration.
2. Use only the new directory printed by the Pages build as the Pages artifact. Verify PAGES_BASE in wrangler.json matches the published Pages URL, including the trailing slash.
3. Configure DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and ROSTER_ADMIN_ID as Worker secrets. Never put credentials in Pages files or wrangler.json. Register the Worker HTTPS origin plus /auth/discord/callback in Discord.
4. Give members the Worker URL. The Worker forwards only allowlisted file paths to Pages. The browser uses the Worker origin for login, logout and all data requests. Verify sign-in and permissions before importing private records.

## Discord login on Windows

Use Node.js 22.18 or newer. No packages need installing.

1. Create or select an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Under OAuth2, add and save the exact redirect URL `http://localhost:8000/auth/discord/callback`.
3. In CMD in the project folder, run `copy /-Y .env.example .env` once. Keep any existing .env file.
4. Run `notepad .env`. Fill in the OAuth2 client ID and client secret. Never share the secret or use a bot token.
5. Run `npm start` and visit [the local site](http://localhost:8000). Restart after changing .env. Ctrl+C stops the server.

Use this server instead of a static file server, which could expose .env and cannot process OAuth callbacks.

Any Discord account can sign in. Only the identify scope is requested. The server discards tokens after fetching the profile. Sessions expire after eight hours or on server restart. Signing out ends the local session. This setup is for localhost only.

Run `npm ci` once to install test dependencies. Run `npm test` for offline page and server checks with simulated Discord responses. Run `npm run coverage` to report line, branch and function coverage for the browser script.

## Project files

### Access

The account configured in ROSTER_ADMIN_ID can open Home → Manage access to grant or revoke roles by numeric Discord user ID. Verify the ID with the person before assigning access. These are local website roles stored in SQLite, independent of Discord server roles and roster titles. Changes apply on the next request. Reopen the tab to refresh its controls.

- All signed-in accounts can view the roster and projects.
- Select any combination of Add projects, Add employees to the roster, and Edit and remove employees. Grant access keeps other permissions intact. Revoke removes one permission at a time.
- Previous roster editors keep both roster permissions. Previous researchers keep Add projects.
- Only the administrator can change permissions or edit, complete, reopen or permanently delete projects.

The Projects tab lists ongoing projects newest first. The roster administrator can add, edit, complete and reopen projects. Enter one material per line. Optional HTTPS images are loaded by the viewer's browser from the linked host. Only the URL is saved alongside project details in data/roster.sqlite.

Edit `roster-titles.txt` to set the Title dropdown. Use one title per line in display order, up to 100 characters each. Restart the server after changes. Removing a title preserves existing assignments but prevents new ones.

The server requires Discord sign-in for Home, Roster, the application script and all API requests. Any signed-in Discord account can read the roster. No Discord server membership check is performed.

To configure the administrator, sign in and copy your numeric Discord ID from Home. Add `ROSTER_ADMIN_ID=your_numeric_id` to .env and restart with `npm start`. Existing role grants persist independently of this setting.

SQLite stores records in data/roster.sqlite on this computer. Stop the server before copying this file for backup. The data folder is excluded from Git.

- `index.html` contains the homepage.
- `assets/css/styles.css` defines the site styles.
- `assets/js/main.js` holds browser interactions.
- `assets/images/` stores images.
