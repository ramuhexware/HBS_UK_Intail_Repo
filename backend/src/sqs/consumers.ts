import { buildRioHl7Writeback } from '../domain/hl7Builder';
import { SqsQueueName } from '../domain/types';
import { CommsAdapter } from '../integrations/commsAdapter';
import { DocmanAdapter } from '../integrations/docmanAdapter';
import { RioAdapter } from '../integrations/rioAdapter';
import { OrdsClient } from '../ords/ordsClient';
import { SqsMessageEnvelope, UnifiedSqsClient } from './sqsClient';

export interface WorkerDependencies {
  ords: OrdsClient;
  sqs: UnifiedSqsClient;
  rio: RioAdapter;
  docman: DocmanAdapter;
  comms: CommsAdapter;
}

const ALL_QUEUES: SqsQueueName[] = [
  'hbsuk-referral-ingest-queue',
  'hbsuk-rio-writeback-queue',
  'hbsuk-docman-dispatch-queue',
  'hbsuk-notifications-queue',
];

/**
 * Drains all SQS queues with idempotency protection and DLQ redrive on failure.
 */
export async function processAllSqsQueues(deps: WorkerDependencies): Promise<{
  processed: number;
  failed: number;
}> {
  let processed = 0;
  let failed = 0;

  for (const queueName of ALL_QUEUES) {
    const messages = await deps.sqs.receiveMessages(queueName, 10);
    for (const msg of messages) {
      try {
        await handleSqsMessage(msg, deps);
        await deps.sqs.ackMessage(queueName, msg.receiptHandle);
        processed += 1;
      } catch (err) {
        failed += 1;
        deps.sqs.nackOrRedrive(queueName, msg.receiptHandle);
        deps.ords.localDb.logMd2Audit({
          userId: 'SQS_WORKER_LAMBDA',
          userRole: 'SYSTEM_ADMIN',
          actionType: `SQS_CONSUME_ERROR:${queueName}`,
          resourceType: 'SQS_MESSAGE',
          resourceId: msg.messageId,
          outcome: 'ERROR',
          denialReason: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return { processed, failed };
}

export async function handleSqsMessage(
  msg: SqsMessageEnvelope,
  deps: WorkerDependencies
): Promise<void> {
  const parsed = JSON.parse(msg.body) as {
    eventType: string;
    correlationId: string;
    payload: Record<string, unknown>;
  };

  const payload = parsed.payload;

  switch (msg.queueName) {
    case 'hbsuk-referral-ingest-queue': {
      deps.ords.localDb.ingestReferral({
        nhsNumber: String(payload.nhsNumber),
        rioPatientId: payload.rioPatientId ? String(payload.rioPatientId) : undefined,
        firstName: String(payload.firstName),
        lastName: String(payload.lastName),
        dateOfBirth: String(payload.dateOfBirth),
        email: String(payload.email ?? ''),
        mobilePhone: String(payload.mobilePhone),
        gpPracticeOds: String(payload.gpPracticeOds),
        gpPracticeName: String(payload.gpPracticeName),
        icbRegion: String(payload.icbRegion ?? 'SWL'),
        sourceSystem: (payload.sourceSystem as 'SPAR_ERS' | 'SWL_RIO') ?? 'SPAR_ERS',
        externalRefId: String(payload.externalRefId),
        priorityBand: (payload.priorityBand as 'ROUTINE' | 'URGENT' | 'HOT_LIST') ?? 'ROUTINE',
        actorId: 'sqs-referral-worker',
      });
      break;
    }

    case 'hbsuk-rio-writeback-queue': {
      const patientId = Number(payload.patientId);
      const patient = deps.ords.localDb.patients.find((p) => p.patientId === patientId);
      if (!patient) throw new Error(`Patient ${patientId} missing for RIO HL7 writeback`);

      const hl7 = buildRioHl7Writeback({
        msgControlId: parsed.correlationId,
        patient,
        eventTitle: parsed.eventType,
        icd11Code: payload.icd11Code ? String(payload.icd11Code) : undefined,
        clinicalBody: JSON.stringify(payload),
        clinicianId: String(payload.clinicianId ?? 'SYSTEM'),
      });

      const rioAck = await deps.rio.sendHl7Writeback(hl7, parsed.correlationId);

      if (payload.assessmentId) {
        const assessment = deps.ords.localDb.assessments.find(
          (a) => a.assessmentId === Number(payload.assessmentId)
        );
        if (assessment) {
          assessment.rioWritebackStatus = 'CONFIRMED';
          assessment.rioHl7MsgId = rioAck.rioMessageId;
          assessment.rioHl7Payload = hl7;
        }
      }
      break;
    }

    case 'hbsuk-docman-dispatch-queue': {
      const patientId = Number(payload.patientId);
      const patient = deps.ords.localDb.patients.find((p) => p.patientId === patientId);
      if (!patient) throw new Error(`Patient ${patientId} missing for Docman dispatch`);

      const docRes = await deps.docman.dispatchDocument({
        patient,
        documentType: parsed.eventType,
        correlationId: parsed.correlationId,
        metadata: payload,
      });

      if (payload.scaId) {
        const sca = deps.ords.localDb.scas.find((s) => s.scaId === Number(payload.scaId));
        if (sca) {
          sca.docmanStatus = 'DISPATCHED';
          sca.docmanDocId = docRes.docmanDocId;
        }
      }
      break;
    }

    case 'hbsuk-notifications-queue': {
      const patientId = Number(payload.patientId);
      const patient = deps.ords.localDb.patients.find((p) => p.patientId === patientId);
      if (patient) {
        await deps.comms.sendNotification({
          patient,
          eventType: parsed.eventType,
          payload,
        });
      }
      break;
    }
  }
}
