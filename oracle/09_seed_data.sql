-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 09_seed_data.sql
-- Purpose: SWL Trust & Wandsworth ADHD Pilot Representative Seed Data
-- ============================================================================

DECLARE
    v_pat_id NUMBER;
    v_ref_id NUMBER;
    v_q_id   NUMBER;
    v_tok    VARCHAR2(64);
    v_vit_id NUMBER;
    v_flag   VARCHAR2(30);
    v_tri_id NUMBER;
BEGIN
    -- Patient 1: In Onboarding & Vitals Gate (Patient BAARS done, Observer pending)
    PKG_PATIENT_REFERRAL.INGEST_REFERRAL(
        p_nhs_number      => '9434765919',
        p_rio_patient_id  => 'RIO-SWL-88412',
        p_first_name      => 'Oliver',
        p_last_name       => 'Bennett',
        p_dob             => DATE '1994-05-14',
        p_email           => 'oliver.bennett@example.nhs.uk',
        p_mobile_phone    => '+447700900123',
        p_gp_ods          => 'H85012',
        p_gp_name         => 'Wandsworth Medical Centre',
        p_icb_region      => 'SWL',
        p_source_system   => 'SPAR_ERS',
        p_external_ref_id => 'ERS-2026-00912',
        p_priority_band   => 'ROUTINE',
        p_actor_id        => 'spar.admin@swlstg.nhs.uk',
        p_patient_id      => v_pat_id,
        p_referral_id     => v_ref_id
    );
    PKG_PATIENT_REFERRAL.SPAR_VALIDATE_REFERRAL(v_ref_id, 'ACCEPTED', 'SWL Wandsworth adult cohort verified', 'spar.admin@swlstg.nhs.uk');
    PKG_ONBOARDING_VITALS.SUBMIT_QUESTIONNAIRE(
        v_pat_id, 'BAARS_IV_SELF', 'PATIENT',
        '{"inattention":22,"hyperactivity":18,"impulsivity":14,"sluggishCognitiveTempo":16}',
        70, '{"inattention":22,"hyperactivity":18,"impulsivity":14}',
        'Claire Bennett', 'claire.bennett@example.com', 'nhs.9434765919', v_q_id, v_tok
    );

    -- Patient 2: Vitals Gate Cleared -> Ready for Clinical Triage
    PKG_PATIENT_REFERRAL.INGEST_REFERRAL(
        p_nhs_number      => '9876543210',
        p_rio_patient_id  => 'RIO-SWL-88419',
        p_first_name      => 'Amelia',
        p_last_name       => 'Patel',
        p_dob             => DATE '1991-11-02',
        p_email           => 'amelia.patel@example.nhs.uk',
        p_mobile_phone    => '+447700900456',
        p_gp_ods          => 'H85044',
        p_gp_name         => 'Balham Park Surgery',
        p_icb_region      => 'SWL',
        p_source_system   => 'SWL_RIO',
        p_external_ref_id => 'RIO-REF-2026-0044',
        p_priority_band   => 'HOT_LIST',
        p_actor_id        => 'spar.admin@swlstg.nhs.uk',
        p_patient_id      => v_pat_id,
        p_referral_id     => v_ref_id
    );
    PKG_PATIENT_REFERRAL.SPAR_VALIDATE_REFERRAL(v_ref_id, 'ACCEPTED', 'Accepted via SWL RIO sync', 'spar.admin@swlstg.nhs.uk');
    PKG_ONBOARDING_VITALS.SUBMIT_QUESTIONNAIRE(
        v_pat_id, 'BAARS_IV_SELF', 'PATIENT',
        '{"inattention":28,"hyperactivity":21,"impulsivity":16,"sluggishCognitiveTempo":19}',
        84, '{"inattention":28,"hyperactivity":21,"impulsivity":16}',
        'Raj Patel', 'raj.patel@example.com', 'nhs.9876543210', v_q_id, v_tok
    );
    PKG_ONBOARDING_VITALS.COMPLETE_OBSERVER_FORM(
        v_tok, '{"childhoodSymptomsObserved":true,"adultImpairmentScore":24}', 24,
        '{"childhood":14,"current":10}', v_pat_id
    );
    PKG_ONBOARDING_VITALS.RECORD_VITALS(
        v_pat_id, 'ONBOARDING_GATE', 118, 76, 72, 64.5, 165, 'N', 'Y',
        'nhs.9876543210', 'PATIENT', v_vit_id, v_flag
    );
    PKG_CLINICAL_ASSESSMENT.RECORD_CLINICAL_TRIAGE(
        v_pat_id, 'dr.sarah.evans@swlstg.nhs.uk', 'Y', 'LOW',
        'DIAGNOSTIC_ASSESSMENT', 'No cardiac red flags in GP Connect. Proceed to DIVA-5.', v_tri_id
    );

    PKG_REPORTING_MVS.REFRESH_PATHWAY_DASHBOARD_MV;
    COMMIT;
END;
/
