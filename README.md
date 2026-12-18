# Ela Capture Website

Photography studio website built with React and Vite.

## Run locally

```sh
npm install
npm run dev
```

## Build

```sh
npm run build
npm run preview
```

## Deploy to Vercel

Import this repository into Vercel. Vercel detects Vite automatically; use
`npm run build` as the build command and `dist` as the output directory.

The booking form currently opens a prefilled WhatsApp message and stores
enquiries in the submitting browser's local storage. It does not send bookings
to a shared database or provide authenticated admin access.

## Customer feedback

The customer feedback section uses Swiper and the included Google Apps Script
backend at `backend/google-apps-script/`. Public reviews are returned only
after the studio approves them. Until the backend is connected, the section
shows the site's existing featured testimonials and the feedback form explains
that submissions are not configured.

### Connect Google Sheets and email notifications

1. Create a Google Sheet for feedback. Open **Extensions → Apps Script**, copy
   `backend/google-apps-script/Code.gs` into `Code.gs`, and add an HTML file
   named `Admin` containing `backend/google-apps-script/Admin.html`.
2. In Apps Script **Project Settings → Script properties**, add:
   - `SHEET_ID`: the ID from the Google Sheet URL.
   - `OWNER_EMAIL`: the studio inbox for new-review notifications.
   - `ADMIN_TOKEN`: a private, randomly generated token of at least 32
     characters. Do not put this token in the website or its environment.
3. Deploy the script as a **Web app**, executing as yourself and allowing
   access to anyone. Complete the Google authorization prompts for Sheets,
   Drive photo storage, and email. The script creates the `Feedback` sheet tab
   on first use.
4. Copy the deployed `/exec` URL into `VITE_FEEDBACK_API_URL` in `.env.local`
   (copy `.env.example` as a starting point), or set it as a Vercel environment
   variable. Rebuild/redeploy the website after changing it.
5. To review submissions, open the deployed URL with `?page=admin` and enter
   the admin token. Only reviews with display consent can be approved. Approval
   makes a submitted photo public; rejected photos remain private.

Apps Script sends email notifications to `OWNER_EMAIL`. Review submission and
approval data is stored in the Google Sheet; submitted photos are kept in Drive
until approved. To link directly to the studio's Google review form, set
`VITE_GOOGLE_REVIEW_URL` to the Google Business Profile review URL and rebuild.
If it is unset, the button opens a Google Maps search for Ela Capture in Erode.

## Private client galleries

Client galleries use Supabase Auth, a private database schema, and a private
Storage bucket. The browser only receives the Supabase project URL and anon
key; never add a service-role key to a `VITE_` variable.

1. Create a Supabase project and set `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` in `.env.local` (or your hosting provider).
2. Apply `supabase/migrations/20261203000000_client_galleries.sql` with the
   Supabase CLI or SQL editor. With the CLI, link the project and run
   `supabase db push`.
3. Deploy `gallery-login` and `create-gallery` from the linked project with
   `supabase functions deploy gallery-login` and
   `supabase functions deploy create-gallery`. Supabase provides their
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`
   secrets automatically.
4. Create the studio owner's Auth user in Supabase, then promote that user
   using the SQL editor:

   ```sql
   update auth.users
   set raw_app_meta_data =
     coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
   where email = 'owner@example.com';
   ```

   Sign in again after changing the role. The admin interface is available at
   `/#gallery-admin`; database row-level security also checks the admin claim,
   so hiding the route is not the security boundary.
5. Rebuild/redeploy the website after setting its `VITE_` variables.

The admin page creates Auth users with generated, non-deliverable email
identifiers. Supabase Auth stores their passwords securely; the app does not
save passwords in the gallery tables. Gallery codes are shown once after
creation, and clients can also sign in with the optional phone number supplied
when the gallery was created. Password resets are handled by the studio over
WhatsApp. Gallery photos are stored in a private bucket and served with
short-lived signed URLs. The client view supports favourites, album selections,
single-photo downloads, and ZIP downloads.
