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

The Signed-in Users tab is available only to administrators and the Super Admin. The directory stores Discord ID, display name and username. Repeat logins update the row only when a name changes. Signing out does not delete this record. No previous sessions are imported. Apply d1/signins.sql before deploying the Worker. The local server initializes the table automatically.

Before deploying, apply d1/title-access.sql (even if the permissions table already exists) and d1/titles.sql to D1. Local SQLite initializes these tables automatically. Legacy per-account grants and administrators remain stored but inactive. The protected Super Admin configured by ROSTER_ADMIN_ID must set up the new grants.

In Admin → Manage access, choose a roster role and select permissions. Verify each member’s numeric Discord ID in the roster before granting access. Permissions combine across all matching primary and extra titles on every linked roster entry. Changes apply on the next request. Refresh the page to update controls.

- All signed-in accounts can view the roster and projects.
- Initial grants give Researcher and Architect view and edit access to Research Notes. Research Assistant gets view access. Architect can edit details on every project. Assigned employees can edit their own projects. Admins keep full access.
- These defaults are installed once. Later changes in Manage access survive restarts and repeat migrations.
- Administrators can grant permissions including Administrator. Only the Super Admin can delegate or withdraw Remove admins. This permission works independently of Administrator.
- Roster editors without admin access cannot change membership of titles with permissions. Removing a title from the dropdown preserves existing memberships and permissions. Revoke grants separately under Manage access.

For an existing D1 database without the memberId column, apply d1/project-member.sql once before deploying the updated Worker. Then apply d1/project-members.sql to existing databases for multiple assignments. New databases include both changes in schema.sql.

The Projects tab lists ongoing projects newest first. The roster administrator can add, edit, complete and reopen projects. Enter one material per line. Optional HTTPS images are loaded by the viewer's browser from the linked host. Only the URL is saved alongside project details in data/roster.sqlite.

Use Admin → Roster titles to add or remove dropdown options. The database stores changes to the defaults in `roster-titles.txt`. Removing a title preserves existing assignments but prevents new ones. Titles do not grant permissions. Apply `d1/titles.sql` before deploying this Worker version. The local server creates this table automatically.

The server requires Discord sign-in for Projects, Roster, the application script and all API requests. Any signed-in Discord account can read the roster. No Discord server membership check is performed.

To configure the administrator, sign in and copy your numeric Discord ID from Account. Add `ROSTER_ADMIN_ID=your_numeric_id` to .env and restart with `npm start`. Existing role grants persist independently of this setting.

SQLite stores records in data/roster.sqlite on this computer. Stop the server before copying this file for backup. The data folder is excluded from Git.

- `index.html` contains the signed-in interface.
- `assets/css/styles.css` defines the site styles.
- `assets/js/main.js` holds browser interactions.
- `assets/images/` stores images.

### Roster project assignments

Apply d1/project-assign.sql to existing D1 databases after the project member migrations. It preserves existing grants. Local SQLite upgrades automatically.

Expand the chevron beside a character to see their projects. Administrators and accounts granted “Assign employees to projects” can add employees to ongoing projects from the roster or the Assignees section of project details. This permission does not grant project editing, project creation, or roster editing.

### Editing assigned projects

Enter the person’s numeric Discord user ID in the roster’s Discord name or ID field. Names alone do not grant access. Anyone assigned through that roster entry can open the project and select Edit to update its title, description, materials and image. Removing the assignment revokes this access immediately. Assignment management, status changes and deletion keep their existing permissions.

### Project materials

Apply d1/material-states.sql once to existing D1 databases before deploying the Worker. Fresh databases use d1/schema.sql. Local SQLite upgrades automatically.

Each nonblank line starts as Needed. Researchers and assigned employees can request materials or cancel pending requests. Project assigners and admins can also mark items gathered or return them to Needed. The Projects tab lists pending Logistics requests across ongoing projects. Requests stay in the app. Reordering preserves status by trimmed text and occurrence number. Changing a quantity or name creates a new item.

## Research Notes

For existing D1 databases, apply `d1/notes.sql` once before deploying the updated Worker and frontend. Fresh installs use the updated schema. Local SQLite upgrades on startup.

In Admin → Manage access, grant **View research notes** for read-only access or **View and edit research notes** to create, edit, archive and restore shared notes. Admins can also delete. Both grants cover all active and archived notes. Revoke both to remove access entirely. Project and roster permissions are independent.

Notes are plain text (150-character title and 25,000-character body). If another contributor saves first, copy your draft before refreshing to merge their changes.
