// The Claude connector: a small MCP server (Streamable HTTP, stateless JSON responses).
// Claude does the reading (links, photos of cookbook pages, typed or spoken recipes) inside the user's own
// Claude subscription; these tools only read and write the household's recipe book.
import { listRecipes, getRecipe, createRecipe, updateRecipe, deleteRecipe, findByUrl } from './recipes.js';
import { readPage } from './importer.js';
import { searchRecipes } from '../public/js/search.js';
import { scaleLine } from '../public/js/kitchen.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Mise is the user's household recipe book. Use these tools to add recipes, find them and change them.

Adding a recipe:
- A link: call import_recipe_url with it. If that fails (the site blocks apps, or has no recipe data), open the page yourself, then call save_recipe with what you read and source_url set to the link.
- A photo (cookbook page, recipe card, handwriting, a screenshot): read it carefully and call save_recipe. Copy every ingredient line exactly as written, quantities and notes included; never invent or convert amounts. Put the book title and page in source_name ("Salt Fat Acid Heat, p. 214"), or "Grandma's card" and the like for family recipes.
- A recipe told or typed in chat: tidy it into ingredient lines and steps and call save_recipe.
Save right away without asking for confirmation, then reply in one or two lines with the title and the link to it in Mise. Add 2 to 5 short lowercase tags a cook would filter by (course, cuisine, main ingredient), reusing existing tags from list_library when they fit.

Finding recipes: search_recipes matches every word against titles, tags, sources and ingredients ("chicken lemon", "tag:soup", "source:smitten"). get_recipe returns one in full; pass servings to get the ingredients scaled.
Changing a recipe: update_recipe (ingredients and steps are replaced as whole lists, so send every line).`;

const lineList = (what) => ({
  type: 'array', items: { type: 'string' },
  description: what === 'ingredients'
    ? 'One ingredient per line, exactly as written: "1 1/2 cups all-purpose flour, sifted", "Salt, to taste". A line starting with "# " is a heading for the lines under it ("# For the sauce").'
    : 'One step per line, without step numbers. A line starting with "# " is a heading for the steps under it ("# Make the dough").',
});

const RECIPE_FIELDS = {
  title: { type: 'string' },
  ingredients: lineList('ingredients'),
  steps: lineList('steps'),
  servings: { type: 'number', description: 'How many people the recipe as written serves; used for scaling' },
  yield_text: { type: 'string', description: 'The yield as written, when it is not plain servings ("Makes 24 cookies", "One 9-inch pie")' },
  prep_min: { type: 'number' },
  cook_min: { type: 'number' },
  total_min: { type: 'number' },
  description: { type: 'string', description: 'A sentence or two about the dish, from the source if it has one' },
  notes: { type: 'string', description: 'Tips, substitutions, storage, or the user\'s own notes' },
  tags: { type: 'array', items: { type: 'string' }, description: '2 to 5 short lowercase tags, e.g. "dinner", "italian", "chicken", "weeknight"' },
  source_name: { type: 'string', description: 'Website, cookbook (with page) or person it came from' },
  source_url: { type: 'string', description: 'The web page it came from, if any' },
  author: { type: 'string' },
  image_url: { type: 'string', description: 'A photo of the finished dish on the web (the recipe page\'s main photo). Mise keeps its own copy.' },
};

const TOOLS = [
  {
    name: 'import_recipe_url',
    title: 'Import a recipe from a link',
    description: 'Save the recipe on a web page to Mise. Mise reads the page itself (its recipe data, photo, times and servings). If the same link was saved before, returns that recipe instead unless force is true. If this fails, open the page yourself and call save_recipe.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags to set instead of the page\'s own' },
        notes: { type: 'string' },
        force: { type: 'boolean', description: 'Save a second copy even if this link is already in the book' },
      },
      required: ['url'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'save_recipe',
    title: 'Save a recipe',
    description: 'Add a recipe to Mise from what you read (a photo of a cookbook page or card, a web page, or the chat). Returns the saved recipe and its link in the app.',
    inputSchema: { type: 'object', properties: RECIPE_FIELDS, required: ['title', 'ingredients', 'steps'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'search_recipes',
    title: 'Search recipes',
    description: 'Find recipes in Mise. Every word must match the title, a tag, the source or an ingredient. Supports "quoted phrases", tag:<tag> and source:<name>. Empty query lists everything (newest first). Returns ids, titles, sources, tags, times and why each matched.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'e.g. "chicken lemon", "tag:soup", "source:\\"smitten kitchen\\" cake"' },
        limit: { type: 'number', description: 'Default 20' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_recipe',
    title: 'Get a recipe',
    description: 'One recipe in full: ingredients, steps, notes, times, source. Pass servings to get every ingredient scaled to that many servings.',
    inputSchema: { type: 'object', properties: { id: { type: 'number' }, servings: { type: 'number' } }, required: ['id'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'update_recipe',
    title: 'Update a recipe',
    description: 'Change fields of a recipe. Only the fields you send change. ingredients and steps replace the whole list, so send every line. favorite: true stars it.',
    inputSchema: { type: 'object', properties: { id: { type: 'number' }, ...RECIPE_FIELDS, favorite: { type: 'boolean' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'delete_recipe',
    title: 'Delete a recipe',
    description: 'Remove a recipe from Mise for good. Only when the user asks.',
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'list_library',
    title: 'Book overview',
    description: 'How many recipes, every tag and source with counts, recently added and most cooked. Use it to reuse existing tags.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const link = (env, id) => `${env.APP_URL}/#r/${id}`;

