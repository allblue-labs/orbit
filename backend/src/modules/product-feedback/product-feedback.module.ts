import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { ProductFeedbackController } from './product-feedback.controller';
import { ProductFeedbackRepository } from './product-feedback.repository';
import { ProductFeedbackWorker } from './product-feedback.worker';

@Module({
  imports: [EmailModule],
  controllers: [ProductFeedbackController],
  providers: [ProductFeedbackRepository, ProductFeedbackWorker],
})
export class ProductFeedbackModule {}
