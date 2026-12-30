import { Module } from '@nestjs/common';
import { SavedItemsController } from './saved-items.controller.js';
import { SavedItemsService } from './saved-items.service.js';
import { MetadataExtractionService } from './metadata-extraction.service.js';
import { LocalSnapshotService } from './local-snapshot.service.js';
import { ExtractionQueueService } from './extraction-queue.service.js';
import { LibraryExportService } from './library-export.service.js';

@Module({
  controllers: [SavedItemsController],
  providers: [
    SavedItemsService,
    MetadataExtractionService,
    LocalSnapshotService,
    ExtractionQueueService,
    LibraryExportService,
  ],
  exports: [SavedItemsService],
})
export class SavedItemsModule {}
