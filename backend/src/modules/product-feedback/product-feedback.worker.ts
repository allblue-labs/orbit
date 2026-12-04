import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { runsMaintenance } from '../../runtime/process-role';
import {
  EMAIL_CONFIGURATION,
  type EmailConfiguration,
} from '../email/email.config';
import { EmailService } from '../email/email.service';
import { productFeedbackEmail } from './product-feedback.email';
import {
  FEEDBACK_MAX_ATTEMPTS,
  ProductFeedbackRepository,
} from './product-feedback.repository';

/** Encaminha cada feedback recebido à caixa de suporte do Orbit. */
@Injectable()
export class ProductFeedbackWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active: Promise<boolean> | null = null;
  private stopping = false;
  private readonly logger = new Logger(ProductFeedbackWorker.name);

  constructor(
    private readonly repository: ProductFeedbackRepository,
    private readonly email: EmailService,
    @Inject(EMAIL_CONFIGURATION) private readonly config: EmailConfiguration,
  ) {}

  onModuleInit() {
    if (!runsMaintenance()) return;
    this.timer = setInterval(() => void this.tick(), 5000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.active;
  }

  async tick() {
    if (this.stopping || this.active) return false;
    this.active = this.process().catch(() => {
      this.logger.error(
        JSON.stringify({
          event: 'product_feedback_delivery_failed',
          code: 'FEEDBACK_WORKER_ERROR',
        }),
      );
      return false;
    });
    try {
      return await this.active;
    } finally {
      this.active = null;
    }
  }

  private async process() {
    const row = await this.repository.claim();
    if (!row) return false;
    if (!this.config.supportInbox) {
      await this.repository.finish(row, 'SKIPPED');
      return true;
    }
    if (row.notificationAttempts > FEEDBACK_MAX_ATTEMPTS) {
      await this.repository.finish(row, 'FAILED');
      return true;
    }
    const result = await this.email.send({
      to: this.config.supportInbox,
      ...(row.allowContact && row.reporterEmail
        ? { replyTo: row.reporterEmail }
        : {}),
      category: 'SUPPORT',
      ...productFeedbackEmail(row),
    });
    const status =
      result.status === 'SENT'
        ? 'SENT'
        : result.status === 'SKIPPED'
          ? 'SKIPPED'
          : result.retryable
            ? 'PENDING'
            : 'FAILED';
    await this.repository.finish(row, status);
    this.logger.log(
      JSON.stringify({
        event: 'product_feedback_delivery',
        feedbackId: row.id,
        status,
        attempt: row.notificationAttempts,
      }),
    );
    return true;
  }
}
