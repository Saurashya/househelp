import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { TransactionHost } from './transaction-host';

/**
 * Global so both the API and the worker get the same providers without
 * re-declaring them. PrismaService is exported because TransactionHost needs it
 * injected — no other class should ask for it (see §7 trap 2).
 */
@Global()
@Module({
  providers: [PrismaService, TransactionHost],
  exports: [PrismaService, TransactionHost],
})
export class PrismaModule {}
