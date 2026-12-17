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
import { SavedItemsService } from './saved-items.service.js';
import { CreateSavedItemDto } from './dto/create-saved-item.dto.js';
import { UpdateSavedItemDto } from './dto/update-saved-item.dto.js';
import { QuerySavedItemsDto } from './dto/query-saved-items.dto.js';
import {
  PaginatedSavedItemsDto,
  SavedItemResponseDto,
} from './dto/saved-item-response.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';

@ApiTags('Saved items')
@ApiBearerAuth()
@Controller('saved-items')
export class SavedItemsController {
  constructor(private readonly savedItems: SavedItemsService) {}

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
  @ApiOperation({ summary: 'Delete a saved item' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.savedItems.remove(user.id, id);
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
