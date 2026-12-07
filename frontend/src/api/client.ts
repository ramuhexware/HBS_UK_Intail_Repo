import { PatientDetailBundle, PatientSummary, TelemetryResponse, UserRole } from '../types/pathway';

export interface SessionConfig {
  role: UserRole;
  userId: string;
  trustAovpn: boolean;
}

async function apiFetch<T>(
  path: string,
  session: SessionConfig,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'x-hbsuk-role': session.role,
      'x-hbsuk-user-id': session.userId,
      'x-hbsuk-aovpn': String(session.trustAovpn),
      ...(init?.headers ?? {}),
    },
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed with status ${res.status}`);
  }
  return data as T;
}

export const api = {
  getHealth: (s: SessionConfig) =>
    apiFetch<{
      status: string;
      ordsMode: string;
      sqsMode: string;
      schedulingMaster: 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
      defaultDivaVersion: 'DIVA-2' | 'DIVA-5';
    }>('/api/health', s),

  updateConfig: (
    s: SessionConfig,
    body: { schedulingMaster?: string; defaultDivaVersion?: string }
  ) => apiFetch('/api/config', s, { method: 'POST', body: JSON.stringify(body) }),

  getPatients: (s: SessionConfig) =>
    apiFetch<{ patients: PatientSummary[] }>('/api/patients', s),

  getPatientDetail: (s: SessionConfig, patientId: number) =>
    apiFetch<PatientDetailBundle>(`/api/patients/${patientId}`, s),

  getReferrals: (s: SessionConfig) =>
    apiFetch<{ referrals: Array<Record<string, unknown>> }>('/api/referrals', s),

  ingestReferral: (s: SessionConfig, body: Record<string, unknown>) =>
    apiFetch('/api/referrals', s, { method: 'POST', body: JSON.stringify(body) }),

  validateReferral: (
    s: SessionConfig,
    referralId: number,
    decision: 'ACCEPTED' | 'EXCLUDED' | 'OPTED_OUT',
    reason: string
  ) =>
    apiFetch(`/api/referrals/${referralId}/validate`, s, {
      method: 'POST',
      body: JSON.stringify({ decision, reason }),
    }),

  submitQuestionnaire: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/questionnaires`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  completeObserverForm: (s: SessionConfig, token: string, body: Record<string, unknown>) =>
    apiFetch(`/api/observer/${token}`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  recordVitals: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/vitals`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  submitTriage: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/triage`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  scheduleAppointment: (s: SessionConfig, body: Record<string, unknown>) =>
    apiFetch('/api/appointments', s, { method: 'POST', body: JSON.stringify(body) }),

  submitDivaAssessment: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/assessments`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  issuePrescription: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/prescriptions`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  generateSca: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/sca`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  recordGpScaResponse: (s: SessionConfig, scaId: number, accepted: boolean) =>
    apiFetch(`/api/sca/${scaId}/gp-response`, s, {
      method: 'POST',
      body: JSON.stringify({ accepted }),
    }),

  completeAnnualReview: (s: SessionConfig, patientId: number, body: Record<string, unknown>) =>
    apiFetch(`/api/patients/${patientId}/annual-reviews`, s, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getTelemetry: (s: SessionConfig) => apiFetch<TelemetryResponse>('/api/ops/telemetry', s),

  drainSqs: (s: SessionConfig) =>
    apiFetch('/api/ops/sqs/drain', s, { method: 'POST' }),
};
