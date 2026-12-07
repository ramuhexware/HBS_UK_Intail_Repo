import crypto from 'crypto';
import {
  AnnualReviewRecord,
  AppointmentRecord,
  ClinicalTriageRecord,
  DivaAssessmentRecord,
  DivaVersion,
  Md2AuditRecord,
  OutboxEvent,
  PatientRecord,
  PrescriptionRecord,
  QuestionnaireRecord,
  ReferralRecord,
  SchedulingMasterMode,
  SharedCareAgreementRecord,
  SqsQueueName,
  VitalsGateResult,
  VitalsRecord,
} from '../domain/types';
import { evaluateDivaAssessment, scoreBaarsIv } from '../domain/scoring';
import { evaluateNiceNg87Vitals, evaluateVitalsGate } from '../domain/vitalsGate';

const SWL_ICB_REGIONS = new Set([
  'SWL',
  'SOUTH WEST LONDON',
  'WANDSWORTH',
  'MERTON',
  'SUTTON',
  'KINGSTON',
  'RICHMOND',
  'CROYDON',
]);

export interface PathwayDashboardStat {
  phaseName: string;
  patientCount: number;
  nonCompliantCount: number;
  lastRefreshedAt: string;
}

/**
 * Deterministic in-memory mirror of Oracle 19c PL/SQL packages (01..09 SQL scripts).
 * Preserves MD2 hash-chain audit logging, SQS outbox emission, and Vitals Gate rules.
 */
export class LocalOracleEngine {
  private seq = {
    patient: 10001,
    referral: 20001,
    questionnaire: 30001,
    vitals: 40001,
    triage: 1001,
    appointment: 50001,
    assessment: 60001,
    prescription: 70001,
    sca: 80001,
    annualReview: 85001,
    audit: 900001,
    outbox: 100001,
  };

  public patients: PatientRecord[] = [];
  public referrals: ReferralRecord[] = [];
  public questionnaires: QuestionnaireRecord[] = [];
  public vitals: VitalsRecord[] = [];
  public triages: ClinicalTriageRecord[] = [];
  public appointments: AppointmentRecord[] = [];
  public assessments: DivaAssessmentRecord[] = [];
  public prescriptions: PrescriptionRecord[] = [];
  public scas: SharedCareAgreementRecord[] = [];
  public annualReviews: AnnualReviewRecord[] = [];
  public auditLogs: Md2AuditRecord[] = [];
  public outboxEvents: OutboxEvent[] = [];

  constructor(seed = true) {
    if (seed) {
      this.seedInitialData();
    }
  }

  public logMd2Audit(params: {
    userId: string;
    userRole: string;
    actionType: string;
    resourceType: string;
    resourceId?: string;
    outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
    denialReason?: string;
    clientIp?: string;
  }): Md2AuditRecord {
    const prevHash =
      this.auditLogs.length > 0
        ? this.auditLogs[0].recordHash
        : 'GENESIS_MD2_HBSUK';
    const raw = `${prevHash}|${params.userId}|${params.actionType}|${params.resourceType}|${params.resourceId ?? 'NONE'}|${params.outcome}`;
    const recordHash = crypto.createHash('sha256').update(raw).digest('hex').toUpperCase();

    const record: Md2AuditRecord = {
      auditId: this.seq.audit++,
      eventTimestamp: new Date().toISOString(),
      userId: params.userId,
      userRole: params.userRole,
      actionType: params.actionType,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      outcome: params.outcome,
      denialReason: params.denialReason,
      clientIp: params.clientIp ?? '127.0.0.1',
      prevRecordHash: prevHash,
      recordHash,
    };
    this.auditLogs.unshift(record);
    return record;
  }

  public enqueueOutbox(
    queueName: SqsQueueName,
    eventType: string,
    correlationId: string,
    deduplicationId: string,
    payload: Record<string, unknown>
  ): OutboxEvent {
    const existing = this.outboxEvents.find((e) => e.deduplicationId === deduplicationId);
    if (existing) return existing;

    const ev: OutboxEvent = {
      eventId: this.seq.outbox++,
      queueName,
      eventType,
      correlationId,
      deduplicationId,
      payload,
      publishStatus: 'PENDING',
      retryCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.outboxEvents.push(ev);
    return ev;
  }

  public ingestReferral(input: {
    nhsNumber: string;
    rioPatientId?: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    email: string;
    mobilePhone: string;
    gpPracticeOds: string;
    gpPracticeName: string;
    icbRegion: string;
    sourceSystem: 'SPAR_ERS' | 'SWL_RIO' | 'MANUAL_ADMIN';
    externalRefId: string;
    priorityBand?: 'ROUTINE' | 'URGENT' | 'HOT_LIST';
    actorId: string;
  }): { patient: PatientRecord; referral: ReferralRecord } {
    const dob = new Date(input.dateOfBirth);
    const ageYears = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000));

