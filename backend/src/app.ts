import express from 'express';
import cors from 'cors';
import { attachAuthContext, requireRoles } from './auth/authMiddleware';
import { CommsAdapter } from './integrations/commsAdapter';
import { DocmanAdapter } from './integrations/docmanAdapter';
import { GpConnectAdapter } from './integrations/gpConnectAdapter';
import { RioAdapter } from './integrations/rioAdapter';
import { OrdsClient } from './ords/ordsClient';
import { processAllSqsQueues, WorkerDependencies } from './sqs/consumers';
import { relayOracleOutboxToSqs } from './sqs/producers';
import { UnifiedSqsClient } from './sqs/sqsClient';
import { DivaVersion, SchedulingMasterMode } from './domain/types';

export interface PlatformContext {
  ords: OrdsClient;
  sqs: UnifiedSqsClient;
  rio: RioAdapter;
  docman: DocmanAdapter;
  gpConnect: GpConnectAdapter;
  comms: CommsAdapter;
  workerDeps: WorkerDependencies;
  config: {
    schedulingMaster: SchedulingMasterMode;
    defaultDivaVersion: DivaVersion;
  };
}

export function createPlatformApp(options?: {
  seed?: boolean;
  autoDrainSqs?: boolean;
}): { app: express.Express; ctx: PlatformContext } {
  const ords = new OrdsClient({ seed: options?.seed ?? true });
  const sqs = new UnifiedSqsClient();
  const rio = new RioAdapter();
  const docman = new DocmanAdapter();
  const gpConnect = new GpConnectAdapter();
  const comms = new CommsAdapter();
  const workerDeps: WorkerDependencies = { ords, sqs, rio, docman, comms };

  const config: PlatformContext['config'] = {
    schedulingMaster:
      process.env.SCHEDULING_MASTER === 'OPTION_A' ? 'OPTION_A_RIO' : 'OPTION_B_HBSUK',
    defaultDivaVersion:
      process.env.DEFAULT_DIVA_VERSION === 'DIVA-2' ? 'DIVA-2' : 'DIVA-5',
  };

  const ctx: PlatformContext = {
    ords,
    sqs,
    rio,
    docman,
    gpConnect,
    comms,
    workerDeps,
    config,
  };

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(attachAuthContext);

  const drainIfAuto = async () => {
    await relayOracleOutboxToSqs(ords, sqs);
    if (options?.autoDrainSqs !== false) {
      await processAllSqsQueues(workerDeps);
    }
  };

  // Root info route so visiting http://localhost:4010 directly does not 404
  app.get('/', (_req, res) => {
    res.json({
      service: 'HBSUK NHS Platform — Model A ADHD Backend API',
      status: 'UP',
      frontendUrl: 'http://localhost:5174/',
      endpoints: {
        health: '/api/health',
        patients: '/api/patients',
        referrals: '/api/referrals',
        telemetry: '/api/ops/telemetry',
      },
    });
  });

  // Health & Platform Architecture Config
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'UP',
      service: 'hbsuk-adhd-model-a-platform',
      ordsMode: ords.mode,
      sqsMode: sqs.mode,
      schedulingMaster: config.schedulingMaster,
      defaultDivaVersion: config.defaultDivaVersion,
    });
  });

  app.post('/api/config', requireRoles(['SYSTEM_ADMIN', 'SPAR_ADMIN'], ords), (req, res) => {
    if (req.body.schedulingMaster) {
      config.schedulingMaster = req.body.schedulingMaster;
    }
    if (req.body.defaultDivaVersion) {
      config.defaultDivaVersion = req.body.defaultDivaVersion;
    }
    res.json(config);
  });

  // --------------------------------------------------------------------------
  // Phase 1: Referrals, SPAR Triage, Patient Records & Opt-Out
  // --------------------------------------------------------------------------
  app.get('/api/patients', (_req, res) => {
    const patients = ords.localDb.patients.map((p) => ({
      ...p,
      vitalsGate: ords.localDb.checkVitalsGate(p.patientId),
      latestVitals: [...ords.localDb.vitals]
        .filter((v) => v.patientId === p.patientId)
        .sort((a, b) => b.vitalsId - a.vitalsId)[0],
    }));
    res.json({ patients });
  });

  app.get('/api/patients/:patientId', (req, res) => {
    const patientId = Number(req.params.patientId);
    const patient = ords.localDb.patients.find((p) => p.patientId === patientId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found' });
      return;
    }

    ords.localDb.logMd2Audit({
      userId: req.auth!.userId,
      userRole: req.auth!.role,
      actionType: 'READ_PATIENT_RECORD',
      resourceType: 'PATIENT',
      resourceId: String(patientId),
      outcome: 'SUCCESS',
      clientIp: req.auth!.clientIp,
    });

    res.json({
      patient,
      referrals: ords.localDb.referrals.filter((r) => r.patientId === patientId),
      questionnaires: ords.localDb.questionnaires.filter((q) => q.patientId === patientId),
      vitals: ords.localDb.vitals.filter((v) => v.patientId === patientId),
      vitalsGate: ords.localDb.checkVitalsGate(patientId),
      triages: ords.localDb.triages.filter((t) => t.patientId === patientId),
      appointments: ords.localDb.appointments.filter((a) => a.patientId === patientId),
      assessments: ords.localDb.assessments.filter((a) => a.patientId === patientId),
      prescriptions: ords.localDb.prescriptions.filter((rx) => rx.patientId === patientId),
      scas: ords.localDb.scas.filter((s) => s.patientId === patientId),
      annualReviews: ords.localDb.annualReviews.filter((ar) => ar.patientId === patientId),
    });
  });

  app.get('/api/referrals', (_req, res) => {
    const queue = ords.localDb.referrals.map((r) => ({
      ...r,
      patient: ords.localDb.patients.find((p) => p.patientId === r.patientId),
    }));
    res.json({ referrals: queue });
  });

  app.post('/api/referrals', requireRoles(['SPAR_ADMIN', 'SYSTEM_ADMIN', 'CLINICIAN'], ords), async (req, res) => {
    try {
      const result = ords.localDb.ingestReferral({
        ...req.body,
        actorId: req.auth!.userId,
      });
      await drainIfAuto();
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post(
    '/api/referrals/enqueue-sqs',
    requireRoles(['SPAR_ADMIN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      const sqsRes = await sqs.sendMessage({
        queueName: 'hbsuk-referral-ingest-queue',
        eventType: 'SPAR_ERS_REFERRAL_PUSH',
        correlationId: String(req.body.externalRefId ?? `ERS-${Date.now()}`),
        deduplicationId: String(req.body.externalRefId ?? `ERS-${Date.now()}`),
        payload: req.body,
      });
      res.status(202).json({ queued: true, ...sqsRes });
    }
  );

  app.post(
    '/api/referrals/:referralId/validate',
    requireRoles(['SPAR_ADMIN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const referral = ords.localDb.sparValidateReferral(
          Number(req.params.referralId),
          req.body.decision,
          req.body.reason ?? '',
          req.auth!.userId
        );
        await drainIfAuto();
        res.json({ referral });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post('/api/patients/:patientId/opt-out', async (req, res) => {
    try {
      const patient = ords.localDb.optOutPatient(
        Number(req.params.patientId),
        req.body.reason ?? 'Patient self opt-out',
        req.auth!.userId,
        req.auth!.role
      );
      res.json({ patient });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --------------------------------------------------------------------------
  // Phase 2: Onboarding Questionnaires, Observer Input & Vitals Gate
  // --------------------------------------------------------------------------
  app.post('/api/patients/:patientId/questionnaires', async (req, res) => {
    try {
      const result = ords.localDb.submitQuestionnaire({
        patientId: Number(req.params.patientId),
        formType: req.body.formType ?? 'BAARS_IV_SELF',
        respondentRole: req.body.respondentRole ?? 'PATIENT',
        responses: req.body.responses,
        observerName: req.body.observerName,
        observerEmail: req.body.observerEmail,
        actorId: req.auth!.userId,
      });
      await drainIfAuto();
      res.status(201).json({
        ...result,
        vitalsGate: ords.localDb.checkVitalsGate(Number(req.params.patientId)),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/observer/:token', (req, res) => {
    const q = ords.localDb.questionnaires.find((item) => item.observerToken === req.params.token);
    if (!q) {
      res.status(404).json({ error: 'Observer invite token not found' });
      return;
    }
    const patient = ords.localDb.patients.find((p) => p.patientId === q.patientId);
    res.json({
      questionnaire: q,
      patientFirstName: patient?.firstName,
      patientLastName: patient?.lastName,
    });
  });

  app.post('/api/observer/:token', async (req, res) => {
    try {
      const q = ords.localDb.completeObserverForm({
        observerToken: req.params.token,
        responses: req.body.responses ?? {},
        totalScore: Number(req.body.totalScore ?? 20),
        subscales: req.body.subscales ?? { childhood: 10, current: 10 },
      });
      await drainIfAuto();
      res.json({
        questionnaire: q,
        vitalsGate: ords.localDb.checkVitalsGate(q.patientId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/patients/:patientId/vitals', async (req, res) => {
    try {
      const vitals = ords.localDb.recordVitals({
        patientId: Number(req.params.patientId),
        contextStage: req.body.contextStage,
        bpSystolic: Number(req.body.bpSystolic),
        bpDiastolic: Number(req.body.bpDiastolic),
        heartRateBpm: Number(req.body.heartRateBpm),
        weightKg: Number(req.body.weightKg),
        heightCm: req.body.heightCm ? Number(req.body.heightCm) : undefined,
        ecgRequired: Boolean(req.body.ecgRequired),
        ecgCleared: Boolean(req.body.ecgCleared),
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
      });
      await drainIfAuto();
      res.status(201).json({
        vitals,
        vitalsGate: ords.localDb.checkVitalsGate(Number(req.params.patientId)),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --------------------------------------------------------------------------
  // Phase 3 & 4: Clinical Triage, GP Connect, Appointments & DIVA-2/5
  // --------------------------------------------------------------------------
  app.get(
    '/api/patients/:patientId/gp-connect',
    requireRoles(['CLINICIAN', 'CLINICAL_GOVERNANCE', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      const patient = ords.localDb.patients.find((p) => p.patientId === Number(req.params.patientId));
      if (!patient) {
        res.status(404).json({ error: 'Patient not found' });
        return;
      }
      const summary = await gpConnect.fetchPatientClinicalHistory(patient.nhsNumber);
      res.json(summary);
    }
  );

  app.post(
    '/api/patients/:patientId/triage',
    requireRoles(['CLINICIAN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const patient = ords.localDb.patients.find((p) => p.patientId === Number(req.params.patientId));
        if (!patient) {
          res.status(404).json({ error: 'Patient not found' });
          return;
        }
        const gpSummary = await gpConnect.fetchPatientClinicalHistory(patient.nhsNumber);
        const triage = ords.localDb.recordClinicalTriage({
          patientId: patient.patientId,
          clinicianId: req.auth!.userId,
          gpConnectSummary: gpSummary,
          riskLevel: req.body.riskLevel ?? 'LOW',
          gatewayOutcome: req.body.gatewayOutcome ?? 'DIAGNOSTIC_ASSESSMENT',
          clinicalNotes: req.body.clinicalNotes ?? '',
        });
        res.status(201).json({ triage });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post('/api/appointments', async (req, res) => {
    try {
      const appt = ords.localDb.scheduleAppointment({
        patientId: Number(req.body.patientId),
        masterMode: req.body.masterMode ?? config.schedulingMaster,
        rioApptId: req.body.rioApptId,
        modality: req.body.modality ?? 'ONLINE_TWILIO',
        clinicianId: req.body.clinicianId ?? 'dr.sarah.evans@swlstg.nhs.uk',
        clinicalPool: req.body.clinicalPool ?? 'TRUST',
        scheduledAt: req.body.scheduledAt ?? new Date(Date.now() + 7 * 86400000).toISOString(),
        actorId: req.auth!.userId,
      });
      await drainIfAuto();
      res.status(201).json({ appointment: appt });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post(
    '/api/patients/:patientId/assessments',
    requireRoles(['CLINICIAN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const assessment = ords.localDb.submitDivaAssessment({
          patientId: Number(req.params.patientId),
          appointmentId: req.body.appointmentId ? Number(req.body.appointmentId) : undefined,
          clinicianId: req.auth!.userId,
          divaVersion: req.body.divaVersion ?? config.defaultDivaVersion,
          childhoodInattentive: Number(req.body.childhoodInattentive),
          childhoodHyperImp: Number(req.body.childhoodHyperImp),
          adultInattentive: Number(req.body.adultInattentive),
          adultHyperImp: Number(req.body.adultHyperImp),
          impairmentConfirmed: Boolean(req.body.impairmentConfirmed),
          assessmentNotes: req.body.assessmentNotes ?? '',
        });
        await drainIfAuto();
        res.status(201).json({ assessment });
      } catch (err) {
        res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Phase 5 & 6: EMPA Prescribing, SCA (Docman), Annual Review & GP Handover
  // --------------------------------------------------------------------------
  app.post(
    '/api/patients/:patientId/prescriptions',
    requireRoles(['CLINICIAN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const prescription = ords.localDb.issuePrescription({
          patientId: Number(req.params.patientId),
          clinicianId: req.auth!.userId,
          medicationName: req.body.medicationName,
          doseMg: req.body.doseMg,
          titrationWeek: Number(req.body.titrationWeek ?? 1),
          systemUsed: req.body.systemUsed ?? 'EMPA',
          wetSignatureVerified: Boolean(req.body.wetSignatureVerified),
          trustAovpnVerified: req.body.trustAovpnVerified ?? Boolean(req.auth?.trustAovpnActive),
          empaRefId: req.body.empaRefId,
        });
        await drainIfAuto();
        res.status(201).json({ prescription });
      } catch (err) {
        res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post(
    '/api/patients/:patientId/sca',
    requireRoles(['CLINICIAN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const sca = ords.localDb.generateSharedCareAgreement({
          patientId: Number(req.params.patientId),
          clinicianId: req.auth!.userId,
          stableMedication: req.body.stableMedication,
          stableDose: req.body.stableDose,
        });
        await drainIfAuto();
        res.status(201).json({ sca });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post(
    '/api/sca/:scaId/gp-response',
    requireRoles(['SPAR_ADMIN', 'CLINICIAN', 'SYSTEM_ADMIN'], ords),
    (req, res) => {
      try {
        const sca = ords.localDb.recordGpScaResponse(
          Number(req.params.scaId),
          Boolean(req.body.accepted),
          req.auth!.userId
        );
        res.json({ sca });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post(
    '/api/patients/:patientId/annual-reviews',
    requireRoles(['CLINICIAN', 'SYSTEM_ADMIN'], ords),
    async (req, res) => {
      try {
        const review = ords.localDb.completeAnnualReview({
          patientId: Number(req.params.patientId),
          clinicianId: req.auth!.userId,
          reviewOutcome: req.body.reviewOutcome,
          clinicalSummary: req.body.clinicalSummary ?? '',
        });
        await drainIfAuto();
        res.status(201).json({ review });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Architecture Observability: AWS SQS Queues, Outbox, RIO HL7, Docman, MD2 Audit
  // --------------------------------------------------------------------------
  app.get('/api/ops/telemetry', (_req, res) => {
    res.json({
      dashboardStats: ords.localDb.getDashboardStats(),
      sqsQueues: sqs.getStats(),
      dlqMessages: sqs.getDeadLetterMessages(),
      outboxEvents: [...ords.localDb.outboxEvents].reverse().slice(0, 30),
      rioTransmissions: rio.transmissions.slice(0, 20),
      docmanDispatches: docman.dispatches.slice(0, 20),
      notifications: comms.deliveries.slice(0, 25),
      auditLogs: ords.localDb.auditLogs.slice(0, 40),
    });
  });

  app.post('/api/ops/sqs/drain', async (_req, res) => {
    const relayed = await relayOracleOutboxToSqs(ords, sqs);
    const consumed = await processAllSqsQueues(workerDeps);
    res.json({ relayed, consumed });
  });

  return { app, ctx };
}
