GEF & JINI - SHARED GALLERY (HTML + CSS + JavaScript + Supabase)

SET UP
1. Supabase > SQL Editor > New query: paste supabase/setup.sql and Run. (Safe to run again.)
   For Drive links and folder imports, also run supabase/drive-links.sql.
   Run it again after app updates that add database columns or tables; album covers and shared MP3 music need this update.
   For an existing background_music table, add a nullable text column named cover_path in Table Editor.
   If album covers still report a missing column, run:
   alter table public.albums add column if not exists cover_media_id uuid references public.media(id) on delete set null;
   notify pgrst, 'reload schema';
2. Open config.js and paste your Project URL and your PUBLISHABLE key
   (the same two values as NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local).
   NEVER paste the secret / service_role key here.
3. Accounts: use the ones you made with "npm run admins" (gef and jini, with the passwords you chose).
   If you haven't made them: Supabase > Authentication > Users > Add user,
   email gef@gefandjini.app and jini@gefandjini.app, tick "Auto confirm", choose passwords.
   Also keep "Allow new users to sign up" turned OFF.
4. To import a Google Drive folder, enable the Google Drive API, configure the OAuth consent screen, and create
   an OAuth Web application client ID. Add each app origin to Authorized JavaScript origins (for example,
   http://127.0.0.1:5500 and your deployed origin). If the consent screen is in Testing, add the Google accounts
   that will connect as test users. Put the client ID in drive-config.js; never add a client secret.
   The app requests read-only Drive metadata access. Sign in to Google when prompted. The selected folder must be
   shared with the Google account you use, and its files must be viewable by link for previews. Folder imports add
   direct-child photos and videos; nested folders and other file types are skipped. The Google access token stays
   in memory only, until the page reloads or the token expires.

RUN
VS Code > Open Folder > this folder > Live Server > Go Live. Sign in as Gef or Jini.
Browsers may block music autoplay until you press Play once.
Drag the shared music player's top handle to move it; drag its bottom-right corner to resize it. Its position and size are saved in that browser.
In Timeline, Favorites, or an album, choose Select items to select photos/videos, select all visible items, move them to another album, or send them to Recently Deleted (restorable for 30 days). In Recently Deleted, select individual items or all items to restore or permanently delete them. Delete an album from its album card or detail view; its media stay in your gallery.

PUT IT ONLINE SO YOU BOTH CAN USE IT
Upload this folder to a PRIVATE GitHub repository, add your partner as a collaborator,
then connect the repo to Vercel, Netlify or Cloudflare Pages (static site, no build command).
config.js only holds the public key, so it is safe to commit. Never commit the secret key.

FILE SIZE LIMITS (set by Supabase, not by this app)
Free plan: 1 GB total, 50 MB per file. Bigger files need a paid Supabase plan; then raise the limit in
Supabase > Storage > Settings. Files over 6 MB upload in resumable pieces.

FILES
index.html, styles.css, app.js (screens), store.js (Supabase), config.js (Supabase public keys),
drive-config.js (Google OAuth client ID), assets/ (pictures)
