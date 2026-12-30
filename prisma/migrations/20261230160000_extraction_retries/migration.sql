ALTER TABLE "saved_items" ADD COLUMN "extractionAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "saved_items" ADD COLUMN "extractionNextAttemptAt" TIMESTAMP(3);

CREATE INDEX "saved_items_extractionStatus_extractionNextAttemptAt_idx" ON "saved_items"("extractionStatus", "extractionNextAttemptAt");
CREATE INDEX "saved_items_deletedAt_idx" ON "saved_items"("deletedAt");
