-- Mise: one shared household recipe book.

CREATE TABLE profiles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  failed_pins INTEGER NOT NULL DEFAULT 0,
  failed_at INTEGER,
  locked_until INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

-- Wrong PINs by network (an IPv4 address or an IPv6 /64) over the last day, across all profiles.
CREATE TABLE pin_tries (
  id INTEGER PRIMARY KEY,
  net TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX pin_tries_net ON pin_tries(net, at);

-- ingredients: JSON [{ text } | { section }], one line each as written ("1 1/2 cups flour, sifted").
-- steps: JSON [{ text } | { section }]. tags: JSON array of lowercase strings.
-- image / scan: R2 keys for the dish photo and the cookbook page (or card) it was read from.
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  source_name TEXT,
  source_url TEXT,
  author TEXT,
  image TEXT,
  scan TEXT,
  servings REAL,
  yield_text TEXT,
  prep_min INTEGER,
  cook_min INTEGER,
  total_min INTEGER,
  ingredients TEXT NOT NULL DEFAULT '[]',
  steps TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  favorite INTEGER NOT NULL DEFAULT 0,
  added_by INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
  added_via TEXT NOT NULL DEFAULT 'app', -- app | link | photo | claude
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX recipes_source_url ON recipes(source_url);

-- Each time someone finishes cooking a recipe.
CREATE TABLE cooks (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  profile_id INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
  servings REAL,
  at INTEGER NOT NULL
);
CREATE INDEX cooks_recipe ON cooks(recipe_id, at);