const summary = (env, r, why) => ({
  id: r.id, title: r.title, source: r.source_name || null, tags: r.tags,
  total_min: r.total_min || (r.prep_min || 0) + (r.cook_min || 0) || null, servings: r.servings,
  favorite: r.favorite || undefined, cooked: r.cooked_count || undefined,
  matched: why ? `${why.field}${why.text ? `: ${why.text}` : ''}` : undefined, url: link(env, r.id),
});

function full(env, r, servings) {
  const factor = servings && r.servings ? servings / r.servings : 1;
  const ingredients = r.ingredients.map((l) => {
    if (l.section) return `# ${l.section}`;
    if (factor === 1) return l.text;
    const s = scaleLine(l.text, factor);
    return [s.amount, s.name].filter(Boolean).join(' ');
  });
  return {
    id: r.id, title: r.title, description: r.description, source: r.source_name, source_url: r.source_url, author: r.author,
    servings: factor === 1 ? r.servings : servings, scaled_from: factor === 1 ? undefined : r.servings,
    yield_text: r.yield_text, prep_min: r.prep_min, cook_min: r.cook_min, total_min: r.total_min,
    ingredients, steps: r.steps.map((l) => (l.section ? `# ${l.section}` : l.text)), notes: r.notes, tags: r.tags,
    favorite: r.favorite, cooked_count: r.cooked_count, has_photo: !!r.image, url: link(env, r.id),
  };
}

async function call(env, pid, name, a = {}) {
  switch (name) {
    case 'import_recipe_url': {
      if (!a.force) {
        const dupe = await findByUrl(env, a.url);
        if (dupe) return { already_saved: true, recipe: full(env, await getRecipe(env, dupe)) };
      }
      let read;
      try {
        read = await readPage(env, a.url);
      } catch (err) {
        throw new Error(`${err.message}. Open the page yourself and call save_recipe with source_url set to ${a.url}.`);
      }
      const r = { ...read.recipe };
      if (a.tags) r.tags = a.tags;
      if (a.notes) r.notes = a.notes;
      const id = await createRecipe(env, r, { by: pid, via: 'claude' });
      return { saved: true, recipe: full(env, await getRecipe(env, id)), read_from: read.how === 'schema' ? 'the page\'s recipe data' : 'the page text (check the lines look right)' };
    }
    case 'save_recipe': {
      const id = await createRecipe(env, a, { by: pid, via: 'claude' });
      return { saved: true, recipe: full(env, await getRecipe(env, id)) };
    }
    case 'search_recipes': {
      const hits = searchRecipes(await listRecipes(env), a.query || '');
      const limit = Math.max(1, Math.min(100, +a.limit || 20));
      return { total: hits.length, recipes: hits.slice(0, limit).map((h) => summary(env, h.recipe, h.why)) };
    }
    case 'get_recipe': {
      const r = await getRecipe(env, a.id);
      if (!r) throw new Error(`No recipe ${a.id}`);
      return full(env, r, +a.servings > 0 ? +a.servings : null);
    }
    case 'update_recipe': {
      const { id, ...b } = a;
      await updateRecipe(env, id, b);
      return { saved: true, recipe: full(env, await getRecipe(env, id)) };
    }
    case 'delete_recipe': {
      const r = await getRecipe(env, a.id);
      if (!r || !(await deleteRecipe(env, a.id))) throw new Error(`No recipe ${a.id}`);
      return { deleted: true, title: r.title };
    }
    case 'list_library': {
      const all = await listRecipes(env);
      const count = (pick) => {
        const m = new Map();
        for (const r of all) for (const k of [].concat(pick(r) || [])) m.set(k, (m.get(k) || 0) + 1);
        return Object.fromEntries([...m].sort((x, y) => y[1] - x[1]));
      };
      return {
        recipes: all.length,
        tags: count((r) => r.tags),
        sources: count((r) => r.source_name),
        recently_added: all.slice(0, 8).map((r) => summary(env, r)),
        most_cooked: [...all].filter((r) => r.cooked_count).sort((x, y) => y.cooked_count - x.cooked_count).slice(0, 8).map((r) => summary(env, r)),
      };
    }
    default: throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  }
}

async function handle(env, pid, msg) {
  const { id, method, params = {} } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mise', title: 'Mise', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      try {
        const out = await call(env, pid, params.name, params.arguments);
        return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });
      } catch (err) {
        if (err.code === -32602) return { jsonrpc: '2.0', id, error: { code: -32602, message: err.message } };
        return ok({ content: [{ type: 'text', text: err.message || 'Failed' }], isError: true });
      }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'resources/templates/list': return ok({ resourceTemplates: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

// apiHandler for OAuthProvider: ctx.props = { pid } from the sign-in page.
export const mcpHandler = {
  async fetch(req, env, ctx) {
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const p = await env.DB.prepare('SELECT id FROM profiles WHERE id = ?').bind(ctx.props?.pid).first();
    if (!p) return new Response('Profile not found', { status: 403 });
    let body;
    try { body = await req.json(); } catch {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
    }
    const msgs = Array.isArray(body) ? body : [body];
    const replies = (await Promise.all(msgs.map((m) => (m.id === undefined ? null : handle(env, p.id, m))))).filter(Boolean);
    if (!replies.length) return new Response(null, { status: 202 });
    return Response.json(Array.isArray(body) ? replies : replies[0]);
  },
};