    let triageStatus: ReferralRecord['sparTriageStatus'] = 'PENDING_ADMIN';
    let optedOut = false;
    let exclusionReason: string | undefined;

    if (ageYears < 18) {
      triageStatus = 'EXCLUDED';
      exclusionReason = 'Under 18: Adult ADHD Model A cohort requires age >= 18';
    } else if (!SWL_ICB_REGIONS.has(input.icbRegion.toUpperCase())) {
      triageStatus = 'OPTED_OUT';
      optedOut = true;
      exclusionReason = 'GP ICB region outside SWL Trust catchment';
    }

    let patient = this.patients.find((p) => p.nhsNumber === input.nhsNumber);
    if (!patient) {
      const now = new Date().toISOString();
      patient = {
        patientId: this.seq.patient++,
        nhsNumber: input.nhsNumber,
        rioPatientId: input.rioPatientId ?? `RIO-SWL-${Math.floor(10000 + Math.random() * 89999)}`,
        firstName: input.firstName,
        lastName: input.lastName,
        dateOfBirth: input.dateOfBirth,
        email: input.email,
        mobilePhone: input.mobilePhone,
        smsOptIn: true,
        gpPracticeOds: input.gpPracticeOds,
        gpPracticeName: input.gpPracticeName,
        icbRegion: input.icbRegion.toUpperCase(),
        fundingModel: 'NHS_MODEL_A',
        currentPhase: 'REFERRAL_INTAKE',
        optedOut,
        optOutReason: exclusionReason,
        createdAt: now,
        updatedAt: now,
      };
      this.patients.push(patient);
    }

    const referral: ReferralRecord = {
      referralId: this.seq.referral++,
      patientId: patient.patientId,
      sourceSystem: input.sourceSystem,
      externalRefId: input.externalRefId,
      referringGpOds: input.gpPracticeOds,
      priorityBand: input.priorityBand ?? 'ROUTINE',
      sparTriageStatus: triageStatus,
      exclusionReason,
      createdAt: new Date().toISOString(),
    };
    this.referrals.push(referral);

    this.logMd2Audit({
      userId: input.actorId,
      userRole: 'SPAR_ADMIN',
      actionType: 'INGEST_REFERRAL',
      resourceType: 'PATIENT',
      resourceId: String(patient.patientId),
      outcome: 'SUCCESS',
      denialReason: exclusionReason,
    });

    if (triageStatus === 'PENDING_ADMIN') {
      this.enqueueOutbox(
        'hbsuk-notifications-queue',
        'REFERRAL_RECEIVED_WELCOME',
        `REF-${referral.referralId}`,
        `WELCOME-${input.externalRefId}`,
        { patientId: patient.patientId, referralId: referral.referralId, channel: 'SMS_PRIMARY' }
      );
    }

