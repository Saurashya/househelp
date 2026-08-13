import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Ip,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { UploadFileMeta, Uuid, type StoredFileView } from '@househelp/contracts';
import { CurrentUser, Policy } from '../auth/decorators';
import { JwtAuthGuard, PolicyGuard } from '../auth/guards';
import type { AuthUser } from '../auth/jwt.strategy';
import { can } from '../auth/policy/can';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FilesService } from './files.service';

@ApiTags('files')
@Controller('files')
@UseGuards(JwtAuthGuard, PolicyGuard)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Policy('auth:self')
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(new ZodValidationPipe(UploadFileMeta)) meta: UploadFileMeta,
    @CurrentUser() user: AuthUser,
  ): Promise<StoredFileView> {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED' });
    return this.files.upload(user.userId, meta, file.buffer);
  }

  @Policy('file:read')
  @Get(':id')
  async get(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.files.metadata(id);
    if (!can(user, 'file:read', { params: { id }, ownerUserId: file.ownerUserId })) {
      throw new ForbiddenException();
    }
    if (file.kind === 'ID_DOC') await this.files.logAccess(id, user.userId, ip);

    res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store' });
    return new StreamableFile(await this.files.decryptedStream(id));
  }
}
