import React from 'react';

const PHASES = [
  {
    key: 'REFERRAL_INTAKE',
    title: '1. Referral & Intake Triage',
    layer: 'CORAL - ADHD New',
    badgeClass: 'badge-coral',
    desc: 'SPAR/e-RS & SWL RIO ingest, GP regional check',
  },
  {
    key: 'ONBOARDING_VITALS_GATE',
    title: '2. Onboarding & Vitals Gate',
    layer: 'GREEN + CORAL',
    badgeClass: 'badge-green',
    desc: 'BAARS-IV, Observer link, BP/HR/Weight, AWS SMS',
  },
  {
    key: 'CLINICAL_TRIAGE',
    title: '3. Clinical Triage',
    layer: 'CORAL - ADHD New',
    badgeClass: 'badge-coral',
    desc: 'GP Connect review & Risk Assessment gateway',
  },
  {
    key: 'ASSESSMENT_CONSULTATION',
    title: '4. Assessment & Consult',
    layer: 'GREEN + CORAL',
    badgeClass: 'badge-green',
    desc: 'Option A/B booking, DIVA-2/5, RIO HL7 write-back',
  },
  {
    key: 'MEDICAL_TITRATION',
    title: '5. Medical Titration',
    layer: 'GREEN + CORAL',
    badgeClass: 'badge-green',
    desc: 'EMPA wet-signature Rx, Vitals, SCA -> Docman',
  },
  {
    key: 'ANNUAL_REVIEW_HANDOVER',
    title: '6. Annual Review & Handover',
    layer: 'GREEN - Common',
    badgeClass: 'badge-blue',
    desc: 'Annual review, GP Handover -> RIO + Docman',
  },
];

export const PathwayStepper: React.FC<{ currentPhase?: string }> = ({ currentPhase }) => {
  return (
    <div className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px',
          marginBottom: '12px',
        }}
      >
        <h3 style={{ margin: 0 }}>Model A (NHS) Clinical Pathway Lifecycle</h3>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <span className="badge badge-blue">BLUE: Existing NHS</span>
          <span className="badge badge-green">GREEN: NHS Common</span>
          <span className="badge badge-coral">CORAL: ADHD New</span>
        </div>
      </div>

      <div className="stepper">
        {PHASES.map((phase) => {
          const isActive =
            currentPhase === phase.key ||
            (phase.key === 'ANNUAL_REVIEW_HANDOVER' && currentPhase === 'GP_HANDOVER_COMPLETE');
          return (
            <div key={phase.key} className={`step-box ${isActive ? 'active' : ''}`}>
              <div style={{ marginBottom: '6px' }}>
                <span className={`badge ${phase.badgeClass}`}>{phase.layer}</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.86rem', marginBottom: '4px' }}>
                {phase.title}
              </div>
              <div style={{ fontSize: '0.77rem', color: 'var(--slate-500)' }}>{phase.desc}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