    return { patient, referral };
  }

  public sparValidateReferral(
    referralId: number,
    decision: 'ACCEPTED' | 'EXCLUDED' | 'OPTED_OUT',
    reason: string,
    actorId: string
  ): ReferralRecord {
    const referral = this.referrals.find((r) => r.referralId === referralId);
    if (!referral) throw new Error(`Referral ${referralId} not found`);
    const patient = this.patients.find((p) => p.patientId === referral.patientId)!;

    referral.sparTriageStatus = decision;
    referral.exclusionReason = reason;
    referral.triagedBy = actorId;
    referral.triagedAt = new Date().toISOString();

    if (decision === 'ACCEPTED') {
      patient.currentPhase = 'ONBOARDING_VITALS_GATE';
      patient.updatedAt = new Date().toISOString();
      this.enqueueOutbox(
        'hbsuk-notifications-queue',
        'ONBOARDING_INVITE_SMS',
        `PAT-${patient.patientId}`,
        `ONB-INV-${referral.referralId}`,
        { patientId: patient.patientId, template: 'BAARS_AND_VITALS_INVITE' }
      );
    } else {
      patient.optedOut = true;
      patient.optOutReason = reason;
      patient.updatedAt = new Date().toISOString();
    }

    this.logMd2Audit({
      userId: actorId,
      userRole: 'SPAR_ADMIN',
      actionType: 'SPAR_VALIDATE',
      resourceType: 'REFERRAL',
      resourceId: String(referralId),
      outcome: 'SUCCESS',
      denialReason: reason,
    });

    return referral;
  }

  public optOutPatient(patientId: number, reason: string, actorId: string, actorRole: string): PatientRecord {
    const patient = this.patients.find((p) => p.patientId === patientId);
    if (!patient) throw new Error(`Patient ${patientId} not found`);
    patient.optedOut = true;
    patient.optOutReason = reason;
    patient.updatedAt = new Date().toISOString();

    this.logMd2Audit({
      userId: actorId,
      userRole: actorRole,
      actionType: 'PATIENT_OPT_OUT',
      resourceType: 'PATIENT',
      resourceId: String(patientId),
      outcome: 'SUCCESS',
      denialReason: reason,
    });
    return patient;
  }

  public submitQuestionnaire(input: {
    patientId: number;
    formType: QuestionnaireRecord['formType'];
    respondentRole: QuestionnaireRecord['respondentRole'];
    responses: {
      inattention: number;
      hyperactivity: number;
      impulsivity: number;
      sluggishCognitiveTempo?: number;
    };
    observerName?: string;
    observerEmail?: string;
    actorId: string;
  }): { questionnaire: QuestionnaireRecord; observerToken?: string } {
    const patient = this.patients.find((p) => p.patientId === input.patientId);
    if (!patient) throw new Error(`Patient ${input.patientId} not found`);

    const scored = scoreBaarsIv(input.responses);
    const now = new Date().toISOString();
    const questionnaire: QuestionnaireRecord = {
      questionnaireId: this.seq.questionnaire++,
      patientId: input.patientId,
      formType: input.formType,
      respondentRole: input.respondentRole,
      responses: input.responses as unknown as Record<string, unknown>,
      totalScore: scored.totalScore,
      subscales: scored.subscales,
      status: 'COMPLETED',
      completedAt: now,
      createdAt: now,
    };
    this.questionnaires.push(questionnaire);

    let observerToken: string | undefined;
    if (input.formType === 'BAARS_IV_SELF' && input.observerEmail) {
      observerToken = crypto.randomBytes(12).toString('hex').toUpperCase();
      this.questionnaires.push({
        questionnaireId: this.seq.questionnaire++,
        patientId: input.patientId,
        formType: 'BAARS_IV_OBSERVER',
        respondentRole: 'OBSERVER',
        observerName: input.observerName,
        observerEmail: input.observerEmail,
        observerToken,
        responses: {},
        totalScore: 0,
        subscales: {},
        status: 'PENDING',
        createdAt: now,
      });

      this.enqueueOutbox(
        'hbsuk-notifications-queue',
        'OBSERVER_QUESTIONNAIRE_INVITE',
        `PAT-${input.patientId}`,
        `OBS-${observerToken}`,
        {
          patientId: input.patientId,
          observerName: input.observerName,
          observerEmail: input.observerEmail,
          token: observerToken,
        }
      );
    }

    this.logMd2Audit({
      userId: input.actorId,
      userRole: input.respondentRole,
      actionType: 'SUBMIT_QUESTIONNAIRE',
      resourceType: 'QUESTIONNAIRE',
      resourceId: String(questionnaire.questionnaireId),
      outcome: 'SUCCESS',
    });

    this.tryAdvanceToClinicalTriage(input.patientId);
    return { questionnaire, observerToken };
  }

  public completeObserverForm(input: {
    observerToken: string;
    responses: Record<string, unknown>;
    totalScore: number;
    subscales: Record<string, number>;
  }): QuestionnaireRecord {
    const q = this.questionnaires.find((item) => item.observerToken === input.observerToken);
    if (!q) throw new Error('Invalid observer token');

    q.responses = input.responses;
    q.totalScore = input.totalScore;
    q.subscales = input.subscales;
    q.status = 'COMPLETED';
    q.completedAt = new Date().toISOString();

    this.logMd2Audit({
      userId: `OBSERVER:${input.observerToken.slice(0, 8)}`,
      userRole: 'OBSERVER',
      actionType: 'COMPLETE_OBSERVER_FORM',
      resourceType: 'QUESTIONNAIRE',
      resourceId: String(q.questionnaireId),
      outcome: 'SUCCESS',
    });

    this.tryAdvanceToClinicalTriage(q.patientId);
    return q;
  }

  public recordVitals(input: {
    patientId: number;
    contextStage?: VitalsRecord['contextStage'];
    bpSystolic: number;
    bpDiastolic: number;
    heartRateBpm: number;
    weightKg: number;
    heightCm?: number;
    ecgRequired?: boolean;
    ecgCleared?: boolean;
    actorId: string;
    actorRole: string;
  }): VitalsRecord {
    const patient = this.patients.find((p) => p.patientId === input.patientId);
    if (!patient) throw new Error(`Patient ${input.patientId} not found`);

    const niceNg87Flag = evaluateNiceNg87Vitals(
      input.bpSystolic,
      input.bpDiastolic,
      input.heartRateBpm
    );

    const record: VitalsRecord = {
      vitalsId: this.seq.vitals++,
      patientId: input.patientId,
      contextStage: input.contextStage ?? 'ONBOARDING_GATE',
      bpSystolic: input.bpSystolic,
      bpDiastolic: input.bpDiastolic,
      heartRateBpm: input.heartRateBpm,
      weightKg: input.weightKg,
      heightCm: input.heightCm,
      ecgRequired: input.ecgRequired ?? false,
      ecgCleared: input.ecgCleared ?? false,
      niceNg87Flag,
      recordedBy: input.actorId,
      recordedAt: new Date().toISOString(),
    };
    this.vitals.push(record);

    this.logMd2Audit({
      userId: input.actorId,
      userRole: input.actorRole,
      actionType: 'RECORD_VITALS',
      resourceType: 'VITALS',
      resourceId: String(record.vitalsId),
      outcome: 'SUCCESS',
      denialReason: niceNg87Flag,
    });

    if (niceNg87Flag === 'CLINICAL_ALERT') {
      this.enqueueOutbox(
        'hbsuk-notifications-queue',
        'NICE_NG87_VITALS_ALERT',
        `PAT-${input.patientId}`,
        `VITALS-ALERT-${record.vitalsId}`,
        { patientId: input.patientId, vitalsId: record.vitalsId, flag: niceNg87Flag }
      );
    }

    this.tryAdvanceToClinicalTriage(input.patientId);
    return record;
  }

  public checkVitalsGate(patientId: number): VitalsGateResult {
    return evaluateVitalsGate(patientId, this.questionnaires, this.vitals);
  }

  private tryAdvanceToClinicalTriage(patientId: number): void {
    const patient = this.patients.find((p) => p.patientId === patientId);
    if (!patient || patient.currentPhase !== 'ONBOARDING_VITALS_GATE') return;
    const gate = this.checkVitalsGate(patientId);
    if (gate.gateCleared) {
      patient.currentPhase = 'CLINICAL_TRIAGE';
      patient.updatedAt = new Date().toISOString();
    }
  }

  public recordClinicalTriage(input: {
    patientId: number;
    clinicianId: string;
    gpConnectSummary?: ClinicalTriageRecord['gpConnectSummary'];
    riskLevel: ClinicalTriageRecord['riskLevel'];
    gatewayOutcome: ClinicalTriageRecord['gatewayOutcome'];
    clinicalNotes: string;
  }): ClinicalTriageRecord {
    const patient = this.patients.find((p) => p.patientId === input.patientId);
    if (!patient) throw new Error(`Patient ${input.patientId} not found`);

    const triage: ClinicalTriageRecord = {
      triageId: this.seq.triage++,
      patientId: input.patientId,
      clinicianId: input.clinicianId,
      gpConnectPulled: Boolean(input.gpConnectSummary),
      gpConnectSummary: input.gpConnectSummary,
      riskLevel: input.riskLevel,
      gatewayOutcome: input.gatewayOutcome,
      clinicalNotes: input.clinicalNotes,
      decidedAt: new Date().toISOString(),
    };
    this.triages.push(triage);

    patient.currentPhase =
      input.gatewayOutcome === 'DIAGNOSTIC_ASSESSMENT'
        ? 'ASSESSMENT_CONSULTATION'
        : 'SUPPORTED_SELF_MANAGEMENT';
    patient.updatedAt = new Date().toISOString();

    this.logMd2Audit({
      userId: input.clinicianId,
      userRole: 'CLINICIAN',
      actionType: 'CLINICAL_TRIAGE',
      resourceType: 'PATIENT',
      resourceId: String(input.patientId),
      outcome: 'SUCCESS',
      denialReason: input.gatewayOutcome,
    });

    return triage;
  }

  public scheduleAppointment(input: {
    patientId: number;
    masterMode: SchedulingMasterMode;
    rioApptId?: string;
    modality: AppointmentRecord['modality'];
    clinicianId: string;
    clinicalPool?: AppointmentRecord['clinicalPool'];
    scheduledAt: string;
    actorId: string;
  }): AppointmentRecord {
    const gate = this.checkVitalsGate(input.patientId);

    if (input.masterMode === 'OPTION_B_HBSUK' && !gate.gateCleared) {
      const reason = gate.blockingReasons.join('; ');
      this.logMd2Audit({
        userId: input.actorId,
        userRole: 'BOOKING_ENGINE',
        actionType: 'BOOKING_BLOCKED_VITALS_GATE',
        resourceType: 'PATIENT',
        resourceId: String(input.patientId),
        outcome: 'DENIED',
        denialReason: reason,
      });
      throw new Error(`Vitals Gate blocked: ${reason}`);
    }

    const status: AppointmentRecord['status'] = gate.gateCleared
      ? 'SCHEDULED'
      : 'NON_COMPLIANT_LOCKED';

    const appt: AppointmentRecord = {
      appointmentId: this.seq.appointment++,
      patientId: input.patientId,
      rioApptId: input.rioApptId,
      masterMode: input.masterMode,
      modality: input.modality,
      twilioRoomSid:
        input.modality === 'ONLINE_TWILIO'
          ? `RM${crypto.randomBytes(10).toString('hex').toUpperCase()}`
          : undefined,
      clinicianId: input.clinicianId,
      clinicalPool: input.clinicalPool ?? 'TRUST',
      scheduledAt: input.scheduledAt,
      vitalsGateCompliant: gate.gateCleared,
      status,
      createdAt: new Date().toISOString(),
    };
    this.appointments.push(appt);

    this.enqueueOutbox(
      'hbsuk-notifications-queue',
      'APPOINTMENT_CONFIRMATION',
      `APPT-${appt.appointmentId}`,
      `APPT-CONF-${appt.appointmentId}`,
      {
        patientId: input.patientId,
        appointmentId: appt.appointmentId,
        modality: appt.modality,
        status: appt.status,
      }
    );

    this.logMd2Audit({
      userId: input.actorId,
      userRole: 'BOOKING_ENGINE',
      actionType: 'SCHEDULE_APPOINTMENT',
      resourceType: 'APPOINTMENT',
      resourceId: String(appt.appointmentId),
      outcome: 'SUCCESS',
      denialReason: appt.status,
    });

    return appt;
  }

  public submitDivaAssessment(input: {
    patientId: number;
    appointmentId?: number;
    clinicianId: string;
    divaVersion: DivaVersion;
    childhoodInattentive: number;
    childhoodHyperImp: number;
    adultInattentive: number;
    adultHyperImp: number;
    impairmentConfirmed: boolean;
    assessmentNotes: string;
  }): DivaAssessmentRecord {
    const patient = this.patients.find((p) => p.patientId === input.patientId);
    if (!patient) throw new Error(`Patient ${input.patientId} not found`);

    const gate = this.checkVitalsGate(input.patientId);
    if (!gate.gateCleared) {
      const reason = gate.blockingReasons.join('; ');
      this.logMd2Audit({
        userId: input.clinicianId,
        userRole: 'CLINICIAN',
        actionType: 'ASSESSMENT_CHECKIN_LOCKED',
        resourceType: 'PATIENT',
        resourceId: String(input.patientId),
        outcome: 'DENIED',
        denialReason: reason,
      });
      throw new Error(`Clinician check-in locked: Missing required onboarding data - ${reason}`);
    }

    const scored = evaluateDivaAssessment({
      divaVersion: input.divaVersion,
      childhoodInattentive: input.childhoodInattentive,
      childhoodHyperImp: input.childhoodHyperImp,
      adultInattentive: input.adultInattentive,
      adultHyperImp: input.adultHyperImp,
      impairmentConfirmed: input.impairmentConfirmed,
    });

    const assessment: DivaAssessmentRecord = {
      assessmentId: this.seq.assessment++,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      clinicianId: input.clinicianId,
      divaVersion: input.divaVersion,
      childhoodInattentive: input.childhoodInattentive,
      childhoodHyperImp: input.childhoodHyperImp,
      adultInattentive: input.adultInattentive,
      adultHyperImp: input.adultHyperImp,
      impairmentConfirmed: input.impairmentConfirmed,
      icd11Code: scored.icd11Code,
      diagnosisOutcome: scored.diagnosisOutcome,
      assessmentNotes: input.assessmentNotes,
      rioWritebackStatus: 'QUEUED',
      assessedAt: new Date().toISOString(),
    };
    this.assessments.push(assessment);

    if (input.appointmentId) {
      const appt = this.appointments.find((a) => a.appointmentId === input.appointmentId);
      if (appt) appt.status = 'COMPLETED';
    }

    patient.currentPhase =
      scored.diagnosisOutcome !== 'NO_ADHD_DIAGNOSIS'
        ? 'MEDICAL_TITRATION'
        : 'DISCHARGED_TO_GP';
    patient.updatedAt = new Date().toISOString();

    this.enqueueOutbox(
      'hbsuk-rio-writeback-queue',
      'RIO_HL7_ASSESSMENT_WRITEBACK',
      `ASSESS-${assessment.assessmentId}`,
      `RIO-ASSESS-${assessment.assessmentId}`,
      {
        patientId: input.patientId,
        assessmentId: assessment.assessmentId,
        divaVersion: input.divaVersion,
        icd11Code: scored.icd11Code,
        diagnosisOutcome: scored.diagnosisOutcome,
        clinicianId: input.clinicianId,
        notes: input.assessmentNotes,
      }
    );

    this.logMd2Audit({
      userId: input.clinicianId,
      userRole: 'CLINICIAN',
      actionType: 'SUBMIT_DIVA_ASSESSMENT',
      resourceType: 'ASSESSMENT',
      resourceId: String(assessment.assessmentId),
      outcome: 'SUCCESS',
      denialReason: scored.diagnosisOutcome,
    });

    return assessment;
  }

  public issuePrescription(input: {
    patientId: number;
    clinicianId: string;
    medicationName: string;
    doseMg: string;
    titrationWeek: number;
    systemUsed: 'EMPA' | 'CLEO';
    wetSignatureVerified: boolean;
    trustAovpnVerified: boolean;
    empaRefId?: string;
  }): PrescriptionRecord {
    if (input.systemUsed === 'EMPA' && (!input.wetSignatureVerified || !input.trustAovpnVerified)) {
      this.logMd2Audit({
        userId: input.clinicianId,
        userRole: 'CLINICIAN',
        actionType: 'EMPA_PRESCRIBE_BLOCKED',
        resourceType: 'PATIENT',
        resourceId: String(input.patientId),
        outcome: 'DENIED',
        denialReason: 'Trust AOVPN and Wet Signature required for EMPA',
      });
      throw new Error('EMPA prescribing requires Trust AOVPN and wet signature verification');
    }

    const rx: PrescriptionRecord = {
      prescriptionId: this.seq.prescription++,
      patientId: input.patientId,
      clinicianId: input.clinicianId,
      medicationName: input.medicationName,
      doseMg: input.doseMg,
      titrationWeek: input.titrationWeek,
      systemUsed: input.systemUsed,
      wetSignatureVerified: input.wetSignatureVerified,
      trustAovpnVerified: input.trustAovpnVerified,
      empaRefId: input.empaRefId ?? `EMPA-${Date.now().toString().slice(-6)}`,
      status: 'ISSUED',
      issuedAt: new Date().toISOString(),
    };
    this.prescriptions.push(rx);

    this.enqueueOutbox(
      'hbsuk-rio-writeback-queue',
      'RIO_HL7_PRESCRIPTION_NOTE',
      `RX-${rx.prescriptionId}`,
      `RIO-RX-${rx.prescriptionId}`,
      {
        patientId: input.patientId,
        prescriptionId: rx.prescriptionId,
        medicationName: rx.medicationName,
        doseMg: rx.doseMg,
        clinicianId: input.clinicianId,
      }
    );

    this.logMd2Audit({
      userId: input.clinicianId,
      userRole: 'CLINICIAN',
      actionType: 'ISSUE_PRESCRIPTION',
      resourceType: 'PRESCRIPTION',
      resourceId: String(rx.prescriptionId),
      outcome: 'SUCCESS',
      denialReason: `${rx.medicationName} ${rx.doseMg}`,
    });

    return rx;
  }

  public generateSharedCareAgreement(input: {
    patientId: number;
    clinicianId: string;
    stableMedication: string;
    stableDose: string;
  }): SharedCareAgreementRecord {
    const sca: SharedCareAgreementRecord = {
      scaId: this.seq.sca++,
      patientId: input.patientId,
      clinicianId: input.clinicianId,
      stableMedication: input.stableMedication,
      stableDose: input.stableDose,
      docmanStatus: 'QUEUED',
      escalatedRetainCare: false,
      generatedAt: new Date().toISOString(),
    };
    this.scas.push(sca);

    this.enqueueOutbox(
      'hbsuk-docman-dispatch-queue',
      'DOCMAN_SCA_DISPATCH',
      `SCA-${sca.scaId}`,
      `DOCMAN-SCA-${sca.scaId}`,
      {
        patientId: input.patientId,
        scaId: sca.scaId,
        stableMedication: input.stableMedication,
        stableDose: input.stableDose,
      }
    );

    this.enqueueOutbox(
      'hbsuk-rio-writeback-queue',
      'RIO_HL7_SCA_NOTE',
      `SCA-${sca.scaId}`,
      `RIO-SCA-${sca.scaId}`,
      {
        patientId: input.patientId,
        scaId: sca.scaId,
        clinicianId: input.clinicianId,
      }
    );

    this.logMd2Audit({
      userId: input.clinicianId,
      userRole: 'CLINICIAN',
      actionType: 'GENERATE_SCA',
      resourceType: 'SCA',
      resourceId: String(sca.scaId),
      outcome: 'SUCCESS',
    });

    return sca;
  }

  public recordGpScaResponse(scaId: number, accepted: boolean, actorId: string): SharedCareAgreementRecord {
    const sca = this.scas.find((s) => s.scaId === scaId);
    if (!sca) throw new Error(`SCA ${scaId} not found`);
    const patient = this.patients.find((p) => p.patientId === sca.patientId)!;

    sca.gpRespondedAt = new Date().toISOString();
    if (accepted) {
      sca.docmanStatus = 'GP_ACCEPTED';
      patient.currentPhase = 'ANNUAL_REVIEW_HANDOVER';
    } else {
      sca.docmanStatus = 'GP_REJECTED';
      sca.escalatedRetainCare = true;
    }
    patient.updatedAt = new Date().toISOString();

    this.logMd2Audit({
      userId: actorId,
      userRole: 'SPAR_ADMIN',
      actionType: 'GP_SCA_RESPONSE',
      resourceType: 'SCA',
      resourceId: String(scaId),
      outcome: 'SUCCESS',
      denialReason: accepted ? 'GP_ACCEPTED' : 'GP_REJECTED_ESCALATED_RETAIN',
    });

    return sca;
  }

  public completeAnnualReview(input: {
    patientId: number;
    clinicianId: string;
    reviewOutcome: AnnualReviewRecord['reviewOutcome'];
    clinicalSummary: string;
  }): AnnualReviewRecord {
    const patient = this.patients.find((p) => p.patientId === input.patientId);
    if (!patient) throw new Error(`Patient ${input.patientId} not found`);

    const review: AnnualReviewRecord = {
      annualReviewId: this.seq.annualReview++,
      patientId: input.patientId,
      clinicianId: input.clinicianId,
      reviewOutcome: input.reviewOutcome,
      clinicalSummary: input.clinicalSummary,
      docmanSent: true,
      rioSynced: true,
      reviewedAt: new Date().toISOString(),
    };
    this.annualReviews.push(review);

    if (input.reviewOutcome === 'RE_TITRATION_REQUIRED') {
      patient.currentPhase = 'MEDICAL_TITRATION';
    } else if (input.reviewOutcome === 'GP_HANDOVER_COMPLETE') {
      patient.currentPhase = 'GP_HANDOVER_COMPLETE';
    }
    patient.updatedAt = new Date().toISOString();

    this.enqueueOutbox(
      'hbsuk-docman-dispatch-queue',
      'DOCMAN_ANNUAL_REVIEW',
      `ANN-${review.annualReviewId}`,
      `DOCMAN-ANN-${review.annualReviewId}`,
      { patientId: input.patientId, annualReviewId: review.annualReviewId, outcome: input.reviewOutcome }
    );

    this.enqueueOutbox(
      'hbsuk-rio-writeback-queue',
      'RIO_HL7_ANNUAL_REVIEW',
      `ANN-${review.annualReviewId}`,
      `RIO-ANN-${review.annualReviewId}`,
      { patientId: input.patientId, annualReviewId: review.annualReviewId, clinicianId: input.clinicianId }
    );

    this.logMd2Audit({
      userId: input.clinicianId,
      userRole: 'CLINICIAN',
      actionType: 'COMPLETE_ANNUAL_REVIEW',
      resourceType: 'ANNUAL_REVIEW',
      resourceId: String(review.annualReviewId),
      outcome: 'SUCCESS',
      denialReason: input.reviewOutcome,
    });

    return review;
  }

  public getDashboardStats(): PathwayDashboardStat[] {
    const map = new Map<string, { count: number; nonCompliant: number }>();
    for (const p of this.patients.filter((pt) => !pt.optedOut)) {
      const entry = map.get(p.currentPhase) ?? { count: 0, nonCompliant: 0 };
      entry.count += 1;
      const hasLockedAppt = this.appointments.some(
        (a) => a.patientId === p.patientId && a.status === 'NON_COMPLIANT_LOCKED'
      );
      if (hasLockedAppt) entry.nonCompliant += 1;
      map.set(p.currentPhase, entry);
    }
    const now = new Date().toISOString();
    return Array.from(map.entries()).map(([phaseName, data]) => ({
      phaseName,
      patientCount: data.count,
      nonCompliantCount: data.nonCompliant,
      lastRefreshedAt: now,
    }));
  }

  private seedInitialData(): void {
    // Patient 1: Onboarding & Vitals Gate (Patient BAARS done, Observer pending)
    const p1 = this.ingestReferral({
      nhsNumber: '9434765919',
      rioPatientId: 'RIO-SWL-88412',
      firstName: 'Oliver',
      lastName: 'Bennett',
      dateOfBirth: '1994-05-14',
      email: 'oliver.bennett@example.nhs.uk',
      mobilePhone: '+447700900123',
      gpPracticeOds: 'H85012',
      gpPracticeName: 'Wandsworth Medical Centre',
      icbRegion: 'SWL',
      sourceSystem: 'SPAR_ERS',
      externalRefId: 'ERS-2026-00912',
      priorityBand: 'ROUTINE',
      actorId: 'spar.admin@swlstg.nhs.uk',
    });
    this.sparValidateReferral(
      p1.referral.referralId,
      'ACCEPTED',
      'SWL Wandsworth adult cohort verified',
      'spar.admin@swlstg.nhs.uk'
    );
    this.submitQuestionnaire({
      patientId: p1.patient.patientId,
      formType: 'BAARS_IV_SELF',
      respondentRole: 'PATIENT',
      responses: { inattention: 22, hyperactivity: 18, impulsivity: 14, sluggishCognitiveTempo: 16 },
      observerName: 'Claire Bennett',
      observerEmail: 'claire.bennett@example.com',
      actorId: 'nhs.9434765919',
    });

    // Patient 2: Vitals Gate Cleared -> Ready for Assessment Consultation
    const p2 = this.ingestReferral({
      nhsNumber: '9876543210',
      rioPatientId: 'RIO-SWL-88419',
      firstName: 'Amelia',
      lastName: 'Patel',
      dateOfBirth: '1991-11-02',
      email: 'amelia.patel@example.nhs.uk',
      mobilePhone: '+447700900456',
      gpPracticeOds: 'H85044',
      gpPracticeName: 'Balham Park Surgery',
      icbRegion: 'SWL',
      sourceSystem: 'SWL_RIO',
      externalRefId: 'RIO-REF-2026-0044',
      priorityBand: 'HOT_LIST',
      actorId: 'spar.admin@swlstg.nhs.uk',
    });
    this.sparValidateReferral(
      p2.referral.referralId,
      'ACCEPTED',
      'Accepted via SWL RIO sync',
      'spar.admin@swlstg.nhs.uk'
    );
    const q2 = this.submitQuestionnaire({
      patientId: p2.patient.patientId,
      formType: 'BAARS_IV_SELF',
      respondentRole: 'PATIENT',
      responses: { inattention: 28, hyperactivity: 21, impulsivity: 16, sluggishCognitiveTempo: 19 },
      observerName: 'Raj Patel',
      observerEmail: 'raj.patel@example.com',
      actorId: 'nhs.9876543210',
    });
    if (q2.observerToken) {
      this.completeObserverForm({
        observerToken: q2.observerToken,
        responses: { childhoodSymptomsObserved: true, adultImpairmentScore: 24 },
        totalScore: 24,
        subscales: { childhood: 14, current: 10 },
      });
    }
    this.recordVitals({
      patientId: p2.patient.patientId,
      contextStage: 'ONBOARDING_GATE',
      bpSystolic: 118,
      bpDiastolic: 76,
      heartRateBpm: 72,
      weightKg: 64.5,
      heightCm: 165,
      ecgRequired: false,
      ecgCleared: true,
      actorId: 'nhs.9876543210',
      actorRole: 'PATIENT',
    });
    this.recordClinicalTriage({
      patientId: p2.patient.patientId,
      clinicianId: 'dr.sarah.evans@swlstg.nhs.uk',
      gpConnectSummary: {
        medications: ['Sertraline 50mg OD'],
        cardiacHistory: [],
        allergies: ['Penicillin'],
      },
      riskLevel: 'LOW',
      gatewayOutcome: 'DIAGNOSTIC_ASSESSMENT',
      clinicalNotes: 'No cardiac red flags in GP Connect. Proceed to DIVA-5 assessment.',
    });

    // Patient 3: Pending SPAR Admin Triage
    this.ingestReferral({
      nhsNumber: '9123456789',
      rioPatientId: 'RIO-SWL-88501',
      firstName: 'Liam',
      lastName: 'OConnor',
      dateOfBirth: '1988-08-21',
      email: 'liam.oconnor@example.nhs.uk',
      mobilePhone: '+447700900789',
      gpPracticeOds: 'H85099',
      gpPracticeName: 'Tooting Bec Surgery',
      icbRegion: 'WANDSWORTH',
      sourceSystem: 'SPAR_ERS',
      externalRefId: 'ERS-2026-01045',
      priorityBand: 'URGENT',
      actorId: 'spar.admin@swlstg.nhs.uk',
    });
  }
}
