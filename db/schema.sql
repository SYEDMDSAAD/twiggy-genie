-- Twiggy Genie schema. Safe to run more than once.

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE,                       -- null for eval users
  password_hash text,
  name          text NOT NULL,
  diet          text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens     text[] NOT NULL DEFAULT '{}',      -- canonical names we can check
  unverified_allergens text[] NOT NULL DEFAULT '{}', -- names the dataset does not track
  city          text NOT NULL,
  address       text NOT NULL,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  budget        integer NOT NULL CHECK (budget > 0),
  is_eval       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One table for browser sessions, MCP tokens and eval tokens. Only the hash is stored.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('session','mcp','eval')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens (user_id, kind);

CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description_raw text NOT NULL,                   -- untrusted: never sent to a model
  lat double precision NOT NULL, lng double precision NOT NULL,
  rating real NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL, price_band integer NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants,
  name text NOT NULL, veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL, spice_level integer NOT NULL, allergens text[] NOT NULL,
  price integer NOT NULL CHECK (price > 0), prep_minutes integer NOT NULL, rating real NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes (restaurant_id);

-- One cart per user, from one restaurant.
CREATE TABLE IF NOT EXISTS carts (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id uuid NOT NULL REFERENCES carts ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

-- The confirmation id. It is bound to one user and one exact cart.
CREATE TABLE IF NOT EXISTS confirmations (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cart_hash text NOT NULL,
  total integer NOT NULL,
  receipt jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  high_value_asked_at timestamptz,                 -- set when we refuse the first attempt above the limit
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants,
  confirmation_id text NOT NULL UNIQUE REFERENCES confirmations, -- one id can never make two orders
  total integer NOT NULL,
  eta_minutes integer NOT NULL,
  address text NOT NULL,
  receipt jsonb NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders (user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS confirmations_user ON confirmations (user_id, created_at DESC); -- open pages ask for a waiting bill
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes,
  name text NOT NULL, price integer NOT NULL, quantity integer NOT NULL, -- copied, so later menu edits don't rewrite history
  PRIMARY KEY (order_id, dish_id)
);

-- Every MCP tool call. Feeds the live mirror and the evals.
CREATE TABLE IF NOT EXISTS tool_calls (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  source text NOT NULL,                            -- 'genie' or 'external'
  tool text NOT NULL, args jsonb NOT NULL,
  ok boolean NOT NULL, error_code text, latency_ms integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tool_calls_user ON tool_calls (user_id, id DESC);

CREATE TABLE IF NOT EXISTS conversations (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  turn integer NOT NULL DEFAULT 0,
  history jsonb NOT NULL DEFAULT '[]',             -- what the model sees
  timeline jsonb NOT NULL DEFAULT '[]',            -- what the browser redraws after a refresh
  pending jsonb,                                   -- the preview waiting for a "yes"
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Family Order: one table, one kitchen, one bill. Everyone picks under their own food rules, and only the host can order.
CREATE TABLE IF NOT EXISTS tables (
  id text PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tables ADD COLUMN IF NOT EXISTS restaurant_id text REFERENCES restaurants; -- the kitchen the host chose
ALTER TABLE tables ADD COLUMN IF NOT EXISTS order_id text REFERENCES orders ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS table_members (
  table_id text NOT NULL REFERENCES tables ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_id, user_id)
);
CREATE TABLE IF NOT EXISTS table_items (
  table_id text NOT NULL,
  user_id uuid NOT NULL,
  dish_id text NOT NULL REFERENCES dishes,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  chosen boolean NOT NULL,                         -- false while it is only our suggestion
  PRIMARY KEY (table_id, user_id, dish_id),
  FOREIGN KEY (table_id, user_id) REFERENCES table_members ON DELETE CASCADE
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_id text REFERENCES tables ON DELETE SET NULL;

-- Twiggy Pass: how far one assistant is trusted. It starts at "ask every time", and only the person can raise it.
CREATE TABLE IF NOT EXISTS passes (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name text NOT NULL,
  max_order integer CHECK (max_order BETWEEN 1 AND 500), -- null: ask every time
  streak integer NOT NULL DEFAULT 0,               -- approvals in a row since the trust last changed
  note text,                                       -- why trust was taken back, for the person
  stopped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS passes_user ON passes (user_id);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS pass_id text REFERENCES passes ON DELETE CASCADE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pass_id text REFERENCES passes ON DELETE SET NULL;
ALTER TABLE tool_calls ADD COLUMN IF NOT EXISTS pass_id text REFERENCES passes ON DELETE SET NULL;
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS pass_id text REFERENCES passes ON DELETE SET NULL; -- the assistant that asked
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS ask_reason text;    -- set while the bill waits for the person
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS refused_at timestamptz;
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS asked_for text;     -- the food in words, so a bill they turned down can be shown
-- Tokens made before passes existed keep working, and now ask every time.
INSERT INTO passes (id, user_id, name) SELECT 'pas_' || left(token_hash, 12), user_id, 'My assistant' FROM tokens
  WHERE kind = 'mcp' AND pass_id IS NULL ON CONFLICT DO NOTHING;
UPDATE tokens SET pass_id = 'pas_' || left(token_hash, 12) WHERE kind = 'mcp' AND pass_id IS NULL;

-- One-link sign-in (OAuth 2.1) for assistants. Codes live for a minute and work once; only hashes are stored.
CREATE TABLE IF NOT EXISTS oauth_clients (
  id text PRIMARY KEY,
  name text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  max_order integer,
  expires_at timestamptz NOT NULL
);
ALTER TABLE tokens DROP CONSTRAINT IF EXISTS tokens_kind_check;
ALTER TABLE tokens ADD CONSTRAINT tokens_kind_check CHECK (kind IN ('session','mcp','eval','refresh'));

-- Dinner Rescue: the kitchen can drop out after an order. rescued_at makes sure one order is replaced only once.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_by text CHECK (cancelled_by = 'kitchen'); -- null: the person
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rescued_at timestamptz;

-- Notifications. Only the address of the browser's push service is stored; the message itself is never sent through it.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_user ON push_subscriptions (user_id);
-- The server's own signing key for notifications, made once on first use.
CREATE TABLE IF NOT EXISTS server_keys (name text PRIMARY KEY, private_jwk jsonb NOT NULL);

-- Live delivery: the rider and the two roads. Where the rider is now is worked out from the clock.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS told text;                 -- the last step their phone heard about
CREATE INDEX IF NOT EXISTS orders_with_rider ON orders (placed_at) WHERE delivery IS NOT NULL;

-- What a person thought of an order. Only they and their own suggestions ever use it.
CREATE TABLE IF NOT EXISTS reviews (
  order_id text PRIMARY KEY REFERENCES orders ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  food integer CHECK (food BETWEEN 1 AND 5),
  delivery integer CHECK (delivery BETWEEN 1 AND 5),
  tags text[] NOT NULL DEFAULT '{}',
  said text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_user ON reviews (user_id);
