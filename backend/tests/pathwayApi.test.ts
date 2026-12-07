import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createPlatformApp } from '../src/app';

describe('Model A End-to-End ADHD Pathway API', () => {
  it('enforces RBAC, Vitals Gate, EMPA AOVPN/wet-signature, and completes all 6 phases', async () => {
    const { app } = createPlatformApp({ seed: true, autoDrainSqs: true });

    // RBAC denial check: NHS Patient cannot ingest referrals
    const deniedRes = await request(app)
      .post('/api/referrals')
      .set('x-hbsuk-role', 'NHS_PATIENT')
      .send({ nhsNumber: '9000000001' });
    expect(deniedRes.status).toBe(403);

    // Phase 1: SPAR Admin ingests referral & accepts
    const refRes = await request(app)
      .post('/api/referrals')
      .set('x-hbsuk-role', 'SPAR_ADMIN')
      .send({
        nhsNumber: '9551122334',
        firstName: 'Maya',
        lastName: 'Kaur',
        dateOfBirth: '1992-07-10',
        email: 'maya.kaur@example.nhs.uk',
        mobilePhone: '+447700900333',
        gpPracticeOds: 'H85012',
        gpPracticeName: 'Wandsworth Medical Centre',
        icbRegion: 'SWL',
        sourceSystem: 'SPAR_ERS',
        externalRefId: 'ERS-TEST-9991',
        priorityBand: 'ROUTINE',
      });
    expect(refRes.status).toBe(201);
    const patientId = refRes.body.patient.patientId;
    const referralId = refRes.body.referral.referralId;

    const valRes = await request(app)
      .post(`/api/referrals/${referralId}/validate`)
      .set('x-hbsuk-role', 'SPAR_ADMIN')
      .send({ decision: 'ACCEPTED', reason: 'Verified adult SWL patient' });
    expect(valRes.status).toBe(200);

    // Phase 2: Option B booking blocked while Vitals Gate is incomplete
    const blockedBook = await request(app)
      .post('/api/appointments')
      .set('x-hbsuk-role', 'NHS_PATIENT')
      .send({ patientId, masterMode: 'OPTION_B_HBSUK', modality: 'ONLINE_TWILIO' });
    expect(blockedBook.status).toBe(422);

    // Option A RIO push creates NON_COMPLIANT_LOCKED appointment
    const optionABook = await request(app)
      .post('/api/appointments')
      .set('x-hbsuk-role', 'SPAR_ADMIN')
      .send({ patientId, masterMode: 'OPTION_A_RIO', rioApptId: 'RIO-A-1', modality: 'IN_PERSON' });
    expect(optionABook.status).toBe(201);
    expect(optionABook.body.appointment.status).toBe('NON_COMPLIANT_LOCKED');

    // Complete Patient BAARS-IV + Observer + Vitals
    const qRes = await request(app)
      .post(`/api/patients/${patientId}/questionnaires`)
      .set('x-hbsuk-role', 'NHS_PATIENT')
      .send({
        formType: 'BAARS_IV_SELF',
        respondentRole: 'PATIENT',
        responses: { inattention: 25, hyperactivity: 20, impulsivity: 15 },
        observerName: 'Simran Kaur',
        observerEmail: 'simran@example.com',
      });
    expect(qRes.status).toBe(201);

    const obsRes = await request(app)
      .post(`/api/observer/${qRes.body.observerToken}`)
      .set('x-hbsuk-role', 'OBSERVER')
      .send({ responses: { confirmed: true }, totalScore: 22 });
    expect(obsRes.status).toBe(200);

    const vitalsRes = await request(app)
      .post(`/api/patients/${patientId}/vitals`)
      .set('x-hbsuk-role', 'NHS_PATIENT')
      .send({ bpSystolic: 118, bpDiastolic: 74, heartRateBpm: 72, weightKg: 62 });
    expect(vitalsRes.status).toBe(201);
    expect(vitalsRes.body.vitalsGate.gateCleared).toBe(true);

    // Phase 3: Clinical Triage
    const triageRes = await request(app)
      .post(`/api/patients/${patientId}/triage`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .send({ riskLevel: 'LOW', gatewayOutcome: 'DIAGNOSTIC_ASSESSMENT', clinicalNotes: 'Cleared' });
    expect(triageRes.status).toBe(201);

    // Phase 4: Option B Booking + DIVA-5 Assessment
    const okBook = await request(app)
      .post('/api/appointments')
      .set('x-hbsuk-role', 'NHS_PATIENT')
      .send({ patientId, masterMode: 'OPTION_B_HBSUK', modality: 'ONLINE_TWILIO' });
    expect(okBook.status).toBe(201);
    expect(okBook.body.appointment.status).toBe('SCHEDULED');

    const divaRes = await request(app)
      .post(`/api/patients/${patientId}/assessments`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .send({
        appointmentId: okBook.body.appointment.appointmentId,
        divaVersion: 'DIVA-5',
        childhoodInattentive: 6,
        childhoodHyperImp: 6,
        adultInattentive: 7,
        adultHyperImp: 5,
        impairmentConfirmed: true,
        assessmentNotes: 'ADHD Combined diagnosed',
      });
    expect(divaRes.status).toBe(201);
    expect(divaRes.body.assessment.diagnosisOutcome).toBe('ADHD_COMBINED');
    expect(divaRes.body.assessment.rioWritebackStatus).toBe('CONFIRMED');

    // Phase 5: EMPA Wet Signature check + SCA -> Docman
    const empaFail = await request(app)
      .post(`/api/patients/${patientId}/prescriptions`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .set('x-hbsuk-aovpn', 'false')
      .send({
        medicationName: 'Lisdexamfetamine',
        doseMg: '30mg OD',
        titrationWeek: 1,
        systemUsed: 'EMPA',
        wetSignatureVerified: false,
      });
    expect(empaFail.status).toBe(422);

    const empaOk = await request(app)
      .post(`/api/patients/${patientId}/prescriptions`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .set('x-hbsuk-aovpn', 'true')
      .send({
        medicationName: 'Lisdexamfetamine',
        doseMg: '30mg OD',
        titrationWeek: 1,
        systemUsed: 'EMPA',
        wetSignatureVerified: true,
      });
    expect(empaOk.status).toBe(201);

    const scaRes = await request(app)
      .post(`/api/patients/${patientId}/sca`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .send({ stableMedication: 'Lisdexamfetamine', stableDose: '50mg OD' });
    expect(scaRes.status).toBe(201);
    expect(scaRes.body.sca.docmanStatus).toBe('DISPATCHED');

    const gpAccept = await request(app)
      .post(`/api/sca/${scaRes.body.sca.scaId}/gp-response`)
      .set('x-hbsuk-role', 'SPAR_ADMIN')
      .send({ accepted: true });
    expect(gpAccept.status).toBe(200);
    expect(gpAccept.body.sca.docmanStatus).toBe('GP_ACCEPTED');

    // Phase 6: Annual Review & GP Handover
    const annualRes = await request(app)
      .post(`/api/patients/${patientId}/annual-reviews`)
      .set('x-hbsuk-role', 'CLINICIAN')
      .send({
        reviewOutcome: 'GP_HANDOVER_COMPLETE',
        clinicalSummary: 'Stable annual review complete',
      });
    expect(annualRes.status).toBe(201);

    const finalPat = await request(app).get(`/api/patients/${patientId}`);
    expect(finalPat.body.patient.currentPhase).toBe('GP_HANDOVER_COMPLETE');
  });
});
