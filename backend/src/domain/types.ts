export type PathwayPhase =
  | 'REFERRAL_INTAKE'
  | 'ONBOARDING_VITALS_GATE'
  | 'CLINICAL_TRIAGE'
  | 'ASSESSMENT_CONSULTATION'
  | 'MEDICAL_TITRATION'
  | 'ANNUAL_REVIEW_HANDOVER'
  | 'GP_HANDOVER_COMPLETE'
  | 'SUPPORTED_SELF_MANAGEMENT'
  | 'DISCHARGED_TO_GP';

export type UserRole =
  | 'NHS_PATIENT'
  | 'OBSERVER'
  | 'CLINICIAN'
  | 'SPAR_ADMIN'
  | 'CLINICAL_GOVERNANCE'
  | 'SYSTEM_ADMIN';

export type AuthProvider = 'NHS_LOGON' | 'TRUST_AD' | 'OBSERVER_TOKEN';

export interface AuthContext {
  userId: string;
  displayName: string;
  role: UserRole;
  provider: AuthProvider;
  patientId?: number;
  clinicalCompetencies?: string[];
  trustAovpnActive?: boolean;
  clientIp: string;
}

export type SchedulingMasterMode = 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
export type DivaVersion = 'DIVA-2' | 'DIVA-5';
export type NiceNg87Flag = 'NORMAL' | 'BORDERLINE' | 'CLINICAL_ALERT';

export interface PatientRecord {
  patientId: number;
  nhsNumber: string;
  rioPatientId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  email: string;
  mobilePhone: string;
  smsOptIn: boolean;
  gpPracticeOds: string;
  gpPracticeName: string;
  icbRegion: string;
  fundingModel: 'NHS_MODEL_A' | 'NHS_RTC';
  currentPhase: PathwayPhase;
  optedOut: boolean;
  optOutReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralRecord {
  referralId: number;
  patientId: number;
  sourceSystem: 'SPAR_ERS' | 'SWL_RIO' | 'MANUAL_ADMIN';
  externalRefId: string;
  referringGpOds: string;
  priorityBand: 'ROUTINE' | 'URGENT' | 'HOT_LIST';
  sparTriageStatus: 'PENDING_ADMIN' | 'ACCEPTED' | 'EXCLUDED' | 'OPTED_OUT';
  exclusionReason?: string;
  triagedBy?: string;
  triagedAt?: string;
  createdAt: string;
}

export interface QuestionnaireRecord {
  questionnaireId: number;
  patientId: number;
  formType: 'BAARS_IV_SELF' | 'BAARS_IV_OBSERVER' | 'PROMS' | 'PREMS';
  respondentRole: 'PATIENT' | 'OBSERVER' | 'ADMIN_PROXY';
  observerName?: string;
  observerEmail?: string;
  observerToken?: string;
  responses: Record<string, unknown>;
  totalScore: number;
  subscales: Record<string, number>;
  status: 'PENDING' | 'COMPLETED';
  completedAt?: string;
  createdAt: string;
}

export interface VitalsRecord {
  vitalsId: number;
  patientId: number;
  contextStage: 'ONBOARDING_GATE' | 'TITRATION' | 'ANNUAL_REVIEW';
  bpSystolic: number;
  bpDiastolic: number;
  heartRateBpm: number;
  weightKg: number;
  heightCm?: number;
  ecgRequired: boolean;
  ecgCleared: boolean;
  niceNg87Flag: NiceNg87Flag;
  recordedBy: string;
  recordedAt: string;
}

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

export interface ClinicalTriageRecord {
  triageId: number;
  patientId: number;
  clinicianId: string;
  gpConnectPulled: boolean;
  gpConnectSummary?: {
    medications: string[];
    cardiacHistory: string[];
    allergies: string[];
  };
  riskLevel: 'LOW' | 'MODERATE' | 'HIGH';
  gatewayOutcome: 'DIAGNOSTIC_ASSESSMENT' | 'SUPPORTED_SELF_MANAGEMENT' | 'REFER_OUT';
  clinicalNotes: string;
  decidedAt: string;
}

export interface AppointmentRecord {
  appointmentId: number;
  patientId: number;
  rioApptId?: string;
  masterMode: SchedulingMasterMode;
  modality: 'IN_PERSON' | 'ONLINE_TWILIO';
  twilioRoomSid?: string;
  clinicianId: string;
  clinicalPool: 'TRUST' | 'HYBRID' | 'ABCUK';
  scheduledAt: string;
  vitalsGateCompliant: boolean;
  status: 'SCHEDULED' | 'NON_COMPLIANT_LOCKED' | 'COMPLETED' | 'CANCELLED' | 'DNA_HOTLIST_FILL';
  createdAt: string;
}

export interface DivaAssessmentRecord {
  assessmentId: number;
  patientId: number;
  appointmentId?: number;
  clinicianId: string;
  divaVersion: DivaVersion;
  childhoodInattentive: number;
  childhoodHyperImp: number;
  adultInattentive: number;
  adultHyperImp: number;
  impairmentConfirmed: boolean;
  icd11Code: string;
  diagnosisOutcome: 'ADHD_COMBINED' | 'ADHD_INATTENTIVE' | 'ADHD_HYPERACTIVE' | 'NO_ADHD_DIAGNOSIS';
  assessmentNotes: string;
  rioWritebackStatus: 'QUEUED' | 'SENT_HL7' | 'CONFIRMED' | 'FAILED';
  rioHl7MsgId?: string;
  rioHl7Payload?: string;
  assessedAt: string;
}

export interface PrescriptionRecord {
  prescriptionId: number;
  patientId: number;
  clinicianId: string;
  medicationName: string;
  doseMg: string;
  titrationWeek: number;
  systemUsed: 'EMPA' | 'CLEO';
  wetSignatureVerified: boolean;
  trustAovpnVerified: boolean;
  empaRefId: string;
  status: 'ISSUED' | 'DISPENSED' | 'CANCELLED';
  issuedAt: string;
}

export interface SharedCareAgreementRecord {
  scaId: number;
  patientId: number;
  clinicianId: string;
  stableMedication: string;
  stableDose: string;
  docmanStatus: 'QUEUED' | 'DISPATCHED' | 'GP_ACCEPTED' | 'GP_REJECTED' | 'FAILED';
  docmanDocId?: string;
  escalatedRetainCare: boolean;
  generatedAt: string;
  gpRespondedAt?: string;
}

export interface AnnualReviewRecord {
  annualReviewId: number;
  patientId: number;
  clinicianId: string;
  reviewOutcome: 'CONTINUE_SHARED_CARE' | 'GP_HANDOVER_COMPLETE' | 'RE_TITRATION_REQUIRED';
  clinicalSummary: string;
  docmanSent: boolean;
  rioSynced: boolean;
  reviewedAt: string;
}

export interface Md2AuditRecord {
  auditId: number;
  eventTimestamp: string;
  userId: string;
  userRole: string;
  actionType: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  denialReason?: string;
  clientIp: string;
  prevRecordHash: string;
  recordHash: string;
}

export type SqsQueueName =
  | 'hbsuk-referral-ingest-queue'
  | 'hbsuk-rio-writeback-queue'
  | 'hbsuk-docman-dispatch-queue'
  | 'hbsuk-notifications-queue';

export interface OutboxEvent {
  eventId: number;
  queueName: SqsQueueName;
  eventType: string;
  correlationId: string;
  deduplicationId: string;
  payload: Record<string, unknown>;
  publishStatus: 'PENDING' | 'PUBLISHED' | 'DEAD_LETTER';
  retryCount: number;
  createdAt: string;
  publishedAt?: string;
}
