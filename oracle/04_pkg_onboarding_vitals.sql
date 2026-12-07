-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 04_pkg_onboarding_vitals.sql
-- Phase 2: Onboarding Questionnaires (BAARS-IV), Observer Flow & Vitals Gate
-- ============================================================================

CREATE OR REPLACE PACKAGE PKG_ONBOARDING_VITALS AS
    PROCEDURE SUBMIT_QUESTIONNAIRE(
        p_patient_id       IN  NUMBER,
        p_form_type        IN  VARCHAR2, -- BAARS_IV_SELF | BAARS_IV_OBSERVER | PROMS | PREMS
        p_respondent_role  IN  VARCHAR2,
        p_responses_json   IN  CLOB,
        p_total_score      IN  NUMBER,
        p_subscales_json   IN  CLOB,
        p_observer_name    IN  VARCHAR2 DEFAULT NULL,
        p_observer_email   IN  VARCHAR2 DEFAULT NULL,
        p_actor_id         IN  VARCHAR2,
        p_questionnaire_id OUT NUMBER,
        p_observer_token   OUT VARCHAR2
    );

    PROCEDURE COMPLETE_OBSERVER_FORM(
        p_observer_token   IN  VARCHAR2,
        p_responses_json   IN  CLOB,
        p_total_score      IN  NUMBER,
        p_subscales_json   IN  CLOB,
        p_patient_id       OUT NUMBER
    );

    PROCEDURE RECORD_VITALS(
        p_patient_id       IN  NUMBER,
        p_context_stage    IN  VARCHAR2,
        p_bp_systolic      IN  NUMBER,
        p_bp_diastolic     IN  NUMBER,
        p_heart_rate       IN  NUMBER,
        p_weight_kg        IN  NUMBER,
        p_height_cm        IN  NUMBER,
        p_ecg_required     IN  CHAR,
        p_ecg_cleared      IN  CHAR,
        p_actor_id         IN  VARCHAR2,
        p_actor_role       IN  VARCHAR2,
        p_vitals_id        OUT NUMBER,
        p_nice_flag        OUT VARCHAR2
    );

    PROCEDURE CHECK_VITALS_GATE(
        p_patient_id       IN  NUMBER,
        p_gate_cleared     OUT CHAR,
        p_blocking_reasons OUT VARCHAR2
    );
END PKG_ONBOARDING_VITALS;
/

