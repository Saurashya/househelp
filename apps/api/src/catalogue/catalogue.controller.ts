import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  PriceQuoteRequest,
  type PriceSnapshot,
  type ServiceView,
} from '@househelp/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators';
import { CatalogueService } from './catalogue.service';

@ApiTags('catalogue')
@Controller()
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  /** Public: the price list is how a visitor decides whether to sign up at all. */
  @Public()
  @Get('services')
  listServices(): Promise<ServiceView[]> {
    return this.catalogue.listServices();
  }

  @Public()
  @Post('quotes/price')
  @HttpCode(HttpStatus.OK)
  quote(
    @Body(new ZodValidationPipe(PriceQuoteRequest)) dto: PriceQuoteRequest,
  ): Promise<PriceSnapshot> {
    return this.catalogue.quote(dto.serviceId, new Date(dto.scheduledStart));
  }
}
