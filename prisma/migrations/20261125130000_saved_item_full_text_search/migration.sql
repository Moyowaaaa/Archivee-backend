-- Weighted full-text search vector for saved items.
-- Title carries the most weight, description next, then site name and URL.
ALTER TABLE "saved_items"
ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B') ||
  setweight(to_tsvector('english', coalesce("siteName", '')), 'C') ||
  setweight(to_tsvector('english', coalesce("originalUrl", '')), 'D')
) STORED;

CREATE INDEX "saved_items_searchVector_idx" ON "saved_items" USING GIN ("searchVector");
