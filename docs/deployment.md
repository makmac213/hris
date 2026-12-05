# Deployment

How the web app runs online: Next.js on Vercel, with the data and sign-in on Supabase.

| Piece | Where |
| --- | --- |
| App | Vercel project `halden-hris`, built from `main` of `makmac213/hris`. Every push to `main` deploys to production; other branches get preview links |
| Database, auth, storage | Supabase project `halden-hris` (ref `ujflbafemieirmdegrbn`), free tier, migrations 0001 to 0021 applied |

The product is now called PinoyHRIS. The Vercel and Supabase projects keep their `halden-hris` names and the Supabase ref is unchanged, so nothing has to move.

## Environment variables on Vercel

Set for Production and Preview.

| Variable | Value | Notes |
| --- | --- | --- |
| `PINOYHRIS_DATA` | `supabase` | Needed at build time too, so pages render per request |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://ujflbafemieirmdegrbn.supabase.co` | Public |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The project's legacy anon key | Public. It can read no tables (migration 0019) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase, Project Settings, API Keys, `service_role` | Secret. Added by hand as a Sensitive variable, never committed or pasted in chat |
| `PINOYHRIS_APP_URL` | The production address, for example `https://halden-hris.vercel.app` | Used in sign-up emails |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Not set yet | Without them, rate limits are counted per server instance. Add an Upstash Redis database before real customers |
| `PINOYHRIS_DEMO_DOMAIN`, `PINOYHRIS_DEMO_PASSWORD` | Optional | Turn on `/demo`, the demo company's sign-in. See [Demo company](demo-company.md) |
| `TURNSTILE_SECRET_KEY` | Not set yet | Without it, sign-up has no captcha |

The app still reads the older `HALDEN_DATA`, `HALDEN_APP_URL` and `HALDEN_DEV_TOKENS` names when the `PINOYHRIS_` ones aren't set, so an existing deployment keeps working. Rename them on Vercel when convenient.

After changing a variable, redeploy so the build picks it up.

## Supabase Auth settings

In Supabase, Authentication, URL Configuration:

- Site URL: the production address.
- Redirect URLs: `<app>/auth/callback`, `<app>/signup/confirm`, and a wildcard for preview links such as `https://halden-hris-*.vercel.app/**`.

The email provider is on by default. Google, Azure and SAML are only needed once a company uses single sign-on.

The built-in Supabase email sender only delivers to members of the Supabase organization and allows a few emails an hour. Set up custom SMTP (Authentication, Emails, SMTP settings) before inviting anyone else.

## Creating the first company

There is no public sign-up page yet, so the first company starts from the API:

```sh
curl -s https://<app>/api/v1/signup -H 'content-type: application/json' -d '{
  "company_name": "Your company",
  "admin": { "first_name": "First", "last_name": "Last", "work_email": "you@example.com", "job_title": "HR Director" }
}'
```

The answer is always "check your email". Open the link in the email: `/signup/confirm` signs you in, creates the company with you as its admin, and opens Settings. From then on, sign in at `/sign-in` with the same email.

Two things to know about the links:

- The sign-up link is sent by the server, so Supabase puts the session in the address fragment. `/signup/confirm` is a browser page that reads it, stores the session in cookies, then calls `POST /api/v1/signup/confirm`.
- The sign-in link from `/sign-in` uses PKCE, so it has to be opened in the same browser that asked for it.
