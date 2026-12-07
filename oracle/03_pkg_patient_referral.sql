-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 03_pkg_patient_referral.sql
-- Phase 1: Referral & Intake Triage (SPAR/e-RS & SWL RIO -> HBSUK Patient)
-- ============================================================================

CREATE OR REPLACE PACKAGE PKG_PATIENT_REFERRAL AS
    PROCEDURE INGEST_REFERRAL(
        p_nhs_number       IN  VARCHAR2,
        p_rio_patient_id   IN  VARCHAR2,
        p_first_name       IN  VARCHAR2,
        p_last_name        IN  VARCHAR2,
        p_dob              IN  DATE,
        p_email            IN  VARCHAR2,
        p_mobile_phone     IN  VARCHAR2,
        p_gp_ods           IN  VARCHAR2,
        p_gp_name          IN  VARCHAR2,
        p_icb_region       IN  VARCHAR2,
        p_source_system    IN  VARCHAR2,
        p_external_ref_id  IN  VARCHAR2,
        p_priority_band    IN  VARCHAR2,
        p_actor_id         IN  VARCHAR2,
        p_patient_id       OUT NUMBER,
        p_referral_id      OUT NUMBER
    );

    PROCEDURE SPAR_VALIDATE_REFERRAL(
        p_referral_id      IN NUMBER,
        p_decision         IN VARCHAR2, -- ACCEPTED | EXCLUDED | OPTED_OUT
        p_reason           IN VARCHAR2,
        p_actor_id         IN VARCHAR2
    );

    PROCEDURE OPT_OUT_PATIENT(
        p_patient_id       IN NUMBER,
        p_reason           IN VARCHAR2,
        p_actor_id         IN VARCHAR2,
        p_actor_role       IN VARCHAR2
    );

    PROCEDURE GET_REFERRAL_QUEUE(
        p_status           IN  VARCHAR2 DEFAULT NULL,
        p_cursor           OUT SYS_REFCURSOR
    );
END PKG_PATIENT_REFERRAL;
/

