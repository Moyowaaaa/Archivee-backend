import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  NotFoundException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { LibraryExportService } from './library-export.service.js';
import { MetadataExtractionService } from './metadata-extraction.service.js';
import { MetadataPreviewDto, PreviewUrlDto } from './dto/preview.dto.js';
import { SavedItemsService } from './saved-items.service.js';
import { CreateSavedItemDto } from './dto/create-saved-item.dto.js';
import { UpdateSavedItemDto } from './dto/update-saved-item.dto.js';
import { QuerySavedItemsDto } from './dto/query-saved-items.dto.js';
import {
  PaginatedSavedItemsDto,
  SavedItemResponseDto,
} from './dto/saved-item-response.dto.js';
import { LibraryStatsDto } from './dto/library-stats.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';

@ApiTags('Saved items')
@ApiBearerAuth()
@Controller('saved-items')
export class SavedItemsController {
  constructor(
    private readonly savedItems: SavedItemsService,
    private readonly metadata: MetadataExtractionService,
    private readonly exporter: LibraryExportService,
  ) {}

  @Post('preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Fetch the title and site of a URL without saving it' })
  preview(@Body() dto: PreviewUrlDto): Promise<MetadataPreviewDto> {
    return this.metadata.preview(dto.url);
  }

  @Post()
  @ApiOperation({ summary: 'Save a URL (409 if already saved, with the existing item)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSavedItemDto,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List saved items (cursor pagination, filters, search)' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QuerySavedItemsDto,
  ): Promise<PaginatedSavedItemsDto> {
    return this.savedItems.findAll(user.id, query);
  }

  @Get('trash')
  @ApiOperation({ summary: 'List trashed saved items' })
  findTrash(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedSavedItemsDto> {
    return this.savedItems.findTrash(user.id);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Library totals for the sidebar' })
  stats(@CurrentUser() user: AuthenticatedUser): Promise<LibraryStatsDto> {
    return this.savedItems.stats(user.id);
  }

  @Get('export')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Download the library as JSON (trash excluded)' })
  export(@CurrentUser() user: AuthenticatedUser): StreamableFile {
    const day = new Date().toISOString().slice(0, 10);
    return new StreamableFile(this.exporter.stream(user.id), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="archive-export-${day}.json"`,
    });
  }

  @Delete('trash')
  @ApiOperation({ summary: 'Permanently delete everything in the trash' })
  emptyTrash(@CurrentUser() user: AuthenticatedUser): Promise<{ purged: number }> {
    return this.savedItems.emptyTrash(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one saved item with its collections and tags' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.findOne(user.id, id);
  }

  @Post(':id/extract')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retry metadata extraction for a saved item' })
  extract(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.extract(user.id, id);
  }

  @Get(':id/content')
  @ApiOperation({ summary: 'Read the locally stored reader snapshot for a saved item' })
  content(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ available: boolean; content: string | null; capturedAt: Date | null }> {
    return this.savedItems.content(user.id, id);
  }

  @Get(':id/asset')
  @ApiOperation({ summary: 'Read a locally archived image or PDF asset' })
  async asset(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const asset = await this.savedItems.asset(user.id, id);
    if (!asset) throw new NotFoundException('Archived asset not found');
    return new StreamableFile(asset.bytes, { type: asset.mimeType });
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update user-editable fields of a saved item' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSavedItemDto,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Move a saved item to trash' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.savedItems.remove(user.id, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @ApiOperation({ summary: 'Restore a trashed saved item' })
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.restore(user.id, id);
  }

  @Delete(':id/purge')
  @HttpCode(204)
  @ApiOperation({ summary: 'Permanently delete a trashed saved item' })
  async purge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.savedItems.purge(user.id, id);
  }

  @Post(':id/visit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record that the user revisited this item' })
  markVisited(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SavedItemResponseDto> {
    return this.savedItems.markVisited(user.id, id);
  }
}
