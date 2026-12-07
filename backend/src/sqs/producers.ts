import { OrdsClient } from '../ords/ordsClient';
import { UnifiedSqsClient } from './sqsClient';

/**
 * Polls Oracle SQS_OUTBOX_EVENTS (PKG_REPORTING_MVS.FETCH_PENDING_SQS_OUTBOX)
 * and publishes each event onto its target AWS SQS queue idempotently.
 */
export async function relayOracleOutboxToSqs(
  ords: OrdsClient,
  sqs: UnifiedSqsClient
): Promise<{ relayed: number; deduplicated: number }> {
  const pending = ords.localDb.outboxEvents.filter((e) => e.publishStatus === 'PENDING');
  let relayed = 0;
  let deduplicated = 0;

  for (const ev of pending) {
    const res = await sqs.sendMessage({
      queueName: ev.queueName,
      eventType: ev.eventType,
      correlationId: ev.correlationId,
      deduplicationId: ev.deduplicationId,
      payload: ev.payload,
    });

    ev.publishStatus = 'PUBLISHED';
    ev.publishedAt = new Date().toISOString();
    relayed += 1;
    if (res.deduplicated) deduplicated += 1;
  }

  return { relayed, deduplicated };
}
