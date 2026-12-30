-- Optional default shelf for new saves. Deleting the collection clears the preference.
ALTER TABLE "users" ADD COLUMN "defaultCollectionId" TEXT;

ALTER TABLE "users" ADD CONSTRAINT "users_defaultCollectionId_fkey"
  FOREIGN KEY ("defaultCollectionId") REFERENCES "collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "users_defaultCollectionId_idx" ON "users"("defaultCollectionId");
