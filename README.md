# Selafaz

Wedding wishes from every table. Guests scan the QR code, record a video of up to a minute or choose a photo, add a few words, and see everyone else's wishes.

- **Site:** plain HTML, CSS and JavaScript in `public/`. There is no build step. It can be added to the home screen and keeps an unsent wish on the phone if the signal drops.
- **Server:** one Cloudflare Worker in `src/`.
- **Words and cover pictures:** Cloudflare D1.
- **Videos and photos:** a private Backblaze B2 bucket. Guests only reach it through the Worker, which keeps them in Cloudflare's cache.

## Change the couple or the look

- Names, prompts and first lines: `public/js/config.js`
- Colours and fonts: `public/theme/theme.css`
- Pictures and the emblems that guests pick: `public/theme/theme.js`. New picture files also go in the list in `public/sw.js`.

## Run it on your computer

```sh
npm install
cp .dev.vars.example .dev.vars   # then fill in the B2 details
npm run dev
npm test                         # needs Chrome, but no B2 keys
```

## Put it online

Cloudflare builds the site from this repository. In the dashboard, open **Workers & Pages**, select **Create application**, then **GitHub**, and pick this repository. Name the Worker `selafaz` and keep the deploy command as `npx wrangler deploy`. Every push to `main` then updates the site.

The `selafaz` D1 database already exists, and its id is in `wrangler.jsonc`. To set the site up in another Cloudflare account, make a new database, put its id there, and create the table:

```sh
npx wrangler d1 create selafaz
npx wrangler d1 migrations apply selafaz --remote
```

Then add three secrets to the Worker, under **Settings**, **Variables and Secrets**. Choose the type **Secret** for all three, because plain text values are removed by the next build. Never put them in a file that is committed.

| Secret | What it is |
| --- | --- |
| `B2_KEY_ID` | The key ID of a B2 application key |
| `B2_APPLICATION_KEY` | The key itself, limited to one bucket, with read and write access |
| `B2_BUCKET` | The bucket's name |

## Take a wish down

There is no host page yet. In the Cloudflare dashboard, open the `selafaz` D1 database and run this in its console, using the id from the wish's web address:

```sql
UPDATE wishes SET hidden = 1 WHERE id = '...';
```

The wish leaves the wall at once. Its video or photo can stay in Cloudflare's cache for up to an hour.

## Limits

One minute and 95 MB for each video, 5 MB for each photo, and 9.5 GB for everything together, which stays inside B2's free 10 GB. They are set in `src/index.ts` and `public/js/config.js`.
