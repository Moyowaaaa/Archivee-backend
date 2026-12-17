-- Prisma treats PostgreSQL GENERATED ALWAYS columns as if they had a
-- removable DEFAULT. That produces invalid SQL for tsvector generated
-- columns. Convert the existing column to a normal tsvector and maintain it
-- with a trigger instead; this is compatible with Prisma migrations.
DROP INDEX IF EXISTS "saved_items_searchVector_idx";

ALTER TABLE "saved_items"
  ALTER COLUMN "searchVector" DROP EXPRESSION;

ALTER TABLE "saved_items"
  ALTER COLUMN "searchVector" SET DEFAULT ''::tsvector;

CREATE OR REPLACE FUNCTION update_saved_items_search_vector()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('english', coalesce(NEW."title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW."description", '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW."siteName", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."originalUrl", '')), 'D');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS saved_items_search_vector_update ON "saved_items";

CREATE TRIGGER saved_items_search_vector_update
BEFORE INSERT OR UPDATE OF "title", "description", "siteName", "originalUrl"
ON "saved_items"
FOR EACH ROW
EXECUTE FUNCTION update_saved_items_search_vector();

UPDATE "saved_items"
SET "searchVector" =
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B') ||
  setweight(to_tsvector('english', coalesce("siteName", '')), 'C') ||
  setweight(to_tsvector('english', coalesce("originalUrl", '')), 'D');

CREATE INDEX "saved_items_searchVector_idx"
ON "saved_items" USING GIN ("searchVector");