CREATE OR REPLACE PACKAGE BODY PKG_ONBOARDING_VITALS AS

    PROCEDURE TRY_ADVANCE_TO_CLINICAL_TRIAGE(p_patient_id IN NUMBER) IS
        v_cleared CHAR(1);
        v_reasons VARCHAR2(500);
    BEGIN
        CHECK_VITALS_GATE(p_patient_id, v_cleared, v_reasons);
        IF v_cleared = 'Y' THEN
            UPDATE HBS_PATIENTS
               SET CURRENT_PHASE = 'CLINICAL_TRIAGE'
             WHERE PATIENT_ID = p_patient_id
               AND CURRENT_PHASE = 'ONBOARDING_VITALS_GATE';
        END IF;
    END TRY_ADVANCE_TO_CLINICAL_TRIAGE;

    PROCEDURE SUBMIT_QUESTIONNAIRE(
        p_patient_id       IN  NUMBER,
        p_form_type        IN  VARCHAR2,
        p_respondent_role  IN  VARCHAR2,
        p_responses_json   IN  CLOB,
        p_total_score      IN  NUMBER,
        p_subscales_json   IN  CLOB,
        p_observer_name    IN  VARCHAR2 DEFAULT NULL,
        p_observer_email   IN  VARCHAR2 DEFAULT NULL,
        p_actor_id         IN  VARCHAR2,
        p_questionnaire_id OUT NUMBER,
        p_observer_token   OUT VARCHAR2
    ) IS
    BEGIN
        p_questionnaire_id := SEQ_QUESTIONNAIRE_ID.NEXTVAL;
        p_observer_token := NULL;

        INSERT INTO HBS_QUESTIONNAIRES (
            QUESTIONNAIRE_ID, PATIENT_ID, FORM_TYPE, RESPONDENT_ROLE,
            RESPONSES_JSON, TOTAL_SCORE, SUBSCALES_JSON, STATUS, COMPLETED_AT
        ) VALUES (
            p_questionnaire_id, p_patient_id, p_form_type, p_respondent_role,
            p_responses_json, p_total_score, p_subscales_json, 'COMPLETED', SYSTIMESTAMP
        );

        -- If patient nominated an observer, generate pending Observer Questionnaire & SQS invite
        IF p_form_type = 'BAARS_IV_SELF' AND p_observer_email IS NOT NULL THEN
            p_observer_token := RAWTOHEX(SYS_GUID());
            INSERT INTO HBS_QUESTIONNAIRES (
                QUESTIONNAIRE_ID, PATIENT_ID, FORM_TYPE, RESPONDENT_ROLE,
                OBSERVER_NAME, OBSERVER_EMAIL, OBSERVER_TOKEN, STATUS
            ) VALUES (
                SEQ_QUESTIONNAIRE_ID.NEXTVAL, p_patient_id, 'BAARS_IV_OBSERVER', 'OBSERVER',
                p_observer_name, p_observer_email, p_observer_token, 'PENDING'
            );

            PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
                'hbsuk-notifications-queue',
                'OBSERVER_QUESTIONNAIRE_INVITE',
                'PAT-' || TO_CHAR(p_patient_id),
                'OBS-' || p_observer_token,
                '{"patientId":' || p_patient_id || ',"observerEmail":"' || p_observer_email || '","token":"' || p_observer_token || '"}'
            );
        END IF;

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, p_respondent_role, 'SUBMIT_QUESTIONNAIRE', 'QUESTIONNAIRE',
            TO_CHAR(p_questionnaire_id), 'SUCCESS'
        );

        TRY_ADVANCE_TO_CLINICAL_TRIAGE(p_patient_id);
    END SUBMIT_QUESTIONNAIRE;

    PROCEDURE COMPLETE_OBSERVER_FORM(
        p_observer_token   IN  VARCHAR2,
        p_responses_json   IN  CLOB,
        p_total_score      IN  NUMBER,
        p_subscales_json   IN  CLOB,
        p_patient_id       OUT NUMBER
    ) IS
        v_qid NUMBER(12);
    BEGIN
        SELECT QUESTIONNAIRE_ID, PATIENT_ID
          INTO v_qid, p_patient_id
          FROM HBS_QUESTIONNAIRES
         WHERE OBSERVER_TOKEN = p_observer_token;

        UPDATE HBS_QUESTIONNAIRES
           SET RESPONSES_JSON = p_responses_json,
               TOTAL_SCORE    = p_total_score,
               SUBSCALES_JSON = p_subscales_json,
               STATUS         = 'COMPLETED',
               COMPLETED_AT   = SYSTIMESTAMP
         WHERE QUESTIONNAIRE_ID = v_qid;

        PKG_AUDIT_MD2.LOG_EVENT(
            'OBSERVER_TOKEN:' || SUBSTR(p_observer_token, 1, 8), 'OBSERVER',
            'COMPLETE_OBSERVER_FORM', 'QUESTIONNAIRE', TO_CHAR(v_qid), 'SUCCESS'
        );

        TRY_ADVANCE_TO_CLINICAL_TRIAGE(p_patient_id);
    END COMPLETE_OBSERVER_FORM;

    PROCEDURE RECORD_VITALS(
        p_patient_id       IN  NUMBER,
        p_context_stage    IN  VARCHAR2,
        p_bp_systolic      IN  NUMBER,
        p_bp_diastolic     IN  NUMBER,
        p_heart_rate       IN  NUMBER,
        p_weight_kg        IN  NUMBER,
        p_height_cm        IN  NUMBER,
        p_ecg_required     IN  CHAR,
        p_ecg_cleared      IN  CHAR,
        p_actor_id         IN  VARCHAR2,
        p_actor_role       IN  VARCHAR2,
        p_vitals_id        OUT NUMBER,
        p_nice_flag        OUT VARCHAR2
    ) IS
    BEGIN
        -- NICE NG87 Physical Monitoring Thresholds
        IF p_bp_systolic >= 140 OR p_bp_diastolic >= 90 OR p_heart_rate >= 100 OR p_heart_rate <= 50 THEN
            p_nice_flag := 'CLINICAL_ALERT';
        ELSIF p_bp_systolic >= 130 OR p_bp_diastolic >= 85 OR p_heart_rate >= 90 THEN
            p_nice_flag := 'BORDERLINE';
        ELSE
            p_nice_flag := 'NORMAL';
        END IF;

        p_vitals_id := SEQ_VITALS_ID.NEXTVAL;
        INSERT INTO HBS_VITALS (
            VITALS_ID, PATIENT_ID, CONTEXT_STAGE, BP_SYSTOLIC, BP_DIASTOLIC,
            HEART_RATE_BPM, WEIGHT_KG, HEIGHT_CM, ECG_REQUIRED, ECG_CLEARED,
            NICE_NG87_FLAG, RECORDED_BY
        ) VALUES (
            p_vitals_id, p_patient_id, NVL(p_context_stage, 'ONBOARDING_GATE'),
            p_bp_systolic, p_bp_diastolic, p_heart_rate, p_weight_kg, p_height_cm,
            NVL(p_ecg_required, 'N'), NVL(p_ecg_cleared, 'N'), p_nice_flag, p_actor_id
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, p_actor_role, 'RECORD_VITALS', 'VITALS',
            TO_CHAR(p_vitals_id), 'SUCCESS', p_nice_flag
        );

        IF p_nice_flag = 'CLINICAL_ALERT' THEN
            PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
                'hbsuk-notifications-queue',
                'NICE_NG87_VITALS_ALERT',
                'PAT-' || TO_CHAR(p_patient_id),
                'VITALS-ALERT-' || TO_CHAR(p_vitals_id),
                '{"patientId":' || p_patient_id || ',"vitalsId":' || p_vitals_id || ',"flag":"CLINICAL_ALERT"}'
            );
        END IF;

        TRY_ADVANCE_TO_CLINICAL_TRIAGE(p_patient_id);
    END RECORD_VITALS;

    PROCEDURE CHECK_VITALS_GATE(
        p_patient_id       IN  NUMBER,
        p_gate_cleared     OUT CHAR,
        p_blocking_reasons OUT VARCHAR2
    ) IS
        v_self_done     NUMBER := 0;
        v_obs_pending   NUMBER := 0;
        v_obs_done      NUMBER := 0;
        v_fresh_vitals  NUMBER := 0;
        v_reasons       VARCHAR2(500) := '';
    BEGIN
        SELECT COUNT(*) INTO v_self_done
          FROM HBS_QUESTIONNAIRES
         WHERE PATIENT_ID = p_patient_id
           AND FORM_TYPE = 'BAARS_IV_SELF'
           AND STATUS = 'COMPLETED';

        SELECT COUNT(*) INTO v_obs_pending
          FROM HBS_QUESTIONNAIRES
         WHERE PATIENT_ID = p_patient_id
           AND FORM_TYPE = 'BAARS_IV_OBSERVER'
           AND STATUS = 'PENDING';

        SELECT COUNT(*) INTO v_obs_done
          FROM HBS_QUESTIONNAIRES
         WHERE PATIENT_ID = p_patient_id
           AND FORM_TYPE = 'BAARS_IV_OBSERVER'
           AND STATUS = 'COMPLETED';

        -- Vitals recorded within 30 days (Section 6.2.3)
        SELECT COUNT(*) INTO v_fresh_vitals
          FROM HBS_VITALS
         WHERE PATIENT_ID = p_patient_id
           AND RECORDED_AT >= SYSTIMESTAMP - INTERVAL '30' DAY;

        IF v_self_done = 0 THEN
            v_reasons := v_reasons || 'Patient BAARS-IV questionnaire incomplete; ';
        END IF;
        IF v_obs_pending > 0 AND v_obs_done = 0 THEN
            v_reasons := v_reasons || 'Nominated Observer questionnaire incomplete; ';
        END IF;
        IF v_fresh_vitals = 0 THEN
            v_reasons := v_reasons || 'Vitals not recorded within last 30 days; ';
        END IF;

        IF v_reasons IS NULL OR LENGTH(TRIM(v_reasons)) = 0 THEN
            p_gate_cleared := 'Y';
            p_blocking_reasons := 'CLEARED';
        ELSE
            p_gate_cleared := 'N';
            p_blocking_reasons := RTRIM(v_reasons, '; ');
        END IF;

        DELETE FROM GTT_VITALS_GATE_CHECK WHERE PATIENT_ID = p_patient_id;
        INSERT INTO GTT_VITALS_GATE_CHECK (PATIENT_ID, GATE_CLEARED, BLOCKING_REASONS)
        VALUES (p_patient_id, p_gate_cleared, p_blocking_reasons);
    END CHECK_VITALS_GATE;

END PKG_ONBOARDING_VITALS;
/
