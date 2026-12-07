import { describe, expect, it } from 'vitest';
import { CommsAdapter } from '../src/integrations/commsAdapter';
import { DocmanAdapter } from '../src/integrations/docmanAdapter';
import { RioAdapter } from '../src/integrations/rioAdapter';
import { createOutboxPollerHandler } from '../src/lambdas/sqsWorkerLambda';
import { OrdsClient } from '../src/ords/ordsClient';
import { UnifiedSqsClient } from '../src/sqs/sqsClient';

describe('Oracle SQS Outbox Relay & AWS SQS Consumer Workers', () => {
  it('relays Oracle outbox events to SQS, builds HL7 for SWL RIO, dispatches Docman & SMS', async () => {
    const ords = new OrdsClient({ seed: true });
    const sqs = new UnifiedSqsClient('local');
    const rio = new RioAdapter();
    const docman = new DocmanAdapter();
    const comms = new CommsAdapter();
    const poller = createOutboxPollerHandler({ ords, sqs, rio, docman, comms });

    // Patient 10002 is seeded in ASSESSMENT_CONSULTATION with Vitals Gate cleared
    const assessment = ords.localDb.submitDivaAssessment({
      patientId: 10002,
      clinicianId: 'dr.sarah.evans@swlstg.nhs.uk',
      divaVersion: 'DIVA-5',
      childhoodInattentive: 7,
      childhoodHyperImp: 6,
      adultInattentive: 7,
      adultHyperImp: 5,
      impairmentConfirmed: true,
      assessmentNotes: 'Confirmed combined presentation',
    });

    ords.localDb.generateSharedCareAgreement({
      patientId: 10002,
      clinicianId: 'dr.sarah.evans@swlstg.nhs.uk',
      stableMedication: 'Lisdexamfetamine',
      stableDose: '50mg OD',
    });

    const result = await poller();
    expect(result.relayed.relayed).toBeGreaterThan(0);
    expect(result.consumed.processed).toBeGreaterThan(0);
    expect(assessment.rioWritebackStatus).toBe('CONFIRMED');
    expect(rio.transmissions.length).toBeGreaterThan(0);
    expect(rio.transmissions[0].hl7Payload).toContain('ORU^R01');
    expect(docman.dispatches.length).toBe(1);
    expect(comms.deliveries.length).toBeGreaterThan(0);
  });

  it('redrives failed SQS messages to Dead Letter Queue after maxReceiveCount', async () => {
    const sqs = new UnifiedSqsClient('local');
    await sqs.sendMessage({
      queueName: 'hbsuk-rio-writeback-queue',
      eventType: 'TEST_FAIL',
      correlationId: 'FAIL-1',
      deduplicationId: 'FAIL-1',
      payload: { patientId: 999999 },
    });

    let redriveState: 'RETRY' | 'DEAD_LETTER' = 'RETRY';
    for (let i = 0; i < 3; i++) {
      const msgs = await sqs.receiveMessages('hbsuk-rio-writeback-queue', 1);
      redriveState = sqs.nackOrRedrive('hbsuk-rio-writeback-queue', msgs[0].receiptHandle);
    }

    expect(redriveState).toBe('DEAD_LETTER');
    expect(sqs.getDeadLetterMessages('hbsuk-rio-writeback-queue')).toHaveLength(1);
  });
});
