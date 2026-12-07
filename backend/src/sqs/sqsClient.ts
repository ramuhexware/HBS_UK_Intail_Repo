import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { v4 as uuidv4 } from 'uuid';
import { SqsQueueName } from '../domain/types';

export interface SqsMessageEnvelope {
  messageId: string;
  receiptHandle: string;
  queueName: SqsQueueName;
  body: string;
  attributes: {
    eventType: string;
    correlationId: string;
    deduplicationId: string;
  };
  receiveCount: number;
  enqueuedAt: string;
}

export interface SqsQueueStats {
  queueName: SqsQueueName;
  availableMessages: number;
  deadLetterMessages: number;
  processedCount: number;
}

const MAX_RECEIVE_COUNT = 3;

const QUEUE_NAMES: SqsQueueName[] = [
  'hbsuk-referral-ingest-queue',
  'hbsuk-rio-writeback-queue',
  'hbsuk-docman-dispatch-queue',
  'hbsuk-notifications-queue',
];

/**
 * Unified SQS Client supporting real AWS SQS (@aws-sdk/client-sqs)
 * and a faithful local SQS broker (with DLQ redrive & deduplication).
 */
export class UnifiedSqsClient {
  public readonly mode: 'local' | 'aws';
  private readonly awsClient?: SQSClient;
  private readonly queues = new Map<SqsQueueName, SqsMessageEnvelope[]>();
  private readonly dlqs = new Map<SqsQueueName, SqsMessageEnvelope[]>();
  private readonly dedupCache = new Set<string>();
  private readonly processedCount = new Map<SqsQueueName, number>();

  constructor(mode?: 'local' | 'aws') {
    this.mode = mode ?? (process.env.SQS_MODE === 'aws' ? 'aws' : 'local');
    for (const q of QUEUE_NAMES) {
      this.queues.set(q, []);
      this.dlqs.set(q, []);
      this.processedCount.set(q, 0);
    }
    if (this.mode === 'aws') {
      this.awsClient = new SQSClient({ region: process.env.AWS_REGION ?? 'eu-west-2' });
    }
  }

  private resolveAwsQueueUrl(queueName: SqsQueueName): string {
    const map: Record<SqsQueueName, string | undefined> = {
      'hbsuk-referral-ingest-queue': process.env.SQS_REFERRAL_QUEUE_URL,
      'hbsuk-rio-writeback-queue': process.env.SQS_RIO_WRITEBACK_QUEUE_URL,
      'hbsuk-docman-dispatch-queue': process.env.SQS_DOCMAN_DISPATCH_QUEUE_URL,
      'hbsuk-notifications-queue': process.env.SQS_NOTIFICATIONS_QUEUE_URL,
    };
    const url = map[queueName];
    if (!url) throw new Error(`Missing AWS SQS Queue URL env var for ${queueName}`);
    return url;
  }

