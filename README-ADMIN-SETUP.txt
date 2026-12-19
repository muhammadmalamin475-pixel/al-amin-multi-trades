AL-AMIN MULTI TRADES — ADMIN DASHBOARD SETUP

WHAT THIS ZIP CONTAINS
- index.html: public website with a live product catalogue section
- admin.html: private admin sign-in and product manager
- config.js: paste your Supabase project URL and anon/public key here
- supabase-setup.sql: database tables, access rules and image storage setup
- assets/: your existing logo and hero image

IMPORTANT
This is a static Netlify website. To safely manage listings across phones and computers, it needs a hosted database. This package uses Supabase. The dashboard is not live until the one-time Supabase setup below is completed.

STEP 1 — CREATE A FREE SUPABASE PROJECT
1. Visit https://supabase.com/ and create an account/project.
2. Save the database password somewhere private.
3. In the project, open SQL Editor, create a new query, paste all of supabase-setup.sql and click Run.

STEP 2 — CREATE YOUR ADMIN LOGIN
1. In Supabase, open Authentication > Users.
2. Add a user with your own email and a strong password. Do not enable public sign-ups.
3. Copy that user's UID.
4. In SQL Editor, run this command after replacing the placeholder with the UID:
   insert into public.admin_users (user_id) values ('PASTE-AUTH-USER-UID-HERE');
   Keep the single quotes around the UID.

STEP 3 — CONNECT THE WEBSITE
1. In Supabase open Project Settings > API (or API Keys).
2. The Project URL and publishable (public) key have already been added to config.js. Do not replace them unless your Supabase project changes. NEVER copy the service_role/secret key.
3. The config.js file is already configured. You do not need to edit it.

STEP 4 — DEPLOY TO NETLIFY
1. Extract this ZIP on your computer.
2. Upload the CONTENTS of the extracted folder to your Netlify site's deploy area (the folder containing index.html, admin.html, config.js, supabase-setup.sql and assets).
3. Wait for Netlify to publish the deploy.
4. Public website: https://al-amin-multi-trades.netlify.app/
5. Admin dashboard: https://al-amin-multi-trades.netlify.app/admin.html

USING THE DASHBOARD
- Sign in with the admin email/password you created in Supabase.
- Choose Cars, Phones or House/Land; add title, price, location, condition, description and up to 5 photos.
- Save product. Listings with Available status appear on the public website.
- Edit or delete listings from the dashboard. Sold/Rented/Hidden listings do not appear publicly.

SECURITY NOTES
- Keep public sign-ups disabled in Supabase.
- Never place the Supabase service_role/secret key in config.js or any website file.
- Only the user UID added to public.admin_users can add, edit or delete listings.
- The anon/public key is designed for browser use; database and storage access are restricted by the SQL policies.
