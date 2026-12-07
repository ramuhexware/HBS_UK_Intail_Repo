import { NiceNg87Flag, QuestionnaireRecord, VitalsGateResult, VitalsRecord } from './types';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Evaluates NICE NG87 physical monitoring thresholds for BP and Heart Rate.
 */
export function evaluateNiceNg87Vitals(
  bpSystolic: number,
  bpDiastolic: number,
  heartRateBpm: number
): NiceNg87Flag {
  if (bpSystolic >= 140 || bpDiastolic >= 90 || heartRateBpm >= 100 || heartRateBpm <= 50) {
    return 'CLINICAL_ALERT';
  }
  if (bpSystolic >= 130 || bpDiastolic >= 85 || heartRateBpm >= 90) {
    return 'BORDERLINE';
  }
  return 'NORMAL';
}

/**
 * Enforces Section 6.2.3 Vitals Gate Interlock (FR-ADHD-020):
 * Patient cannot progress to assessment until:
 *  - Patient BAARS-IV questionnaire completed
 *  - Observer questionnaire completed (if nominated / pending)
 *  - Vitals recorded within last 30 days (and ECG cleared if required)
 */
export function evaluateVitalsGate(
  patientId: number,
  questionnaires: QuestionnaireRecord[],
  vitalsList: VitalsRecord[],
  now: Date = new Date()
): VitalsGateResult {
  const patientQuestDone = questionnaires.some(
    (q) => q.patientId === patientId && q.formType === 'BAARS_IV_SELF' && q.status === 'COMPLETED'
  );

  const observerForms = questionnaires.filter(
    (q) => q.patientId === patientId && q.formType === 'BAARS_IV_OBSERVER'
  );
  const observerPending = observerForms.some((q) => q.status === 'PENDING');
  const observerQuestionnaireDone =
    observerForms.length === 0 || observerForms.some((q) => q.status === 'COMPLETED');

  const cutoffMs = now.getTime() - THIRTY_DAYS_MS;
  const freshVitals = vitalsList
    .filter((v) => v.patientId === patientId && new Date(v.recordedAt).getTime() >= cutoffMs)
    .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());

  const vitalsFreshWithin30Days = freshVitals.length > 0;
  const latestVitals = freshVitals[0];
  const ecgClearedIfRequired = !latestVitals || !latestVitals.ecgRequired || latestVitals.ecgCleared;

  const blockingReasons: string[] = [];
  if (!patientQuestDone) {
    blockingReasons.push('Patient BAARS-IV questionnaire incomplete');
  }
  if (observerPending && !observerQuestionnaireDone) {
    blockingReasons.push('Nominated Observer questionnaire incomplete');
  }
  if (!vitalsFreshWithin30Days) {
    blockingReasons.push('Vitals not recorded within last 30 days');
  }
  if (!ecgClearedIfRequired) {
    blockingReasons.push('Cardiac ECG required before progression');
  }

  return {
    patientId,
    gateCleared: blockingReasons.length === 0,
    patientQuestionnaireDone: patientQuestDone,
    observerQuestionnaireDone: !observerPending && observerQuestionnaireDone,
    observerPending,
    vitalsFreshWithin30Days,
    ecgClearedIfRequired,
    blockingReasons,
  };
}
