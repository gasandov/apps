# Google sign-in setup (Recipes)

What the owner does once so that people can enter with Google ([ADR 0005](decisions/0005-sign-in.md), [ADR 0024](decisions/0024-sync-code-and-google.md)). It takes about 20 minutes. Until the last step nothing changes for anyone: the API says that Google isn't available, and everything else works as before.

You need a Google account, and access to the Cloudflare account that has the `recipes-api` Worker. Use a Google account that you will keep: whoever loses it can't change this setup.

**Cost:** US$0. None of Google's pages that we read asks for a card or a billing account for this, but none says so in as many words. If the console asks for one, stop and ask.

> Written from Google's documentation on 2026-12-28, without opening the console. Steps marked **(not checked)** may have another name or place on the screen.

## 1. Create the project

1. Open <https://console.cloud.google.com> and sign in. Accept the terms if it asks.
2. At the top, open the list of projects and choose **New project** **(not checked)**. Name it `recetas`. Leave the organization as it is. Create it, and check that it is the one selected at the top.

## 2. Register the app

1. Open <https://console.cloud.google.com/auth/overview>. It is called **Google Auth Platform**. Choose **Get started** **(not checked)**.
2. App name: `Recetas`. Support email: yours. People may see it.
3. Audience: **External**, which means anyone with a Google account.
4. Contact email: yours. Google writes there before it deletes or changes anything, so read it.
5. Accept the policy and create it.

Don't add a logo: it would need a verification that we don't want yet (see [below](#what-people-see)).

## 3. Choose what the app may ask for

1. In the menu, **Data access** → **Add or remove scopes** **(not checked)**.
2. Tick only `openid` and `.../auth/userinfo.email`. Save.

Google wants one more than `openid`. The app reads neither the address nor the name: it only keeps the number that Google gives to the account.

## 4. Create the client

1. In the menu, **Clients** → **Create client**. Type: **Web application**, also for the phones, because our server is the one that talks to Google. Name: `recipes-api`.
2. Leave **Authorized JavaScript origins** empty.
3. In **Authorized redirect URIs** add these two, exactly like this, without a slash at the end:
   - `https://recipes-api.apps-recipes-api.workers.dev/auth/callback/google`
   - `http://localhost:8787/auth/callback/google` (only to try it on your computer)
4. Create it. Copy the **client ID** and the **client secret** to your password manager now: Google shows the secret [only this once](https://support.google.com/cloud/answer/15549257). If it gets lost, add another one to the same client.

Never put the secret in the repo, in a chat or in an issue. Changes here may take from 5 minutes to a few hours to work.

## 5. Publish it

In the menu, **Audience** → **Publish app** → confirm. The status must be **In production**.

In **Testing**, an app is limited to 100 people from a list. Apps that only ask for what step 3 has are [exempt from that list and from its warning](https://support.google.com/cloud/answer/15549945), so this step only makes sure. It should ask for no verification **(not checked)**: if it says that one is required, stop and ask.

## 6. Give the secrets to Cloudflare

Only after the PR that adds Google sign-in to the API is merged and deployed. In a terminal, in `apps/recipes-api`, with `npx wrangler login` done:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
openssl rand -base64 32   # Copy what it prints, for the next one
npx wrangler secret put BETTER_AUTH_SECRET
```

Each one asks for its value: paste it and press Enter. They work at once, with no deploy, and only when all three are there.

`BETTER_AUTH_SECRET` protects the cookie of a sign-in while the person is at Google. Nobody needs to keep a copy: changing it only breaks the sign-ins of those minutes.

## 7. Check it

1. Open <https://recipes-api.apps-recipes-api.workers.dev/sync/ways>. It must say `{"google":true}`.
2. Open `https://recipes-api.apps-recipes-api.workers.dev/auth/start?to=web&challenge=` followed by 64 letters `a`. Google must ask which account to use. Choose one: you go back to the web version, with `#google=` in the address. Nothing else happens until the app has its button.
3. In Cloudflare → `recipes-api` → Metrics, look for errors of **exceeded CPU** (1102) in the next days. If there are any, tell us: the way of signing in has to change ([hosting.md](hosting.md#google-sign-in)).

| What Google says | Why |
| --- | --- |
| `redirect_uri_mismatch` | The address of step 4 isn't exactly the same, or the change hasn't arrived yet |
| `invalid_client` | The client ID is another one, or has a space |
| `disallowed_useragent` | The page was opened inside another app, such as Instagram. Open it in the browser |

If the app comes back with `#google-error=failed`, the client secret is probably wrong.

## To turn it off

`npx wrangler secret delete GOOGLE_CLIENT_ID`. Nobody can enter with Google any more; the devices that are already in a space stay in it.

## Keep in mind

- **Google deletes a client that nobody uses for six months**, and writes to the contact email 30 days before. Signing in once is enough to keep it.
- <a id="what-people-see"></a>**What people see:** without a verification, Google shows our address (`workers.dev`) instead of the name «Recetas». To show the name and a logo it wants a home page and a privacy policy on a domain that we prove is ours. It is free, but better once the app has a domain of its own.
- A new address for the API or the web version needs a new redirect address in step 4, and `API_ORIGIN` and `SITE_ORIGIN` in `apps/recipes-api/wrangler.jsonc`.

## On your computer

Copy `apps/recipes-api/.env.example` to `.env` in the same folder and fill it in. Git ignores it. Then `npx wrangler d1 migrations apply recipes --local` and `pnpm --filter @apps/recipes-api dev`.
