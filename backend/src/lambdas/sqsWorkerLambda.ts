import { WorkerDependencies, handleSqsMessage, processAllSqsQueues } from '../sqs/consumers';
import { relayOracleOutboxToSqs } from '../sqs/producers';
import { SqsQueueName } from '../domain/types';

export interface AwsSqsLambdaEvent {
  Records: Array<{
    messageId: string;
    receiptHandle: string;
    body: string;
    eventSourceARN: string;
  }>;
}

/**
 * AWS Lambda Handler for SQS Event Source Mappings (`hbsuk-adhd-sqs-worker-*`).
 */
export function createSqsWorkerHandler(deps: WorkerDependencies) {
  return async (event: AwsSqsLambdaEvent) => {
    const batchItemFailures: Array<{ itemIdentifier: string }> = [];

    for (const record of event.Records) {
      const queueName = (record.eventSourceARN.split(':').pop()?.replace(/-(dev|test|staging|prod)(\.fifo)?$/, '') ??
        'hbsuk-notifications-queue') as SqsQueueName;

      const parsed = JSON.parse(record.body) as {
        eventType?: string;
        correlationId?: string;
        deduplicationId?: string;
      };

      try {
        await handleSqsMessage(
          {
            messageId: record.messageId,
            receiptHandle: record.receiptHandle,
            queueName,
            body: record.body,
            attributes: {
              eventType: parsed.eventType ?? 'UNKNOWN',
              correlationId: parsed.correlationId ?? 'NONE',
              deduplicationId: parsed.deduplicationId ?? record.messageId,
            },
            receiveCount: 1,
            enqueuedAt: new Date().toISOString(),
          },
          deps
        );
      } catch {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
}

/**
 * Scheduled Lambda Handler (1-min EventBridge cron) that relays Oracle SQS_OUTBOX_EVENTS -> AWS SQS
 * and drains local queues when running in local dev mode.
 */
export function createOutboxPollerHandler(deps: WorkerDependencies) {
  return async () => {
    const relayed = await relayOracleOutboxToSqs(deps.ords, deps.sqs);
    const consumed = await processAllSqsQueues(deps);
    return { relayed, consumed };
  };
}
