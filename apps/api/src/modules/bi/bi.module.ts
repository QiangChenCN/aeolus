import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BiController } from './bi.controller';
import { BiSchemaService } from './bi-schema';
import { BiAuditService } from './governance/bi-audit.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';

@Module({
  imports: [AuthModule],
  controllers: [BiController],
  providers: [BiSchemaService, BiAuditService, BiDatasourceService, BiDatasetService],
  exports: [BiSchemaService, BiAuditService, BiDatasourceService, BiDatasetService],
})
export class BiModule {}
