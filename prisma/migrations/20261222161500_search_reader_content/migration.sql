-- Include archived reader text in full-text search. Title and description
-- stay higher-weighted; reader content uses the same weight as site name.
CREATE OR REPLACE FUNCTION update_saved_items_search_vector()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('english', coalesce(NEW."title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW."description", '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW."readerContent", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."siteName", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."originalUrl", '')), 'D');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS saved_items_search_vector_update ON "saved_items";

CREATE TRIGGER saved_items_search_vector_update
BEFORE INSERT OR UPDATE OF "title", "description", "readerContent", "siteName", "originalUrl"
ON "saved_items"
FOR EACH ROW
EXECUTE FUNCTION update_saved_items_search_vector();

UPDATE "saved_items"
SET "searchVector" =
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B') ||
  setweight(to_tsvector('english', coalesce("readerContent", '')), 'C') ||
  setweight(to_tsvector('english', coalesce("siteName", '')), 'C') ||
  setweight(to_tsvector('english', coalesce("originalUrl", '')), 'D');
