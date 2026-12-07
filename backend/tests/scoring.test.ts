import { describe, expect, it } from 'vitest';
import { evaluateDivaAssessment, scoreBaarsIv } from '../src/domain/scoring';

describe('BAARS-IV and DIVA-2/DIVA-5 Scoring Engines', () => {
  it('computes BAARS-IV domain scores and threshold flags', () => {
    const res = scoreBaarsIv({
      inattention: 24,
      hyperactivity: 19,
      impulsivity: 15,
      sluggishCognitiveTempo: 12,
    });
    expect(res.adhdTotal).toBe(58);
    expect(res.totalScore).toBe(70);
    expect(res.symptomThresholdFlag).toBe(true);
  });

  it('evaluates DIVA-5 and DIVA-2 diagnostic thresholds with ICD-11 codes', () => {
    const combined = evaluateDivaAssessment({
      divaVersion: 'DIVA-5',
      childhoodInattentive: 6,
      childhoodHyperImp: 5,
      adultInattentive: 7,
      adultHyperImp: 6,
      impairmentConfirmed: true,
    });
    expect(combined.diagnosisOutcome).toBe('ADHD_COMBINED');
    expect(combined.icd11Code).toBe('6A05.2');

    const diva2Inatt = evaluateDivaAssessment({
      divaVersion: 'DIVA-2',
      childhoodInattentive: 6,
      childhoodHyperImp: 4,
      adultInattentive: 6,
      adultHyperImp: 5,
      impairmentConfirmed: true,
    });
    expect(diva2Inatt.diagnosisOutcome).toBe('ADHD_INATTENTIVE');
    expect(diva2Inatt.icd11Code).toBe('6A05.0');
  });
});
