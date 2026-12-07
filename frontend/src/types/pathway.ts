export type UserRole =
  | 'NHS_PATIENT'
  | 'OBSERVER'
  | 'CLINICIAN'
  | 'SPAR_ADMIN'
  | 'CLINICAL_GOVERNANCE'
  | 'SYSTEM_ADMIN';

export interface VitalsGateResult {
  patientId: number;
  gateCleared: boolean;
  patientQuestionnaireDone: boolean;
  observerQuestionnaireDone: boolean;
  observerPending: boolean;
  vitalsFreshWithin30Days: boolean;
  ecgClearedIfRequired: boolean;
  blockingReasons: string[];
}

export interface PatientSummary {
  patientId: number;
  nhsNumber: string;
  rioPatientId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  email: string;
  mobilePhone: string;
  gpPracticeOds: string;
  gpPracticeName: string;
  icbRegion: string;
  currentPhase: string;
  optedOut: boolean;
  optOutReason?: string;
  vitalsGate: VitalsGateResult;
}

export interface PatientDetailBundle {
  patient: PatientSummary;
  referrals: Array<{
    referralId: number;
    sourceSystem: string;
    externalRefId: string;
    priorityBand: string;
    sparTriageStatus: string;
    exclusionReason?: string;
  }>;
  questionnaires: Array<{
    questionnaireId: number;
    formType: string;
    respondentRole: string;
    observerName?: string;
    observerEmail?: string;
    observerToken?: string;
    totalScore: number;
    status: 'PENDING' | 'COMPLETED';
  }>;
  vitals: Array<{
    vitalsId: number;
    contextStage: string;
    bpSystolic: number;
    bpDiastolic: number;
    heartRateBpm: number;
    weightKg: number;
    niceNg87Flag: string;
    recordedAt: string;
  }>;
  vitalsGate: VitalsGateResult;
  triages: Array<{
    triageId: number;
    riskLevel: string;
    gatewayOutcome: string;
    clinicalNotes: string;
    gpConnectSummary?: {
      medications: string[];
      cardiacHistory: string[];
      allergies: string[];
    };
  }>;
  appointments: Array<{
    appointmentId: number;
    masterMode: string;
    modality: string;
    twilioRoomSid?: string;
    scheduledAt: string;
    vitalsGateCompliant: boolean;
    status: string;
  }>;
  assessments: Array<{
    assessmentId: number;
    divaVersion: string;
    icd11Code: string;
    diagnosisOutcome: string;
    rioWritebackStatus: string;
    rioHl7MsgId?: string;
    rioHl7Payload?: string;
  }>;
  prescriptions: Array<{
    prescriptionId: number;
    medicationName: string;
    doseMg: string;
    titrationWeek: number;
    systemUsed: string;
    wetSignatureVerified: boolean;
    trustAovpnVerified: boolean;
    empaRefId: string;
  }>;
  scas: Array<{
    scaId: number;
    stableMedication: string;
    stableDose: string;
    docmanStatus: string;
    docmanDocId?: string;
    escalatedRetainCare: boolean;
  }>;
  annualReviews: Array<{
    annualReviewId: number;
    reviewOutcome: string;
    clinicalSummary: string;
    docmanSent: boolean;
    rioSynced: boolean;
  }>;
}

export interface TelemetryResponse {
  dashboardStats: Array<{
    phaseName: string;
    patientCount: number;
    nonCompliantCount: number;
  }>;
  sqsQueues: Array<{
    queueName: string;
    availableMessages: number;
    deadLetterMessages: number;
    processedCount: number;
  }>;
  outboxEvents: Array<{
    eventId: number;
    queueName: string;
    eventType: string;
    correlationId: string;
    publishStatus: string;
    createdAt: string;
  }>;
  rioTransmissions: Array<{
    rioMessageId: string;
    correlationId: string;
    hl7Payload: string;
    status: string;
    transmittedAt: string;
  }>;
  docmanDispatches: Array<{
    docmanDocId: string;
    patientId: number;
    gpPracticeOds: string;
    documentType: string;
    dispatchedAt: string;
  }>;
  notifications: Array<{
    deliveryId: string;
    channel: string;
    recipient: string;
    eventType: string;
    summary: string;
    sentAt: string;
  }>;
  auditLogs: Array<{
    auditId: number;
    eventTimestamp: string;
    userId: string;
    userRole: string;
    actionType: string;
    resourceType: string;
    resourceId?: string;
    outcome: string;
    recordHash: string;
  }>;
}
