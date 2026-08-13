import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SendChatMessage, type ChatMessageView } from '@househelp/contracts';
import { CurrentUser, Policy } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ChatService } from './chat.service';

@ApiTags('chat')
@Policy('job:chat')
@Controller('jobs/:id/chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  list(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<ChatMessageView[]> {
    return this.chat.list(id, user);
  }

  @Post()
  send(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(SendChatMessage)) dto: SendChatMessage,
    @CurrentUser() user: AuthUser,
  ): Promise<ChatMessageView> {
    return this.chat.send(id, user, dto);
  }
}
