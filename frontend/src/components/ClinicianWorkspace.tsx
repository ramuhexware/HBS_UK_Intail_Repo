import React, { useState } from 'react';
import { api, SessionConfig } from '../api/client';
import { PatientDetailBundle } from '../types/pathway';

interface Props {
  session: SessionConfig;
  detail: PatientDetailBundle | null;
  schedulingMaster: 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
  defaultDivaVersion: 'DIVA-2' | 'DIVA-5';
  onRefresh: () => void;
  onMessage: (type: 'success' | 'error', text: string) => void;
}

export const ClinicianWorkspace: React.FC<Props> = ({
  session,
  detail,
  schedulingMaster,
  defaultDivaVersion,
  onRefresh,
  onMessage,
}) => {
  const [riskLevel, setRiskLevel] = useState<'LOW' | 'MODERATE' | 'HIGH'>('LOW');
  const [gatewayOutcome, setGatewayOutcome] = useState<'DIAGNOSTIC_ASSESSMENT' | 'SUPPORTED_SELF_MANAGEMENT'>('DIAGNOSTIC_ASSESSMENT');
  const [triageNotes, setTriageNotes] = useState('GP Connect reviewed. Cleared for ADHD diagnostic assessment.');

  const [divaVersion, setDivaVersion] = useState<'DIVA-2' | 'DIVA-5'>(defaultDivaVersion);
  const [childInatt, setChildInatt] = useState(6);
  const [childHyper, setChildHyper] = useState(5);
  const [adultInatt, setAdultInatt] = useState(7);
  const [adultHyper, setAdultHyper] = useState(5);
  const [impairmentConfirmed, setImpairmentConfirmed] = useState(true);
  const [assessmentNotes, setAssessmentNotes] = useState('Meets criteria across childhood and adult domains.');

  const [medName, setMedName] = useState('Lisdexamfetamine (Elvanse)');
  const [doseMg, setDoseMg] = useState('30mg OD');
  const [titrationWeek, setTitrationWeek] = useState(1);
  const [wetSig, setWetSig] = useState(true);

  const [annualOutcome, setAnnualOutcome] = useState<'CONTINUE_SHARED_CARE' | 'GP_HANDOVER_COMPLETE' | 'RE_TITRATION_REQUIRED'>('GP_HANDOVER_COMPLETE');
  const [annualSummary, setAnnualSummary] = useState('Annual NICE NG87 review stable. BP/HR normal. Handing over to GP.');

  if (!detail) {
    return <div className="card">Select a patient to open the Clinician Workspace.</div>;
  }

  const { patient, vitalsGate, triages, appointments, assessments, prescriptions, scas, annualReviews } = detail;

  const submitTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.submitTriage(session, patient.patientId, {
        riskLevel,
        gatewayOutcome,
        clinicalNotes: triageNotes,
      });
      onMessage('success', 'Clinical Triage & GP Connect review recorded.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Triage failed');
    }
  };

  const bookRioOrHbsuk = async () => {
    try {
      await api.scheduleAppointment(session, {
        patientId: patient.patientId,
        masterMode: schedulingMaster,
        rioApptId: schedulingMaster === 'OPTION_A_RIO' ? `RIO-APPT-${Date.now().toString().slice(-5)}` : undefined,
        modality: 'ONLINE_TWILIO',
        clinicianId: session.userId,
        clinicalPool: 'TRUST',
      });
      onMessage('success', `Appointment scheduled under ${schedulingMaster}.`);
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Appointment scheduling failed');
    }
  };

  const submitDiva = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const latestAppt = appointments.find((a) => a.status === 'SCHEDULED');
      await api.submitDivaAssessment(session, patient.patientId, {
        appointmentId: latestAppt?.appointmentId,
        divaVersion,
        childhoodInattentive: childInatt,
        childhoodHyperImp: childHyper,
        adultInattentive: adultInatt,
        adultHyperImp: adultHyper,
        impairmentConfirmed,
        assessmentNotes,
      });
      onMessage('success', `${divaVersion} Assessment saved & HL7 write-back queued to SWL RIO via SQS.`);
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Assessment locked or failed');
    }
  };

  const prescribeEmpa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.issuePrescription(session, patient.patientId, {
        medicationName: medName,
        doseMg,
        titrationWeek,
        systemUsed: 'EMPA',
        wetSignatureVerified: wetSig,
        trustAovpnVerified: session.trustAovpn,
      });
      onMessage('success', 'EMPA prescription issued & RIO HL7 note queued.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Prescription blocked');
    }
  };

  const sendSca = async () => {
    try {
      await api.generateSca(session, patient.patientId, {
        stableMedication: medName,
        stableDose: doseMg,
      });
      onMessage('success', 'Shared Care Agreement (SCA) generated & queued for Docman + RIO.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'SCA generation failed');
    }
  };

  const handleGpSca = async (scaId: number, accepted: boolean) => {
    try {
      await api.recordGpScaResponse(session, scaId, accepted);
      onMessage('success', accepted ? 'GP accepted Shared Care Agreement.' : 'GP rejected SCA — Retained under ICB escalated funding.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Failed to update SCA');
    }
  };

  const submitAnnualReview = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.completeAnnualReview(session, patient.patientId, {
        reviewOutcome: annualOutcome,
        clinicalSummary: annualSummary,
      });
      onMessage('success', 'Annual Review completed & synced to RIO + Docman.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Annual review failed');
    }
  };

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 style={{ marginBottom: '4px' }}>
              Clinician Workspace — {patient.firstName} {patient.lastName} (Phase: {patient.currentPhase})
            </h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--slate-500)' }}>
              RIO EPR ID: <strong>{patient.rioPatientId}</strong> | Trust AOVPN: <span className={`badge ${session.trustAovpn ? 'badge-green' : 'badge-coral'}`}>{session.trustAovpn ? 'ACTIVE' : 'OFFLINE'}</span>
            </div>
          </div>
          <button className="btn btn-outline" onClick={bookRioOrHbsuk}>
            Sync / Schedule Appt ({schedulingMaster === 'OPTION_A_RIO' ? 'RIO Push' : 'HBSUK'})
          </button>
        </div>

        {!vitalsGate.gateCleared && (
          <div className="alert alert-error" style={{ marginTop: '12px', marginBottom: 0 }}>
            <strong>Clinician Check-in Locked (Vitals Gate):</strong> {vitalsGate.blockingReasons.join(' • ')}
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Phase 3: Clinical Triage & GP Connect (FHIR STU3)</h3>
          <form onSubmit={submitTriage}>
            <div className="form-grid">
              <label className="field">
                Risk Level
                <select value={riskLevel} onChange={(e) => setRiskLevel(e.target.value as 'LOW' | 'MODERATE' | 'HIGH')}>
                  <option value="LOW">LOW</option>
                  <option value="MODERATE">MODERATE</option>
                  <option value="HIGH">HIGH</option>
                </select>
              </label>
              <label className="field">
                Decision Gateway
                <select value={gatewayOutcome} onChange={(e) => setGatewayOutcome(e.target.value as 'DIAGNOSTIC_ASSESSMENT' | 'SUPPORTED_SELF_MANAGEMENT')}>
                  <option value="DIAGNOSTIC_ASSESSMENT">Diagnostic Assessment (MVP)</option>
                  <option value="SUPPORTED_SELF_MANAGEMENT">Supported Self-Management</option>
                </select>
              </label>
            </div>
            <label className="field" style={{ marginBottom: '10px' }}>
              Clinical Triage Notes
              <textarea rows={2} value={triageNotes} onChange={(e) => setTriageNotes(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary">
              Pull GP Connect & Record Triage
            </button>
          </form>

          {triages.length > 0 && triages[triages.length - 1].gpConnectSummary && (
            <div className="alert alert-success" style={{ marginTop: '12px', marginBottom: 0 }}>
              <div><strong>GP Connect Summary:</strong></div>
              <div>Meds: {triages[triages.length - 1].gpConnectSummary!.medications.join(', ')}</div>
              <div>Cardiac: {triages[triages.length - 1].gpConnectSummary!.cardiacHistory.join(', ')}</div>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Phase 4: Structured Assessment ({divaVersion}) & RIO Write-back</h3>
          <form onSubmit={submitDiva}>
            <div className="form-grid">
              <label className="field">
                DIVA Standard (C-002)
                <select value={divaVersion} onChange={(e) => setDivaVersion(e.target.value as 'DIVA-2' | 'DIVA-5')}>
                  <option value="DIVA-5">DIVA-5 (Prototype Default)</option>
                  <option value="DIVA-2">DIVA-2 (SWL Commissioning Spec)</option>
                </select>
              </label>
              <label className="field">
                Childhood Inattentive (0-9)
                <input type="number" min={0} max={9} value={childInatt} onChange={(e) => setChildInatt(Number(e.target.value))} />
              </label>
              <label className="field">
                Childhood Hyper/Imp (0-9)
                <input type="number" min={0} max={9} value={childHyper} onChange={(e) => setChildHyper(Number(e.target.value))} />
              </label>
              <label className="field">
                Adult Inattentive (0-9)
                <input type="number" min={0} max={9} value={adultInatt} onChange={(e) => setAdultInatt(Number(e.target.value))} />
              </label>
              <label className="field">
                Adult Hyper/Imp (0-9)
                <input type="number" min={0} max={9} value={adultHyper} onChange={(e) => setAdultHyper(Number(e.target.value))} />
              </label>
              <label className="field" style={{ justifyContent: 'flex-end' }}>
                <span>
                  <input type="checkbox" checked={impairmentConfirmed} onChange={(e) => setImpairmentConfirmed(e.target.checked)} /> Multi-setting Impairment
                </span>
              </label>
            </div>
            <label className="field" style={{ marginBottom: '10px' }}>
              Diagnostic Formulation
              <textarea rows={2} value={assessmentNotes} onChange={(e) => setAssessmentNotes(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary">
              Submit {divaVersion} & Queue RIO HL7
            </button>
          </form>

          {assessments.length > 0 && (
            <div style={{ marginTop: '10px', fontSize: '0.84rem' }}>
              Latest Diagnosis: <strong>{assessments[assessments.length - 1].diagnosisOutcome}</strong> ({assessments[assessments.length - 1].icd11Code}) — RIO Status:{' '}
              <span className="badge badge-green">{assessments[assessments.length - 1].rioWritebackStatus}</span>
            </div>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Phase 5: Medical Titration (EMPA Wet Signature) & SCA</h3>
          <form onSubmit={prescribeEmpa}>
            <div className="form-grid">
              <label className="field">
                Medication
                <input value={medName} onChange={(e) => setMedName(e.target.value)} />
              </label>
              <label className="field">
                Dose
                <input value={doseMg} onChange={(e) => setDoseMg(e.target.value)} />
              </label>
              <label className="field">
                Titration Week
                <input type="number" min={1} max={24} value={titrationWeek} onChange={(e) => setTitrationWeek(Number(e.target.value))} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '0.84rem' }}>
                <input type="checkbox" checked={wetSig} onChange={(e) => setWetSig(e.target.checked)} /> EMPA Wet Signature Verified
              </label>
              <button type="submit" className="btn btn-primary">
                Issue EMPA Prescription
              </button>
              <button type="button" className="btn btn-green" onClick={sendSca}>
                Generate SCA → Docman
              </button>
            </div>
          </form>

          {prescriptions.length > 0 && (
            <div style={{ fontSize: '0.82rem', marginBottom: '8px' }}>
              Prescriptions issued: {prescriptions.map((rx) => `${rx.medicationName} ${rx.doseMg} (${rx.empaRefId})`).join(' | ')}
            </div>
          )}

          {scas.map((s) => (
            <div key={s.scaId} className="alert alert-warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div>
                <strong>SCA #{s.scaId}</strong> ({s.stableMedication} {s.stableDose}) — Docman: <span className="badge badge-blue">{s.docmanStatus}</span>
                {s.escalatedRetainCare && <span className="badge badge-coral" style={{ marginLeft: '6px' }}>ICB Escalated Retain</span>}
              </div>
              {s.docmanStatus === 'DISPATCHED' && (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button className="btn btn-green" onClick={() => handleGpSca(s.scaId, true)}>GP Accept</button>
                  <button className="btn btn-danger" onClick={() => handleGpSca(s.scaId, false)}>GP Reject</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="card">
          <h3>Phase 6: Annual Review & GP Handover</h3>
          <form onSubmit={submitAnnualReview}>
            <div className="form-grid">
              <label className="field">
                Annual Review Outcome
                <select value={annualOutcome} onChange={(e) => setAnnualOutcome(e.target.value as 'CONTINUE_SHARED_CARE' | 'GP_HANDOVER_COMPLETE' | 'RE_TITRATION_REQUIRED')}>
                  <option value="GP_HANDOVER_COMPLETE">GP Handover Complete</option>
                  <option value="CONTINUE_SHARED_CARE">Continue Shared Care</option>
                  <option value="RE_TITRATION_REQUIRED">Re-Titration Required</option>
                </select>
              </label>
            </div>
            <label className="field" style={{ marginBottom: '10px' }}>
              Clinical Summary (Synced to RIO + Docman)
              <textarea rows={2} value={annualSummary} onChange={(e) => setAnnualSummary(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary">
              Complete Annual Review & Dispatch
            </button>
          </form>

          {annualReviews.length > 0 && (
            <div className="alert alert-success" style={{ marginTop: '10px', marginBottom: 0 }}>
              Latest Review: <strong>{annualReviews[annualReviews.length - 1].reviewOutcome}</strong> (Docman & RIO synced)
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
