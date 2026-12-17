import { Module } from '@nestjs/common';
import { SavedItemsController } from './saved-items.controller.js';
import { SavedItemsService } from './saved-items.service.js';
import { MetadataExtractionService } from './metadata-extraction.service.js';

@Module({
  controllers: [SavedItemsController],
  providers: [SavedItemsService, MetadataExtractionService],
  exports: [SavedItemsService],
})
export class SavedItemsModule {}