  public async sendMessage(params: {
    queueName: SqsQueueName;
    eventType: string;
    correlationId: string;
    deduplicationId: string;
    payload: Record<string, unknown>;
  }): Promise<{ messageId: string; deduplicated: boolean }> {
    const body = JSON.stringify({
      eventType: params.eventType,
      correlationId: params.correlationId,
      deduplicationId: params.deduplicationId,
      payload: params.payload,
      timestamp: new Date().toISOString(),
    });

    if (this.mode === 'aws' && this.awsClient) {
      const queueUrl = this.resolveAwsQueueUrl(params.queueName);
      const isFifo = queueUrl.endsWith('.fifo');
      const res = await this.awsClient.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: body,
          ...(isFifo
            ? {
                MessageGroupId: params.correlationId,
                MessageDeduplicationId: params.deduplicationId,
              }
            : {}),
        })
      );
      return { messageId: res.MessageId ?? uuidv4(), deduplicated: false };
    }

    if (this.dedupCache.has(`${params.queueName}:${params.deduplicationId}`)) {
      return { messageId: 'DEDUP-SKIPPED', deduplicated: true };
    }
    this.dedupCache.add(`${params.queueName}:${params.deduplicationId}`);

    const envelope: SqsMessageEnvelope = {
      messageId: uuidv4(),
      receiptHandle: uuidv4(),
      queueName: params.queueName,
      body,
      attributes: {
        eventType: params.eventType,
        correlationId: params.correlationId,
        deduplicationId: params.deduplicationId,
      },
      receiveCount: 0,
      enqueuedAt: new Date().toISOString(),
    };

    this.queues.get(params.queueName)!.push(envelope);
    return { messageId: envelope.messageId, deduplicated: false };
  }

  public async receiveMessages(queueName: SqsQueueName, maxMessages = 10): Promise<SqsMessageEnvelope[]> {
    if (this.mode === 'aws' && this.awsClient) {
      const queueUrl = this.resolveAwsQueueUrl(queueName);
      const res = await this.awsClient.send(
        new ReceiveMessageCommand({
          QueueUrl: queueUrl,
          MaxNumberOfMessages: maxMessages,
          WaitTimeSeconds: 1,
        })
      );
      return (res.Messages ?? []).map((m) => {
        const parsed = JSON.parse(m.Body ?? '{}');
        return {
          messageId: m.MessageId ?? uuidv4(),
          receiptHandle: m.ReceiptHandle ?? '',
          queueName,
          body: m.Body ?? '{}',
          attributes: {
            eventType: parsed.eventType ?? 'UNKNOWN',
            correlationId: parsed.correlationId ?? 'NONE',
            deduplicationId: parsed.deduplicationId ?? m.MessageId ?? '',
          },
          receiveCount: 1,
          enqueuedAt: parsed.timestamp ?? new Date().toISOString(),
        };
      });
    }

    const q = this.queues.get(queueName)!;
    const batch = q.slice(0, maxMessages);
    for (const msg of batch) {
      msg.receiveCount += 1;
    }
    return batch;
  }

  public async ackMessage(queueName: SqsQueueName, receiptHandle: string): Promise<void> {
    if (this.mode === 'aws' && this.awsClient) {
      await this.awsClient.send(
        new DeleteMessageCommand({
          QueueUrl: this.resolveAwsQueueUrl(queueName),
          ReceiptHandle: receiptHandle,
        })
      );
      return;
    }

    const q = this.queues.get(queueName)!;
    const idx = q.findIndex((m) => m.receiptHandle === receiptHandle);
    if (idx !== -1) {
      q.splice(idx, 1);
      this.processedCount.set(queueName, (this.processedCount.get(queueName) ?? 0) + 1);
    }
  }

  public nackOrRedrive(queueName: SqsQueueName, receiptHandle: string): 'RETRY' | 'DEAD_LETTER' {
    const q = this.queues.get(queueName)!;
    const idx = q.findIndex((m) => m.receiptHandle === receiptHandle);
    if (idx === -1) return 'RETRY';
    const msg = q[idx];
    if (msg.receiveCount >= MAX_RECEIVE_COUNT) {
      q.splice(idx, 1);
      this.dlqs.get(queueName)!.push(msg);
      return 'DEAD_LETTER';
    }
    return 'RETRY';
  }

  public getStats(): SqsQueueStats[] {
    return QUEUE_NAMES.map((queueName) => ({
      queueName,
      availableMessages: this.queues.get(queueName)?.length ?? 0,
      deadLetterMessages: this.dlqs.get(queueName)?.length ?? 0,
      processedCount: this.processedCount.get(queueName) ?? 0,
    }));
  }

  public getDeadLetterMessages(queueName?: SqsQueueName): SqsMessageEnvelope[] {
    if (queueName) return [...(this.dlqs.get(queueName) ?? [])];
    return QUEUE_NAMES.flatMap((q) => this.dlqs.get(q) ?? []);
  }
}
