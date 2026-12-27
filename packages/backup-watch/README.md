# Backup watch

A small Cloudflare Worker that checks the off-site backups of a hosted Tabs server from outside that server. Once an hour it lists the backup bucket and, only if all is well, pings a health check that you own. If the pings stop, the health check emails you.

Silence is the alarm. A server that is down, a Worker that is down, a bucket that cannot be read and a bad backup all end in the same email.

**Tabs does not upload backups to such a bucket yet, and nothing in the app uses this.** It does nothing until you set it up yourself.

## What it checks

It pings only if all of these hold:

- A complete backup is less than 8 hours old. Backups run every 6.
- The last restore drill passed, less than 8 days ago.
- No file is more than 2 days past the time the bucket's delete rules should have removed it, and no file is in a folder without a rule.
- The bucket holds less than 1.5 times the size you expect.

An error from the store counts as a failure.

It has no web page, holds no passphrase, and writes and deletes nothing. Cloudflare has no read-only way to connect a Worker to a bucket, so that last part is a promise of the code (`src/worker.ts`), not of Cloudflare. The bucket's lock rules apply to it as well.

It cannot tell a real backup from junk of the right shape, because backups are sealed. The restore drill on the server does that. It also cannot help if someone gets into your Cloudflare account and changes the Worker as well as the backups, so turn on two-step sign-in there.

## Set up

You need a Cloudflare account with R2 turned on, Node, and a health check at a service such as healthchecks.io with a period of 1 hour and a grace time of 2 hours. Then:

```
pnpm --filter @boathouse/backup-watch run setup --bucket=<bucket name> --expected-gb=<size>
```

This prints the commands to run and changes nothing. They make the bucket and its rules if you do not have them, put the Worker on your account and ask you for the address of the health check. Keep that address to yourself: anyone who has it can report that all is well.

**The size to expect** is about 14 times your files plus 175 times the database: 6 weeks of weekly sets with a database copy every 6 hours, and 7 monthly sets. With 1 GB of files and a 50 MB database that is about 23 GB. One GB is 1,000,000,000 bytes here.

Afterwards, wait for the first ping and check that the health check turned green. Then try the alarm once: pause backups for half a day, or run the commands again with a size that is far too small, and see that the email arrives.

## When the email comes

The reason is in the Worker's log: in the Cloudflare dashboard under `tabs-backup-watch`, or with

```
npx wrangler@4 tail --config wrangler.local.json
```

which shows the next run, at 23 minutes past the hour. If your data has grown, print the commands again with a new size and run the ones for the settings and the deploy.

## The bucket it expects

| Folder | Contents | Locked for | Deleted after |
| --- | --- | --- | --- |
| `w/<week>/` | A set: every file at the start of the week, then each backup of that week | 35 days | 42 days |
| `m/<month>/` | A set: one full backup a month | 180 days | 200 days |
| `locktest/` | Small files the server tries to delete, to see that the lock holds | 1 day | 2 days |
| `live/` | Which server is in charge, and the last drill | | never |

The numbers are in `src/rules.json`. Two kinds of small JSON file are not sealed, because the Worker reads them:

- `<set>/done/<any name>.json`, uploaded last, once every file of a backup is in the set: `{ "v": 1, "taken": "2026-01-31T06:00:00Z", "objects": 1200, "bytes": 734003200 }`. `taken` is when the backup was made. `objects` and `bytes` count every file in the set at that moment, as stored, apart from the ones in `done/`. Without this file the set counts as still uploading. If a file it counted has gone or is shorter, the backup counts as incomplete.
- `live/drill.json`, replaced after every restore drill, also a failed one: `{ "v": 1, "ok": true, "at": "2026-01-31T07:00:00Z" }`.

For both, the age is taken from the store's own upload time or the time in the file, whichever is older. A server with a wrong clock cannot make a backup look newer.

## Update and remove

To update, deploy again with the same command. To remove it, run this here and then delete the health check. The bucket and its backups are not touched.

```
npx wrangler@4 delete --config wrangler.local.json
```

## Free limits

One run an hour is far below the free plan's limit on requests. That plan also gives each run 10 milliseconds of processor time, and reading a list of many thousands of files can take longer. A run that is cut off sends no ping, so it looks like a missed check and never like a pass. If the log says a run went over its limit, the paid Workers plan gives it more.
