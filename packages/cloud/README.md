# Tabs Cloud

Syncs your coding sessions between your computers and keeps a copy of your backups, on your own free Cloudflare account. Nobody else runs a server for it.

## What it can see

Everything is sealed on your computer with a key made from your passphrase before it is sent. The passphrase and the key never leave your computers, so Cloudflare, or someone who copied the database, cannot read a session or a backup.

Not sealed: session ids, backup object names, sizes, times, your computers' names and ids, and the address and Google client id you set up with. Your email is stored in the Worker's settings.

Only the one Google account you name can sign a computer in. Each computer then has its own token, which you can remove under Settings > Backup & storage > Tabs Cloud. A removed computer that is still signed in to your Google account can join again, so for a lost or stolen computer also sign it out at myaccount.google.com.

A lost passphrase cannot be recovered.

## Set up

You need a free Cloudflare account and Node. Tabs shows the command filled in under Settings > Backup & storage > Tabs Cloud:

```
pnpm --filter @boathouse/cloud run setup --email=<google email> --client=<oauth client id>
```

It uses Cloudflare's own `wrangler`. If you are not signed in, your browser opens and you sign in yourself. It may ask you to pick a `workers.dev` name the first time. At the end it prints your address; paste it into Tabs.

Add `--dry-run` to see the steps without changing anything. If your sign-in reaches more than one Cloudflare account, add `--account=<id>`.

## Update

Run the same command again. Your data stays. The settings are kept in `wrangler.local.json` (not in git), so after the first time the arguments can be left out.

## Remove

To delete only your data, use Start over > Delete in Tabs. To take the whole thing away, delete the `tabs-cloud` Worker and the `tabs-cloud` D1 database in the Cloudflare dashboard, or from this folder:

```
npx wrangler@4 delete --config wrangler.local.json
npx wrangler@4 d1 delete tabs-cloud
```

## Free limits

100,000 requests a day, 500 MB of storage. Tabs Cloud stops taking uploads at 400 MB. Anyone who learns your address can use up your requests for the day, though they cannot read anything, so keep it to yourself. If it says it is full or has a problem, try again after midnight UTC or keep fewer backups.
