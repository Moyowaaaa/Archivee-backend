/*
  Warnings:

  - A unique constraint covering the columns `[userId,normalizedName]` on the table `collections` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[userId,normalizedName]` on the table `tags` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `normalizedName` to the `collections` table without a default value. This is not possible if the table is not empty.
  - Added the required column `normalizedName` to the `tags` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "collections_userId_name_key";

-- DropIndex
DROP INDEX "tags_userId_name_key";

-- AlterTable
ALTER TABLE "collections" ADD COLUMN     "normalizedName" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "tags" ADD COLUMN     "normalizedName" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "collections_userId_normalizedName_key" ON "collections"("userId", "normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "tags_userId_normalizedName_key" ON "tags"("userId", "normalizedName");
