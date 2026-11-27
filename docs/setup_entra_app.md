# Setting up the Microsoft Entra app registration

The CLI authenticates against the Microsoft Graph API with the OAuth
device-code flow, using an app registration that **you** create. This takes
about five minutes and is free.

## 1. Create the app registration

1. Go to <https://entra.microsoft.com> → **Microsoft Entra ID** →
   **App registrations** → **New registration**.
2. Name it (e.g. `onenote-convert-to-md`).
3. **Supported account types**: choose *Personal Microsoft accounts only*
   if you only need your own OneNote, otherwise *Accounts in any
   organizational directory and personal Microsoft accounts*.
4. **Redirect URI** (optional but recommended): platform *Mobile and desktop
   applications*, URI `http://localhost`.
5. Click **Register**. Copy the **Application (client) ID** from the
   Overview page — this is your `--client-id` / `ONENOTE_CLIENT_ID`.

## 2. Allow the device-code (public client) flow

The device-code flow needs the app to be a *public client*:

1. In your app registration, open **Authentication**.
2. Under **Advanced settings**, set **Allow public client flows** to **Yes**.
3. Save.

## 3. Add the Graph permission

1. Open **API permissions** → **Add a permission** → **Microsoft Graph** →
   **Delegated permissions**.
2. Search for `Notes.Read` and add it.
3. (Optional) **Grant admin consent** is not needed for delegated
   permissions — you consent on first sign-in.

## 4. Use it with the CLI

```sh
npm start -- list                                   # uses ONENOTE_CLIENT_ID
ONENOTE_CLIENT_ID=<your-client-id> npm start -- list
npm start -- export --notebook "My Notebook" --out ./export --client-id <your-client-id>
```

On the first run the CLI prints a message like:

```
To sign in, use a web browser to open https://microsoft.com/devicelogin and enter code XXXXXXXX
```

Open the link, enter the code, sign in with your Microsoft account. The
token is cached in `~/.onenote-convert-to-md/token.json` (refresh tokens
included, so later runs are silent). Delete that file to sign in again.

## Troubleshooting

- `AADSTS50011: The redirect URI ... is not registered` — add
  `http://localhost` as a *Mobile and desktop applications* redirect URI.
- `AADSTS700016: Application ... not found` — wrong client id, or the app is
  in a different tenant than the account you sign in with.
- `403 Insufficient privileges` — the `Notes.Read` delegated permission is
  missing or not consented; re-add it and sign in again (delete the cached
  token).
