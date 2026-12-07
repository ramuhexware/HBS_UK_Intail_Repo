import { DivaVersion } from './types';

export interface BaarsInput {
  inattention: number;
  hyperactivity: number;
  impulsivity: number;
  sluggishCognitiveTempo?: number;
}

export interface BaarsScoreResult {
  totalScore: number;
  adhdTotal: number;
  subscales: {
    inattention: number;
    hyperactivity: number;
    impulsivity: number;
    sluggishCognitiveTempo: number;
  };
  symptomThresholdFlag: boolean;
}

/**
 * Custom ADHD BAARS-IV scoring engine (FR-ADHD-021).
 * Evaluates domain totals for clinical triage prioritization.
 */
export function scoreBaarsIv(input: BaarsInput): BaarsScoreResult {
  const sct = input.sluggishCognitiveTempo ?? 0;
  const adhdTotal = input.inattention + input.hyperactivity + input.impulsivity;
  const totalScore = adhdTotal + sct;
  const symptomThresholdFlag = input.inattention >= 18 || adhdTotal >= 45;

  return {
    totalScore,
    adhdTotal,
    subscales: {
      inattention: input.inattention,
      hyperactivity: input.hyperactivity,
      impulsivity: input.impulsivity,
      sluggishCognitiveTempo: sct,
    },
    symptomThresholdFlag,
  };
}

export interface DivaInput {
  divaVersion: DivaVersion;
  childhoodInattentive: number;
  childhoodHyperImp: number;
  adultInattentive: number;
  adultHyperImp: number;
  impairmentConfirmed: boolean;
}

export interface DivaScoreResult {
  divaVersion: DivaVersion;
  diagnosisOutcome: 'ADHD_COMBINED' | 'ADHD_INATTENTIVE' | 'ADHD_HYPERACTIVE' | 'NO_ADHD_DIAGNOSIS';
  icd11Code: string;
}

/**
 * Evaluates DIVA-2 / DIVA-5 diagnostic criteria (FR-ADHD-036).
 * Adult DSM-5/DIVA-5 threshold: >= 5 of 9 symptoms in adulthood and childhood onset (>= 5 for DIVA-2/5 consistency).
 */
export function evaluateDivaAssessment(input: DivaInput): DivaScoreResult {
  const threshold = input.divaVersion === 'DIVA-2' ? 6 : 5;
  const inattentiveMet = input.adultInattentive >= threshold && input.childhoodInattentive >= threshold;
  const hyperMet = input.adultHyperImp >= threshold && input.childhoodHyperImp >= threshold;

  if (input.impairmentConfirmed && inattentiveMet && hyperMet) {
    return { divaVersion: input.divaVersion, diagnosisOutcome: 'ADHD_COMBINED', icd11Code: '6A05.2' };
  }
  if (input.impairmentConfirmed && inattentiveMet) {
    return { divaVersion: input.divaVersion, diagnosisOutcome: 'ADHD_INATTENTIVE', icd11Code: '6A05.0' };
  }
  if (input.impairmentConfirmed && hyperMet) {
    return { divaVersion: input.divaVersion, diagnosisOutcome: 'ADHD_HYPERACTIVE', icd11Code: '6A05.1' };
  }
  return { divaVersion: input.divaVersion, diagnosisOutcome: 'NO_ADHD_DIAGNOSIS', icd11Code: 'NONE' };
}
