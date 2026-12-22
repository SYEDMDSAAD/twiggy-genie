// Creates the tables and loads the dataset. Safe to run again: it updates rows in place.
import { readFileSync } from "node:fs";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query(readFileSync("db/schema.sql", "utf8"));

// jsonb_to_recordset turns the whole JSON file into rows with a single query.
await client.query(
  `INSERT INTO restaurants SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
   FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
     lat float8, lng float8, rating real, open_hours text, is_open boolean, price_band int)
   ON CONFLICT (id) DO UPDATE SET name = excluded.name, description_raw = excluded.description_raw,
     rating = excluded.rating, open_hours = excluded.open_hours, is_open = excluded.is_open`,
  [readFileSync("data/restaurants.json", "utf8")],
);
await client.query(
  `INSERT INTO dishes SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
     ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
   FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
     spice_level int, allergens jsonb, price int, prep_minutes int, rating real)
   ON CONFLICT (id) DO UPDATE SET name = excluded.name, price = excluded.price, allergens = excluded.allergens,
     veg_type = excluded.veg_type, jain_friendly = excluded.jain_friendly`,
  [readFileSync("data/dishes.json", "utf8")],
);
const { rows } = await client.query("SELECT (SELECT count(*) FROM restaurants) r, (SELECT count(*) FROM dishes) d");
console.log(`Ready: ${rows[0].r} restaurants, ${rows[0].d} dishes`);
await client.end();
