import React, { useState } from 'react';
import { api, SessionConfig } from '../api/client';

interface Props {
  session: SessionConfig;
  referrals: Array<Record<string, unknown>>;
  schedulingMaster: 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
  defaultDivaVersion: 'DIVA-2' | 'DIVA-5';
  onRefresh: () => void;
  onMessage: (type: 'success' | 'error', text: string) => void;
}

export const AdminDashboard: React.FC<Props> = ({
  session,
  referrals,
  schedulingMaster,
  defaultDivaVersion,
  onRefresh,
  onMessage,
}) => {
  const [firstName, setFirstName] = useState('Charlotte');
  const [lastName, setLastName] = useState('Hughes');
  const [nhsNumber, setNhsNumber] = useState('9445566778');
  const [dob, setDob] = useState('1993-03-19');
  const [icbRegion, setIcbRegion] = useState('SWL');
  const [sourceSystem, setSourceSystem] = useState<'SPAR_ERS' | 'SWL_RIO'>('SPAR_ERS');
  const [priorityBand, setPriorityBand] = useState<'ROUTINE' | 'URGENT' | 'HOT_LIST'>('ROUTINE');

  const createReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.ingestReferral(session, {
        nhsNumber,
        firstName,
        lastName,
        dateOfBirth: dob,
        email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.nhs.uk`,
        mobilePhone: '+447700900888',
        gpPracticeOds: 'H85012',
        gpPracticeName: 'Wandsworth Medical Centre',
        icbRegion,
        sourceSystem,
        externalRefId: `${sourceSystem}-${Date.now().toString().slice(-6)}`,
        priorityBand,
      });
      onMessage('success', 'Referral ingested via HBSUK API & Welcome SMS queued to AWS SQS.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Referral ingestion failed');
    }
  };

  const validateRef = async (
    referralId: number,
    decision: 'ACCEPTED' | 'EXCLUDED' | 'OPTED_OUT'
  ) => {
    try {
      await api.validateReferral(
        session,
        referralId,
        decision,
        decision === 'ACCEPTED' ? 'SPAR administrative & regional validation passed' : 'Excluded at SPAR triage'
      );
      onMessage('success', `Referral #${referralId} marked ${decision}.`);
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Validation failed');
    }
  };

  const updateDecisionConfig = async (nextMaster: string, nextDiva: string) => {
    try {
      await api.updateConfig(session, {
        schedulingMaster: nextMaster,
        defaultDivaVersion: nextDiva,
      });
      onMessage('success', 'Model A architectural decision flags updated.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Config update failed');
    }
  };

  return (
    <div>
      <div className="card">
        <h3>Open Architectural Decisions (Section 8.1 Controls)</h3>
        <div className="form-grid">
          <label className="field">
            C-001: Appointment Scheduling Master
            <select
              value={schedulingMaster}
              onChange={(e) => updateDecisionConfig(e.target.value, defaultDivaVersion)}
            >
              <option value="OPTION_B_HBSUK">Option B: HBSUK Mastered (NHS App Aligned)</option>
              <option value="OPTION_A_RIO">Option A: SWL RIO Mastered (Non-compliant lock)</option>
            </select>
          </label>
          <label className="field">
            C-002: DIVA Clinical Specification
            <select
              value={defaultDivaVersion}
              onChange={(e) => updateDecisionConfig(schedulingMaster, e.target.value)}
            >
              <option value="DIVA-5">DIVA-5 (ICB Variation Default)</option>
              <option value="DIVA-2">DIVA-2 (SWL Commissioning Spec)</option>
            </select>
          </label>
        </div>
      </div>

      <div className="card">
        <h3>Phase 1: Ingest New NHS Referral (SPAR / e-RS or SWL RIO EPR)</h3>
        <form onSubmit={createReferral}>
          <div className="form-grid">
            <label className="field">
              First Name
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
            </label>
            <label className="field">
              Last Name
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
            </label>
            <label className="field">
              NHS Number (10 digits)
              <input value={nhsNumber} onChange={(e) => setNhsNumber(e.target.value)} required />
            </label>
            <label className="field">
              Date of Birth (18+ Check)
              <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} required />
            </label>
            <label className="field">
              GP ICB Region
              <select value={icbRegion} onChange={(e) => setIcbRegion(e.target.value)}>
                <option value="SWL">SWL (South West London)</option>
                <option value="WANDSWORTH">WANDSWORTH</option>
                <option value="OUT_OF_AREA">OUT_OF_AREA (Triggers Opt-Out)</option>
              </select>
            </label>
            <label className="field">
              Source System
              <select value={sourceSystem} onChange={(e) => setSourceSystem(e.target.value as 'SPAR_ERS' | 'SWL_RIO')}>
                <option value="SPAR_ERS">SPAR / e-RS</option>
                <option value="SWL_RIO">SWL RIO EPR</option>
              </select>
            </label>
            <label className="field">
              Priority / Hot List
              <select value={priorityBand} onChange={(e) => setPriorityBand(e.target.value as 'ROUTINE' | 'URGENT' | 'HOT_LIST')}>
                <option value="ROUTINE">ROUTINE</option>
                <option value="URGENT">URGENT</option>
                <option value="HOT_LIST">HOT_LIST (SMS Backfill)</option>
              </select>
            </label>
          </div>
          <button type="submit" className="btn btn-primary">
            Ingest Referral into Oracle + SQS
          </button>
        </form>
      </div>

      <div className="card">
        <h3>SPAR Triage & Waiting List Queue</h3>
        <table>
          <thead>
            <tr>
              <th>Ref ID</th>
              <th>Patient</th>
              <th>NHS No.</th>
              <th>Source</th>
              <th>Priority</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {referrals.map((r) => {
              const p = r.patient as Record<string, unknown> | undefined;
              const status = String(r.sparTriageStatus);
              return (
                <tr key={String(r.referralId)}>
                  <td className="mono">{String(r.externalRefId)}</td>
                  <td>{p ? `${p.firstName} ${p.lastName}` : '-'}</td>
                  <td className="mono">{p ? String(p.nhsNumber) : '-'}</td>
                  <td>{String(r.sourceSystem)}</td>
                  <td><span className="badge badge-blue">{String(r.priorityBand)}</span></td>
                  <td>
                    <span className={`badge ${status === 'ACCEPTED' ? 'badge-green' : status === 'PENDING_ADMIN' ? 'badge-amber' : 'badge-coral'}`}>
                      {status}
                    </span>
                  </td>
                  <td>
                    {status === 'PENDING_ADMIN' ? (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button className="btn btn-green" onClick={() => validateRef(Number(r.referralId), 'ACCEPTED')}>Accept</button>
                        <button className="btn btn-danger" onClick={() => validateRef(Number(r.referralId), 'EXCLUDED')}>Exclude</button>
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>{String(r.exclusionReason ?? 'Processed')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
