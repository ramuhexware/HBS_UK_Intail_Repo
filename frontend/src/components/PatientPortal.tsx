import React, { useState } from 'react';
import { api, SessionConfig } from '../api/client';
import { PatientDetailBundle } from '../types/pathway';

interface Props {
  session: SessionConfig;
  detail: PatientDetailBundle | null;
  schedulingMaster: 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
  onRefresh: () => void;
  onMessage: (type: 'success' | 'error', text: string) => void;
}

export const PatientPortal: React.FC<Props> = ({
  session,
  detail,
  schedulingMaster,
  onRefresh,
  onMessage,
}) => {
  const [inattention, setInattention] = useState(21);
  const [hyperactivity, setHyperactivity] = useState(17);
  const [impulsivity, setImpulsivity] = useState(14);
  const [observerName, setObserverName] = useState('');
  const [observerEmail, setObserverEmail] = useState('');

  const [bpSystolic, setBpSystolic] = useState(120);
  const [bpDiastolic, setBpDiastolic] = useState(78);
  const [heartRateBpm, setHeartRateBpm] = useState(74);
  const [weightKg, setWeightKg] = useState(72);

  const [obsTokenInput, setObsTokenInput] = useState('');
  const [obsScore, setObsScore] = useState(22);

  const [apptModality, setApptModality] = useState<'ONLINE_TWILIO' | 'IN_PERSON'>('ONLINE_TWILIO');

  if (!detail) {
    return <div className="card">Select a patient from the top bar to preview their NHS Patient Portal.</div>;
  }

  const { patient, vitalsGate, questionnaires, vitals, appointments } = detail;
  const pendingObserver = questionnaires.find(
    (q) => q.formType === 'BAARS_IV_OBSERVER' && q.status === 'PENDING'
  );

  const submitBaars = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.submitQuestionnaire(session, patient.patientId, {
        formType: 'BAARS_IV_SELF',
        respondentRole: 'PATIENT',
        responses: { inattention, hyperactivity, impulsivity, sluggishCognitiveTempo: 15 },
        observerName: observerName || undefined,
        observerEmail: observerEmail || undefined,
      });
      onMessage('success', 'BAARS-IV self-report saved and Observer SQS invitation queued.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Failed to submit BAARS-IV');
    }
  };

  const submitVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.recordVitals(session, patient.patientId, {
        contextStage: 'ONBOARDING_GATE',
        bpSystolic,
        bpDiastolic,
        heartRateBpm,
        weightKg,
      });
      onMessage('success', 'Physical vitals recorded and NICE NG87 check evaluated.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Failed to record vitals');
    }
  };

  const submitObserver = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = obsTokenInput || pendingObserver?.observerToken;
    if (!token) {
      onMessage('error', 'No observer invite token available');
      return;
    }
    try {
      await api.completeObserverForm(session, token, {
        responses: { childhoodSymptomsObserved: true, functionalImpairment: true },
        totalScore: obsScore,
        subscales: { childhood: Math.round(obsScore * 0.55), adult: Math.round(obsScore * 0.45) },
      });
      onMessage('success', 'Observer questionnaire completed. Vitals Gate re-evaluated.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Observer submission failed');
    }
  };

  const bookSelfAppointment = async () => {
    try {
      await api.scheduleAppointment(session, {
        patientId: patient.patientId,
        masterMode: schedulingMaster,
        modality: apptModality,
        clinicianId: 'dr.sarah.evans@swlstg.nhs.uk',
        clinicalPool: 'TRUST',
      });
      onMessage('success', 'Assessment appointment booked via HBSUK Booking Engine.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Booking failed');
    }
  };

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h2 style={{ marginBottom: '4px' }}>
              NHS Patient Portal — {patient.firstName} {patient.lastName}
            </h2>
            <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
              NHS Number: <strong>{patient.nhsNumber}</strong> | GP: {patient.gpPracticeName} ({patient.gpPracticeOds}) | Auth: <span className="badge badge-blue">NHS Logon (OIDC)</span>
            </div>
          </div>
          <div>
            {vitalsGate.gateCleared ? (
              <span className="badge badge-green">VITALS GATE CLEARED</span>
            ) : (
              <span className="badge badge-coral">VITALS GATE LOCKED</span>
            )}
          </div>
        </div>

        {!vitalsGate.gateCleared && (
          <div className="alert alert-warn" style={{ marginTop: '12px', marginBottom: 0 }}>
            <strong>Onboarding Gate Requirements Pending:</strong> {vitalsGate.blockingReasons.join(' • ')}
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Phase 2a: BAARS-IV Questionnaire & Observer Nomination</h3>
          <form onSubmit={submitBaars}>
            <div className="form-grid">
              <label className="field">
                Inattention Score (0-36)
                <input type="number" min={0} max={36} value={inattention} onChange={(e) => setInattention(Number(e.target.value))} />
              </label>
              <label className="field">
                Hyperactivity Score (0-27)
                <input type="number" min={0} max={27} value={hyperactivity} onChange={(e) => setHyperactivity(Number(e.target.value))} />
              </label>
              <label className="field">
                Impulsivity Score (0-24)
                <input type="number" min={0} max={24} value={impulsivity} onChange={(e) => setImpulsivity(Number(e.target.value))} />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                Observer Name (Optional)
                <input value={observerName} onChange={(e) => setObserverName(e.target.value)} placeholder="Parent / Partner / Sibling" />
              </label>
              <label className="field">
                Observer Email (Sends Tokenized Link)
                <input type="email" value={observerEmail} onChange={(e) => setObserverEmail(e.target.value)} placeholder="observer@example.com" />
              </label>
            </div>
            <button type="submit" className="btn btn-primary">
              Submit BAARS-IV Self-Report
            </button>
          </form>

          {pendingObserver && (
            <div className="alert alert-warn" style={{ marginTop: '14px' }}>
              <div><strong>Pending Observer Link:</strong> {pendingObserver.observerName} ({pendingObserver.observerEmail})</div>
              <div className="mono" style={{ marginTop: '4px' }}>Token: {pendingObserver.observerToken}</div>
              <form onSubmit={submitObserver} style={{ marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="number"
                  value={obsScore}
                  onChange={(e) => setObsScore(Number(e.target.value))}
                  style={{ width: '90px' }}
                  title="Observer Score"
                />
                <input
                  value={obsTokenInput || pendingObserver.observerToken || ''}
                  onChange={(e) => setObsTokenInput(e.target.value)}
                  placeholder="Observer Token"
                  style={{ flex: 1 }}
                />
                <button type="submit" className="btn btn-green">
                  Complete as Observer
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Phase 2b: Physical Vitals Upload (NICE NG87)</h3>
          <form onSubmit={submitVitals}>
            <div className="form-grid">
              <label className="field">
                Systolic BP (mmHg)
                <input type="number" value={bpSystolic} onChange={(e) => setBpSystolic(Number(e.target.value))} />
              </label>
              <label className="field">
                Diastolic BP (mmHg)
                <input type="number" value={bpDiastolic} onChange={(e) => setBpDiastolic(Number(e.target.value))} />
              </label>
              <label className="field">
                Heart Rate (bpm)
                <input type="number" value={heartRateBpm} onChange={(e) => setHeartRateBpm(Number(e.target.value))} />
              </label>
              <label className="field">
                Weight (kg)
                <input type="number" step="0.1" value={weightKg} onChange={(e) => setWeightKg(Number(e.target.value))} />
              </label>
            </div>
            <button type="submit" className="btn btn-primary">
              Record Vitals (30-Day Validity)
            </button>
          </form>

          {vitals.length > 0 && (
            <table style={{ marginTop: '12px' }}>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>BP</th>
                  <th>HR</th>
                  <th>Weight</th>
                  <th>NICE NG87</th>
                </tr>
              </thead>
              <tbody>
                {vitals.map((v) => (
                  <tr key={v.vitalsId}>
                    <td>{v.contextStage}</td>
                    <td>{v.bpSystolic}/{v.bpDiastolic}</td>
                    <td>{v.heartRateBpm} bpm</td>
                    <td>{v.weightKg} kg</td>
                    <td>
                      <span className={`badge ${v.niceNg87Flag === 'NORMAL' ? 'badge-green' : v.niceNg87Flag === 'BORDERLINE' ? 'badge-amber' : 'badge-coral'}`}>
                        {v.niceNg87Flag}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Appointments & Consultation Modality</h3>
          <p style={{ fontSize: '0.84rem', color: 'var(--slate-500)', marginTop: 0 }}>
            Active Scheduling Master: <strong>{schedulingMaster === 'OPTION_B_HBSUK' ? 'Option B (HBSUK Self-Book)' : 'Option A (SWL RIO Mastered)'}</strong>
          </p>
          {schedulingMaster === 'OPTION_B_HBSUK' && (
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '12px' }}>
              <select value={apptModality} onChange={(e) => setApptModality(e.target.value as 'ONLINE_TWILIO' | 'IN_PERSON')}>
                <option value="ONLINE_TWILIO">Online Video (Twilio)</option>
                <option value="IN_PERSON">In-Person (SWL Clinic)</option>
              </select>
              <button className="btn btn-green" onClick={bookSelfAppointment}>
                Book Assessment Slot
              </button>
            </div>
          )}
          {appointments.length === 0 ? (
            <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>No appointments scheduled yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Modality</th>
                  <th>Status</th>
                  <th>Twilio Room</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map((a) => (
                  <tr key={a.appointmentId}>
                    <td>#{a.appointmentId}</td>
                    <td>{a.modality}</td>
                    <td>
                      <span className={`badge ${a.status === 'NON_COMPLIANT_LOCKED' ? 'badge-coral' : 'badge-green'}`}>
                        {a.status}
                      </span>
                    </td>
                    <td className="mono">{a.twilioRoomSid ?? 'Clinic Room'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3>Waiting Well Resources (SWL Borough Guidance)</h3>
          <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.86rem', color: 'var(--slate-700)' }}>
            <li>NICE NG87 Adult ADHD Self-Help & Sleep Hygiene Toolkit</li>
            <li>Wandsworth & SWL Neurodevelopmental Support Directory</li>
            <li>Preparing your blood pressure & pulse check via GP / Home cuff</li>
            <li>SMS 2-Way Hot List Backfill Opt-in: <strong>Active</strong></li>
          </ul>
        </div>
      </div>
    </div>
  );
};
