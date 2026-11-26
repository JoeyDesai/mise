# Mise

A household recipe book that cooks along with you. Save recipes from a link, a photo of a cookbook page, or by telling Claude; scale them to the table; then cook one step at a time with the timers already set.

Project page: https://recipes.ridgelineva.com

## What it does

- **One shared book** for a household. Each person signs in with a name and a 6 to 8 digit PIN (lockouts after wrong tries).
- **Add from a link.** Mise reads the page's schema.org Recipe data first (ingredients, steps, times, servings, photo). When a page has none, Llama 4 Scout on Workers AI reads the page text. A link already in the book opens the copy you have. Oversized site photos are resized to 1600 px with Cloudflare Images.
- **Add from a photo** of a cookbook page, recipe card or screenshot. Workers AI reads it in about 20 seconds; the photo stays on the recipe so you can check the reading.
- **Type it in**: one ingredient per line, `# Heading` for groups, one step per line.
- **Search** by any mix of title, tag, source and ingredient (`chicken lemon`, `tag:soup`, `source:grandma`); results show the line that matched. Filter by tag or source, sort by newest, A to Z, source, most cooked or quickest.
- **Scaling** that reads like a cook wrote it: 6 tsp becomes 2 tbsp, 24 oz becomes 1 1/2 lb, amounts inside a line scale too, can sizes don't. Batch recipes ("makes 24 cookies") scale by the batch.
- **Cook mode**: how many you're feeding, a mise en place checklist, then one step at a time with the ingredients that step uses. Times written in a step ("bake 25 to 30 minutes") become one-tap timers that keep running across screens. The screen stays on.
- **Claude connector** (remote MCP server at `/mcp`, OAuth 2.1 with a PIN consent page): `import_recipe_url`, `save_recipe`, `search_recipes`, `get_recipe`, `update_recipe`, `delete_recipe`, `list_library`.
- Installable web app (PWA). The book is cached on the phone, so recipes open offline.

## How it's built

One Cloudflare Worker, plain JavaScript, no framework, one npm dependency (`@cloudflare/workers-oauth-provider`).

| Piece | Used for |
| --- | --- |
| Worker | API, sign-in, photos, the MCP connector |
| D1 | `recipes`, `cooks`, `profiles`, `sessions`, `pin_tries` |
| R2 | Dish photos and the pages they were read from |
| Workers AI | Reading photos and pages without recipe data |
| Images | Shrinking big site photos once, when saved |
| KV | Connector grants and tokens |

- `src/index.js` routes, sign-in and sessions; `src/recipes.js` storage and photos; `src/importer.js` link and photo reading; `src/mcp.js` the connector; `src/authorize.js` the connector's sign-in page.
- `public/js/kitchen.js` (ingredient parsing, scaling, unit conversion, timer detection) and `public/js/search.js` are shared by the app and the Worker.

## Run your own

You need a Cloudflare account and Node 20+.

```sh
npm install
npx wrangler login
npx wrangler d1 create mise
npx wrangler r2 bucket create mise-photos
npx wrangler kv namespace create OAUTH_KV
```

In `wrangler.jsonc`:

1. Set `account_id` to yours (or remove it).
2. Paste the D1 `database_id` and the KV `id` from the commands above.
3. Change `routes` to your own domain (or remove it to use `*.workers.dev`), and set `vars.APP_URL` to the address the app will live at.

Then:

```sh
npx wrangler d1 migrations apply mise --remote
npx wrangler deploy
```

Open the app and create your household. The first visitor creates the first profile; after that, people are added from Settings.

To connect Claude: in Claude, open Settings → Connectors → Add custom connector, and use `https://<your domain>/mcp`. Sign in with your name and PIN on the page that opens.

Local development: put `APP_URL=http://localhost:8788` in `.dev.vars`, then

```sh
npx wrangler d1 migrations apply mise --local
npx wrangler dev --port 8788
```

Workers AI calls go to your account even in local dev. `deploy.sh` and `wr` are the author's helpers for a machine with two Cloudflare logins; plain `npx wrangler` works for everyone else.

## Limits

- Some recipe sites refuse automated readers (Smitten Kitchen, for one). Send those links to Claude, which opens the page itself.
- On iPhone, a timer rings when Mise is on screen; a locked phone or another app in front means it rings when you come back.

## License

MIT. See [LICENSE](LICENSE).
