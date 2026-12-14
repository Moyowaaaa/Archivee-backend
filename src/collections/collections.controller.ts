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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CollectionsService } from './collections.service.js';
import { SavedItemsService } from '../saved-items/saved-items.service.js';
import { CreateCollectionDto } from './dto/create-collection.dto.js';
import { UpdateCollectionDto } from './dto/update-collection.dto.js';
import { CollectionResponseDto } from './dto/collection-response.dto.js';
import { QuerySavedItemsDto } from '../saved-items/dto/query-saved-items.dto.js';
import { PaginatedSavedItemsDto } from '../saved-items/dto/saved-item-response.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';

@ApiTags('Collections')
@ApiBearerAuth()
@Controller('collections')
export class CollectionsController {
  constructor(
    private readonly collections: CollectionsService,
    private readonly savedItems: SavedItemsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a collection' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCollectionDto,
  ): Promise<CollectionResponseDto> {
    return this.collections.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List collections' })
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<CollectionResponseDto[]> {
    return this.collections.findAll(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Collection details with a page of its saved items' })
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QuerySavedItemsDto,
  ): Promise<CollectionResponseDto & { savedItems: PaginatedSavedItemsDto }> {
    const collection = await this.collections.findOne(user.id, id);
    const items = await this.savedItems.findAll(user.id, { ...query, collectionId: id });
    return { ...collection, savedItems: items };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a collection' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCollectionDto,
  ): Promise<CollectionResponseDto> {
    return this.collections.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a collection (saved items are kept)' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.collections.remove(user.id, id);
  }

  @Post(':id/items/:itemId')
  @HttpCode(201)
  @ApiOperation({ summary: 'Add a saved item to a collection' })
  async addItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<{ ok: true }> {
    await this.collections.addItem(user.id, id, itemId);
    return { ok: true };
  }

  @Delete(':id/items/:itemId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a saved item from a collection' })
  async removeItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<void> {
    await this.collections.removeItem(user.id, id, itemId);
  }
}
