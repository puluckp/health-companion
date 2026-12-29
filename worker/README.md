# Food log backend (Cloudflare Worker + D1)

Stores the log on a server, so it survives clearing Safari, switching between Safari and
the Home Screen app, and changing phones. It can also estimate calories for an entry when you tap
"Estimate calories", and change the time of an entry.

How it works:
- Each entry you log is saved on your phone first, so the page is instant and works offline.
- It is uploaded to the backend in the background. Offline entries upload later.
- When a page opens, it downloads the full log from the backend.
- Only your site, with your access code, can read or write the log.

## Set up (about 15 minutes, free tier is enough)

1. Create a free account at cloudflare.com.
2. Storage & Databases > D1 > Create database, name it `food-log`. (The table is created automatically.)
3. Workers & Pages > Create > Create Worker, name it `food-log-backend`, Deploy, then Edit code,
   replace everything with the contents of `backend.js`, and Deploy.
4. Settings > Bindings > Add > D1 database. Variable name `DB`, database `food-log`.
5. Settings > Variables and Secrets, add:
   - `ACCESS_CODE` (Secret): a code you invent. Make it long and random (20+ characters). The page asks for it once per device.
   - `ALLOWED_ORIGINS` (Text): your site address, e.g. `https://YOURNAME.github.io` (no path, no trailing slash)
6. Copy the worker address (`https://food-log-backend.<you>.workers.dev`) into `API_URL` at the top of `store.js`, commit and push.
7. Open the app. It asks for the access code once. Entries already in that browser are uploaded automatically.

## Calorie estimates (optional, needs an Anthropic API key)

1. Create an API key at console.anthropic.com and add a little credit. A day of logs costs a tiny amount.
2. Worker > Settings > Variables and Secrets: add `ANTHROPIC_API_KEY` (Secret).
3. Optional: add `MODEL` (Text) to use a different Claude model. The default is `claude-haiku-5-5`.

The key stays in the Worker. It is never in the page. Estimates only run when you tap the button.
The answer is saved with the entry, with an assumption note of at most 50 characters per food.
Calories you type yourself (for example "around 300 kcal") are used as entered.

## Updating the Worker

Paste the new `backend.js` over the old one in Edit code and Deploy. The calories column is added
to the existing table automatically; your entries are kept.

## Notes

- Safari and the Home Screen app each have their own storage. Enter the code once in each; both then show the same log.
- To sign a device out, clear the site's data in the browser. To lock everyone out, change `ACCESS_CODE`.
- Each entry is limited to 500 characters.
