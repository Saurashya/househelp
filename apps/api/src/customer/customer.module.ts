import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { JobsModule } from '../jobs/jobs.module';
import { CustomerController, SosController } from './customer.controller';
import { CustomerService } from './customer.service';

@Module({
  imports: [CatalogueModule, JobsModule],
  controllers: [CustomerController, SosController],
  providers: [CustomerService],
  exports: [CustomerService],
})
export class CustomerModule {}
