import { describe, expect, it } from 'vitest';
import { evaluateNiceNg87Vitals, evaluateVitalsGate } from '../src/domain/vitalsGate';
import { QuestionnaireRecord, VitalsRecord } from '../src/domain/types';

describe('NICE NG87 Vitals & Vitals Gate Interlock', () => {
  it('flags clinical alerts according to NICE NG87 BP/HR thresholds', () => {
    expect(evaluateNiceNg87Vitals(118, 74, 70)).toBe('NORMAL');
    expect(evaluateNiceNg87Vitals(132, 82, 85)).toBe('BORDERLINE');
    expect(evaluateNiceNg87Vitals(142, 92, 104)).toBe('CLINICAL_ALERT');
  });

  it('blocks Vitals Gate until patient BAARS-IV, pending observer, and 30-day vitals complete', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const questionnaires: QuestionnaireRecord[] = [
      {
        questionnaireId: 1,
        patientId: 100,
        formType: 'BAARS_IV_SELF',
        respondentRole: 'PATIENT',
        responses: {},
        totalScore: 60,
        subscales: {},
        status: 'COMPLETED',
        createdAt: now.toISOString(),
      },
      {
        questionnaireId: 2,
        patientId: 100,
        formType: 'BAARS_IV_OBSERVER',
        respondentRole: 'OBSERVER',
        observerToken: 'TOK123',
        responses: {},
        totalScore: 0,
        subscales: {},
        status: 'PENDING',
        createdAt: now.toISOString(),
      },
    ];

    const staleVitals: VitalsRecord[] = [
      {
        vitalsId: 1,
        patientId: 100,
        contextStage: 'ONBOARDING_GATE',
        bpSystolic: 120,
        bpDiastolic: 78,
        heartRateBpm: 72,
        weightKg: 70,
        ecgRequired: false,
        ecgCleared: true,
        niceNg87Flag: 'NORMAL',
        recordedBy: 'patient',
        recordedAt: '2026-10-01T12:00:00Z',
      },
    ];

    const blocked = evaluateVitalsGate(100, questionnaires, staleVitals, now);
    expect(blocked.gateCleared).toBe(false);
    expect(blocked.blockingReasons).toContain('Nominated Observer questionnaire incomplete');
    expect(blocked.blockingReasons).toContain('Vitals not recorded within last 30 days');

    questionnaires[1].status = 'COMPLETED';
    staleVitals[0].recordedAt = '2026-11-25T12:00:00Z';

    const cleared = evaluateVitalsGate(100, questionnaires, staleVitals, now);
    expect(cleared.gateCleared).toBe(true);
    expect(cleared.blockingReasons).toHaveLength(0);
  });
});