CREATE OR REPLACE PACKAGE BODY PKG_PATIENT_REFERRAL AS

    PROCEDURE INGEST_REFERRAL(
        p_nhs_number       IN  VARCHAR2,
        p_rio_patient_id   IN  VARCHAR2,
        p_first_name       IN  VARCHAR2,
        p_last_name        IN  VARCHAR2,
        p_dob              IN  DATE,
        p_email            IN  VARCHAR2,
        p_mobile_phone     IN  VARCHAR2,
        p_gp_ods           IN  VARCHAR2,
        p_gp_name          IN  VARCHAR2,
        p_icb_region       IN  VARCHAR2,
        p_source_system    IN  VARCHAR2,
        p_external_ref_id  IN  VARCHAR2,
        p_priority_band    IN  VARCHAR2,
        p_actor_id         IN  VARCHAR2,
        p_patient_id       OUT NUMBER,
        p_referral_id      OUT NUMBER
    ) IS
        v_age_years        NUMBER;
        v_opted_out        CHAR(1) := 'N';
        v_phase            VARCHAR2(40) := 'REFERRAL_INTAKE';
        v_triage_status    VARCHAR2(30) := 'PENDING_ADMIN';
        v_exclusion_reason VARCHAR2(300) := NULL;
    BEGIN
        -- Adult service scope check (ASM-OPS-004: 18+ years)
        v_age_years := FLOOR(MONTHS_BETWEEN(SYSDATE, p_dob) / 12);
        IF v_age_years < 18 THEN
            v_triage_status := 'EXCLUDED';
            v_exclusion_reason := 'Under 18: Adult ADHD Model A cohort requires age >= 18';
        ELSIF UPPER(p_icb_region) NOT IN ('SWL', 'SOUTH WEST LONDON', 'WANDSWORTH', 'MERTON', 'SUTTON', 'KINGSTON', 'RICHMOND', 'CROYDON') THEN
            -- GP Regional Validation Gate
            v_opted_out := 'Y';
            v_triage_status := 'OPTED_OUT';
            v_exclusion_reason := 'GP ICB region outside SWL Trust catchment';
        END IF;

        BEGIN
            SELECT PATIENT_ID INTO p_patient_id
              FROM HBS_PATIENTS
             WHERE NHS_NUMBER = p_nhs_number;
        EXCEPTION
            WHEN NO_DATA_FOUND THEN
                p_patient_id := SEQ_PATIENT_ID.NEXTVAL;
                INSERT INTO HBS_PATIENTS (
                    PATIENT_ID, NHS_NUMBER, RIO_PATIENT_ID, FIRST_NAME, LAST_NAME,
                    DATE_OF_BIRTH, EMAIL, MOBILE_PHONE, GP_PRACTICE_ODS, GP_PRACTICE_NAME,
                    ICB_REGION, FUNDING_MODEL, CURRENT_PHASE, OPTED_OUT, OPT_OUT_REASON
                ) VALUES (
                    p_patient_id, p_nhs_number, p_rio_patient_id, p_first_name, p_last_name,
                    p_dob, p_email, p_mobile_phone, p_gp_ods, p_gp_name,
                    UPPER(p_icb_region), 'NHS_MODEL_A', v_phase, v_opted_out, v_exclusion_reason
                );
        END;

        p_referral_id := SEQ_REFERRAL_ID.NEXTVAL;
        INSERT INTO HBS_REFERRALS (
            REFERRAL_ID, PATIENT_ID, SOURCE_SYSTEM, EXTERNAL_REF_ID,
            REFERRING_GP_ODS, PRIORITY_BAND, SPAR_TRIAGE_STATUS, EXCLUSION_REASON
        ) VALUES (
            p_referral_id, p_patient_id, p_source_system, p_external_ref_id,
            p_gp_ods, NVL(p_priority_band, 'ROUTINE'), v_triage_status, v_exclusion_reason
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, 'SPAR_ADMIN', 'INGEST_REFERRAL', 'PATIENT',
            TO_CHAR(p_patient_id), 'SUCCESS', v_exclusion_reason
        );

        IF v_triage_status = 'PENDING_ADMIN' THEN
            PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
                'hbsuk-notifications-queue',
                'REFERRAL_RECEIVED_WELCOME',
                'REF-' || TO_CHAR(p_referral_id),
                'WELCOME-' || p_external_ref_id,
                '{"patientId":' || p_patient_id || ',"referralId":' || p_referral_id || ',"channel":"SMS_PRIMARY"}'
            );
        END IF;
    END INGEST_REFERRAL;

    PROCEDURE SPAR_VALIDATE_REFERRAL(
        p_referral_id      IN NUMBER,
        p_decision         IN VARCHAR2,
        p_reason           IN VARCHAR2,
        p_actor_id         IN VARCHAR2
    ) IS
        v_patient_id NUMBER(12);
    BEGIN
        SELECT PATIENT_ID INTO v_patient_id FROM HBS_REFERRALS WHERE REFERRAL_ID = p_referral_id;

        UPDATE HBS_REFERRALS
           SET SPAR_TRIAGE_STATUS = p_decision,
               EXCLUSION_REASON   = p_reason,
               TRIAGED_BY         = p_actor_id,
               TRIAGED_AT         = SYSTIMESTAMP
         WHERE REFERRAL_ID = p_referral_id;

        IF p_decision = 'ACCEPTED' THEN
            UPDATE HBS_PATIENTS
               SET CURRENT_PHASE = 'ONBOARDING_VITALS_GATE'
             WHERE PATIENT_ID = v_patient_id;

            PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
                'hbsuk-notifications-queue',
                'ONBOARDING_INVITE_SMS',
                'PAT-' || TO_CHAR(v_patient_id),
                'ONB-INV-' || TO_CHAR(p_referral_id),
                '{"patientId":' || v_patient_id || ',"template":"BAARS_AND_VITALS_INVITE"}'
            );
        ELSIF p_decision IN ('EXCLUDED', 'OPTED_OUT') THEN
            UPDATE HBS_PATIENTS
               SET OPTED_OUT = 'Y',
                   OPT_OUT_REASON = p_reason
             WHERE PATIENT_ID = v_patient_id;
        END IF;

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, 'SPAR_ADMIN', 'SPAR_VALIDATE', 'REFERRAL',
            TO_CHAR(p_referral_id), 'SUCCESS', p_reason
        );
    END SPAR_VALIDATE_REFERRAL;

    PROCEDURE OPT_OUT_PATIENT(
        p_patient_id       IN NUMBER,
        p_reason           IN VARCHAR2,
        p_actor_id         IN VARCHAR2,
        p_actor_role       IN VARCHAR2
    ) IS
    BEGIN
        UPDATE HBS_PATIENTS
           SET OPTED_OUT = 'Y',
               OPT_OUT_REASON = p_reason
         WHERE PATIENT_ID = p_patient_id;

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, p_actor_role, 'PATIENT_OPT_OUT', 'PATIENT',
            TO_CHAR(p_patient_id), 'SUCCESS', p_reason
        );
    END OPT_OUT_PATIENT;

    PROCEDURE GET_REFERRAL_QUEUE(
        p_status           IN  VARCHAR2 DEFAULT NULL,
        p_cursor           OUT SYS_REFCURSOR
    ) IS
    BEGIN
        OPEN p_cursor FOR
            SELECT r.REFERRAL_ID, r.EXTERNAL_REF_ID, r.SOURCE_SYSTEM, r.PRIORITY_BAND,
                   r.SPAR_TRIAGE_STATUS, r.EXCLUSION_REASON, r.CREATED_AT,
                   p.PATIENT_ID, p.NHS_NUMBER, p.FIRST_NAME, p.LAST_NAME,
                   p.GP_PRACTICE_ODS, p.GP_PRACTICE_NAME, p.ICB_REGION, p.CURRENT_PHASE
              FROM HBS_REFERRALS r
              JOIN HBS_PATIENTS p ON p.PATIENT_ID = r.PATIENT_ID
             WHERE (p_status IS NULL OR r.SPAR_TRIAGE_STATUS = p_status)
             ORDER BY
               CASE r.PRIORITY_BAND WHEN 'HOT_LIST' THEN 1 WHEN 'URGENT' THEN 2 ELSE 3 END,
               r.CREATED_AT ASC;
    END GET_REFERRAL_QUEUE;

END PKG_PATIENT_REFERRAL;
/
