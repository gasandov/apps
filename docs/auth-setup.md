# Google sign-in setup (Recipes)

What the owner does once so that people can enter with Google ([ADR 0005](decisions/0005-sign-in.md), [ADR 0024](decisions/0024-sync-code-and-google.md)). It takes about 20 minutes. Until step 6 nothing changes for anyone. That step publishes the API again with the same code, so do it when you can check it afterwards.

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
3. In **Authorized redirect URIs** add only this one, exactly like this, without a slash at the end:
   `https://recipes-api.apps-recipes-api.workers.dev/auth/callback/google`
4. Create it. Copy the **client ID** and the **client secret** to your password manager now: Google shows the secret [only this once](https://support.google.com/cloud/answer/15549257). If it gets lost, add another one to the same client.

Never put the secret in the repo, in a chat or in an issue. Changes here may take from 5 minutes to a few hours to work.

## 5. Leave it in Testing for now

In the menu, **Audience**. The user type must be **External**. Leave the status in **Testing**: Google doesn't let us publish yet (owner, 2026-12-29), and we don't need it to.

In **Testing**, an app is limited to 100 people from a list. But apps that only ask for what step 3 has are [exempt](https://support.google.com/cloud/answer/15549945): their users "do not need to be in the trusted user list, they will not see a warning message, and their authorizations will not expire after 7 days". If step 3 has any other scope, that stops being true.

**To publish it later**, Google asks every app in production for [a home page, a privacy policy and terms of service](https://support.google.com/cloud/answer/15549049), which we don't have yet.

## 6. Give the secrets to Cloudflare

From this step on, people see «Continuar con Google» in the web version. So do it only once the PRs of S7.2 (entering, linking and moving, and Google's logo) are merged, and both the API and the web version are deployed. Phones don't show the button until S7.3.

Open a terminal in `apps/recipes-api` and run these lines **one at a time**, waiting for each to end.

First, if you haven't on this computer:

```sh
npx wrangler login
```

Then this one, which makes the third secret by itself and sends the three together:

```sh
(cat; echo; echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)") | npx wrangler secret bulk
```

It seems to do nothing: it is waiting for you. Paste these two lines with your values, without spaces or quotes, press Enter, and then Control + D:

```
GOOGLE_CLIENT_ID=your client ID
GOOGLE_CLIENT_SECRET=your client secret
```

It must say that it created 3 secrets **(not checked)**. What you paste stays on the screen, but not in a file nor in the terminal's history: close the window afterwards. Don't use `echo` or `printf` with the values, which would leave them in the history.

This is one live deploy of the same code. If you ever set one alone, with `npx wrangler secret put <NAME>`, that is another one. Google is only offered while the three are there.

`BETTER_AUTH_SECRET` protects the cookie of a sign-in while the person is at Google. Nobody needs to keep a copy: changing it only breaks the sign-ins of those minutes.

## 7. Check it

1. Open <https://recipes-api.apps-recipes-api.workers.dev/sync/ways>. It must say `{"google":true}`.
2. Open the web version in a private window, so that your own devices aren't touched. In **Ajustes → Sincronizar entre dispositivos**, press **Continuar con Google** twice: the second one is in the question. Google must ask which account to use. An account that is new here comes back to «Esta cuenta no tiene recetas». Press **Guardar mis recetas**: it must show a code and then «Sincronizado».
3. In another private window, or another browser, enter with the same account: it must say «Sincronizado», without a code.
4. To leave nothing behind, press **Eliminar mis datos de la nube** in one of them. It deletes only that space, and the account can be used again.
5. In Cloudflare → `recipes-api` → Metrics, look for errors of **exceeded CPU** (1102) in the next days. If there are any, tell us: the way of signing in has to change ([hosting.md](hosting.md#google-sign-in)).

| What Google says | Why |
| --- | --- |
| `redirect_uri_mismatch` | The address of step 4 isn't exactly the same, or the change hasn't arrived yet |
| `invalid_client` | The client ID is another one, or has a space |
| `disallowed_useragent` | The page was opened inside another app, such as Instagram. Open it in the browser |

If the app says that it couldn't enter with Google, try again from its button. If it still fails, the client secret is probably wrong.

## To turn it off

`npx wrangler secret delete GOOGLE_CLIENT_ID`, which is a live deploy too. Nobody can enter with Google any more; the devices that are already in a space stay in it.

Once people use Google, this locks out those who have nothing else: whoever has no sync code and loses their only device, or disconnects it, can't get to their recipes in the cloud until Google is back. Their spaces and links are kept, so setting the three secrets again with the same Google client brings them back.

## Keep in mind

- **Google deletes a client that nobody uses for six months**, and writes to the contact email 30 days before. Signing in once is enough to keep it.
- <a id="what-people-see"></a>**What people see:** without a verification, Google shows our address (`workers.dev`) instead of the name «Recetas». To show the name and a logo it wants a home page and a privacy policy on a domain that we prove is ours. It is free, but better once the app has a domain of its own.
- A new address for the API or the web version needs a new redirect address in step 4, and `API_ORIGIN` and `SITE_ORIGIN` in `apps/recipes-api/wrangler.jsonc`.

## On your computer

Only to try it while developing. Google asks for [a project of its own](https://developers.google.com/identity/protocols/oauth2/policies) for this, apart from the live one:

1. Repeat steps 1 to 4 with a second project, `recetas-local`. Its only redirect address is `http://localhost:8787/auth/callback/google`. Leave it in **Testing**.
2. Copy `apps/recipes-api/.env.example` to `.env` in the same folder and fill it in with that client. Git ignores it. Use `.env`, not `.dev.vars`: the tests would read the latter, and fail.
3. In `apps/recipes-api`, run `npx wrangler d1 migrations apply recipes --local`, and then `pnpm dev`.
