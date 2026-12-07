import React, { useCallback, useEffect, useState } from 'react';
import { api, SessionConfig } from './api/client';
import { AdminDashboard } from './components/AdminDashboard';
import { ArchitectureInspector } from './components/ArchitectureInspector';
import { ClinicianWorkspace } from './components/ClinicianWorkspace';
import { PathwayStepper } from './components/PathwayStepper';
import { PatientPortal } from './components/PatientPortal';
import {
  PatientDetailBundle,
  PatientSummary,
  TelemetryResponse,
  UserRole,
} from './types/pathway';

type PortalTab = 'clinician' | 'patient' | 'admin' | 'telemetry';

export const App: React.FC = () => {
  const [tab, setTab] = useState<PortalTab>('clinician');
  const [session, setSession] = useState<SessionConfig>({
    role: 'CLINICIAN',
    userId: 'dr.sarah.evans@swlstg.nhs.uk',
    trustAovpn: true,
  });

  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PatientDetailBundle | null>(null);
  const [referrals, setReferrals] = useState<Array<Record<string, unknown>>>([]);
  const [telemetry, setTelemetry] = useState<TelemetryResponse | null>(null);
  const [health, setHealth] = useState<{
    ordsMode: string;
    sqsMode: string;
    schedulingMaster: 'OPTION_A_RIO' | 'OPTION_B_HBSUK';
    defaultDivaVersion: 'DIVA-2' | 'DIVA-5';
  }>({
    ordsMode: 'local',
    sqsMode: 'local',
    schedulingMaster: 'OPTION_B_HBSUK',
    defaultDivaVersion: 'DIVA-5',
  });

  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [h, pRes, rRes, tRes] = await Promise.all([
        api.getHealth(session),
        api.getPatients(session),
        api.getReferrals(session),
        api.getTelemetry(session),
      ]);
      setHealth(h);
      setPatients(pRes.patients);
      setReferrals(rRes.referrals);
      setTelemetry(tRes);

      const targetId = selectedPatientId ?? pRes.patients[0]?.patientId ?? null;
      if (targetId) {
        setSelectedPatientId(targetId);
        const det = await api.getPatientDetail(session, targetId);
        setDetail(det);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load platform state',
      });
    }
  }, [session, selectedPatientId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSelectPatient = async (patientId: number) => {
    setSelectedPatientId(patientId);
    try {
      const det = await api.getPatientDetail(session, patientId);
      setDetail(det);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load patient',
      });
    }
  };

  const switchRole = (role: UserRole) => {
    const userMap: Record<UserRole, string> = {
      NHS_PATIENT: `nhs.${detail?.patient.nhsNumber ?? '9434765919'}`,
      OBSERVER: 'observer.session',
      CLINICIAN: 'dr.sarah.evans@swlstg.nhs.uk',
      SPAR_ADMIN: 'spar.admin@swlstg.nhs.uk',
      CLINICAL_GOVERNANCE: 'governance.lead@swlstg.nhs.uk',
      SYSTEM_ADMIN: 'sysadmin@hbsuk.co.uk',
    };
    setSession((prev) => ({ ...prev, role, userId: userMap[role] }));
    if (role === 'NHS_PATIENT') setTab('patient');
    if (role === 'SPAR_ADMIN') setTab('admin');
    if (role === 'CLINICIAN') setTab('clinician');
  };

  return (
    <div>
      <header className="topbar">
        <div>
          <div className="brand-title">HBSUK NHS Platform — Model A ADHD Clinical Pathway</div>
          <div className="brand-sub">
            TypeScript Lambdas + React/Vite + Oracle 19c PL/SQL (ORDS: {health.ordsMode}) + AWS SQS ({health.sqsMode})
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            Active Patient
            <select
              value={selectedPatientId ?? ''}
              onChange={(e) => handleSelectPatient(Number(e.target.value))}
            >
              {patients.map((p) => (
                <option key={p.patientId} value={p.patientId}>
                  {p.firstName} {p.lastName} ({p.nhsNumber}) — {p.currentPhase}
                </option>
              ))}
            </select>
          </label>

          <label style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            Auth Role (NHS Logon / Trust AD)
            <select
              value={session.role}
              onChange={(e) => switchRole(e.target.value as UserRole)}
            >
              <option value="CLINICIAN">Clinician (Trust AD)</option>
              <option value="NHS_PATIENT">NHS Patient (NHS Logon)</option>
              <option value="SPAR_ADMIN">SPAR Admin (Trust AD)</option>
              <option value="CLINICAL_GOVERNANCE">Clinical Governance</option>
              <option value="SYSTEM_ADMIN">System Admin</option>
            </select>
          </label>

          <label style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '14px' }}>
            <input
              type="checkbox"
              checked={session.trustAovpn}
              onChange={(e) => setSession((prev) => ({ ...prev, trustAovpn: e.target.checked }))}
            />
            Trust AOVPN
          </label>
        </div>
      </header>

      <nav className="nav-tabs">
        <button className={`nav-tab ${tab === 'clinician' ? 'active' : ''}`} onClick={() => setTab('clinician')}>
          Clinician Workspace (Phases 3–6)
        </button>
        <button className={`nav-tab ${tab === 'patient' ? 'active' : ''}`} onClick={() => setTab('patient')}>
          NHS Patient Portal (Phase 2 & Vitals Gate)
        </button>
        <button className={`nav-tab ${tab === 'admin' ? 'active' : ''}`} onClick={() => setTab('admin')}>
          SPAR Admin & Decision Controls (Phase 1)
        </button>
        <button className={`nav-tab ${tab === 'telemetry' ? 'active' : ''}`} onClick={() => setTab('telemetry')}>
          AWS SQS, Oracle Outbox & MD2 Audit
        </button>
      </nav>

      <main className="container">
        {banner && (
          <div className={`alert ${banner.type === 'success' ? 'alert-success' : 'alert-error'}`}>
            {banner.text}
          </div>
        )}

        <PathwayStepper currentPhase={detail?.patient.currentPhase} />

        {tab === 'clinician' && (
          <ClinicianWorkspace
            session={session}
            detail={detail}
            schedulingMaster={health.schedulingMaster}
            defaultDivaVersion={health.defaultDivaVersion}
            onRefresh={loadAll}
            onMessage={(type, text) => setBanner({ type, text })}
          />
        )}

        {tab === 'patient' && (
          <PatientPortal
            session={session}
            detail={detail}
            schedulingMaster={health.schedulingMaster}
            onRefresh={loadAll}
            onMessage={(type, text) => setBanner({ type, text })}
          />
        )}

        {tab === 'admin' && (
          <AdminDashboard
            session={session}
            referrals={referrals}
            schedulingMaster={health.schedulingMaster}
            defaultDivaVersion={health.defaultDivaVersion}
            onRefresh={loadAll}
            onMessage={(type, text) => setBanner({ type, text })}
          />
        )}

        {tab === 'telemetry' && (
          <ArchitectureInspector
            session={session}
            telemetry={telemetry}
            onRefresh={loadAll}
            onMessage={(type, text) => setBanner({ type, text })}
          />
        )}
      </main>
    </div>
  );
};
