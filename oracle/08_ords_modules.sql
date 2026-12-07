-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 08_ords_modules.sql
-- Purpose: Oracle REST Data Services (ORDS) Module Exposure for TS AWS Lambdas
-- ============================================================================

BEGIN
    ORDS.ENABLE_SCHEMA(
        p_enabled             => TRUE,
        p_schema              => 'HBSUK_NHS',
        p_url_mapping_type    => 'BASE_PATH',
        p_url_mapping_pattern => 'hbsuk_nhs',
        p_auto_rest_auth      => FALSE
    );

    ORDS.DEFINE_MODULE(
        p_module_name    => 'adhd.pathway.v1',
        p_base_path      => '/api/v1/',
        p_items_per_page => 50,
        p_status         => 'PUBLISHED',
        p_comments       => 'ORDS REST bridge consumed by HBSUK TypeScript AWS Lambdas'
    );

    -- 1. POST /api/v1/referrals -> PKG_PATIENT_REFERRAL.INGEST_REFERRAL
    ORDS.DEFINE_TEMPLATE(p_module_name => 'adhd.pathway.v1', p_pattern => 'referrals');
    ORDS.DEFINE_HANDLER(
        p_module_name => 'adhd.pathway.v1',
        p_pattern     => 'referrals',
        p_method      => 'POST',
        p_source_type => ORDS.source_type_plsql,
        p_source      => q'[
            DECLARE
                v_patient_id  NUMBER;
                v_referral_id NUMBER;
            BEGIN
                PKG_PATIENT_REFERRAL.INGEST_REFERRAL(
                    p_nhs_number      => :nhsNumber,
                    p_rio_patient_id  => :rioPatientId,
                    p_first_name      => :firstName,
                    p_last_name       => :lastName,
                    p_dob             => TO_DATE(:dateOfBirth, 'YYYY-MM-DD'),
                    p_email           => :email,
                    p_mobile_phone    => :mobilePhone,
                    p_gp_ods          => :gpPracticeOds,
                    p_gp_name         => :gpPracticeName,
                    p_icb_region      => :icbRegion,
                    p_source_system   => :sourceSystem,
                    p_external_ref_id => :externalRefId,
                    p_priority_band   => :priorityBand,
                    p_actor_id        => :actorId,
                    p_patient_id      => v_patient_id,
                    p_referral_id     => v_referral_id
                );
                :patientId  := v_patient_id;
                :referralId := v_referral_id;
                :status_code := 201;
            END;
        ]'
    );

    -- 2. GET /api/v1/referrals/queue -> PKG_PATIENT_REFERRAL.GET_REFERRAL_QUEUE (REF CURSOR)
    ORDS.DEFINE_TEMPLATE(p_module_name => 'adhd.pathway.v1', p_pattern => 'referrals/queue');
    ORDS.DEFINE_HANDLER(
        p_module_name => 'adhd.pathway.v1',
        p_pattern     => 'referrals/queue',
        p_method      => 'GET',
        p_source_type => ORDS.source_type_plsql,
        p_source      => q'[
            DECLARE
                l_cursor SYS_REFCURSOR;
            BEGIN
                PKG_PATIENT_REFERRAL.GET_REFERRAL_QUEUE(:status, l_cursor);
                :items := l_cursor;
            END;
        ]'
    );

    -- 3. GET /api/v1/patients/:patientId/vitals-gate -> PKG_ONBOARDING_VITALS.CHECK_VITALS_GATE
    ORDS.DEFINE_TEMPLATE(p_module_name => 'adhd.pathway.v1', p_pattern => 'patients/:patientId/vitals-gate');
    ORDS.DEFINE_HANDLER(
        p_module_name => 'adhd.pathway.v1',
        p_pattern     => 'patients/:patientId/vitals-gate',
        p_method      => 'GET',
        p_source_type => ORDS.source_type_plsql,
        p_source      => q'[
            DECLARE
                v_cleared CHAR(1);
                v_reasons VARCHAR2(500);
            BEGIN
                PKG_ONBOARDING_VITALS.CHECK_VITALS_GATE(TO_NUMBER(:patientId), v_cleared, v_reasons);
                :gateCleared     := v_cleared;
                :blockingReasons := v_reasons;
            END;
        ]'
    );

    -- 4. POST /api/v1/appointments -> PKG_CLINICAL_ASSESSMENT.SCHEDULE_APPOINTMENT
    ORDS.DEFINE_TEMPLATE(p_module_name => 'adhd.pathway.v1', p_pattern => 'appointments');
    ORDS.DEFINE_HANDLER(
        p_module_name => 'adhd.pathway.v1',
        p_pattern     => 'appointments',
        p_method      => 'POST',
        p_source_type => ORDS.source_type_plsql,
        p_source      => q'[
            DECLARE
                v_appt_id NUMBER;
                v_status  VARCHAR2(25);
            BEGIN
                PKG_CLINICAL_ASSESSMENT.SCHEDULE_APPOINTMENT(
                    p_patient_id     => :patientId,
                    p_master_mode    => :masterMode,
                    p_rio_appt_id    => :rioApptId,
                    p_modality       => :modality,
                    p_clinician_id   => :clinicianId,
                    p_clinical_pool  => :clinicalPool,
                    p_scheduled_at   => TO_TIMESTAMP(:scheduledAt, 'YYYY-MM-DD"T"HH24:MI:SS'),
                    p_actor_id       => :actorId,
                    p_appointment_id => v_appt_id,
                    p_appt_status    => v_status
                );
                :appointmentId := v_appt_id;
                :status        := v_status;
                :status_code   := 201;
            END;
        ]'
    );

    -- 5. GET /api/v1/outbox/pending -> PKG_REPORTING_MVS.FETCH_PENDING_SQS_OUTBOX
    ORDS.DEFINE_TEMPLATE(p_module_name => 'adhd.pathway.v1', p_pattern => 'outbox/pending');
    ORDS.DEFINE_HANDLER(
        p_module_name => 'adhd.pathway.v1',
        p_pattern     => 'outbox/pending',
        p_method      => 'GET',
        p_source_type => ORDS.source_type_plsql,
        p_source      => q'[
            DECLARE
                l_cursor SYS_REFCURSOR;
            BEGIN
                PKG_REPORTING_MVS.FETCH_PENDING_SQS_OUTBOX(25, l_cursor);
                :items := l_cursor;
            END;
        ]'
    );

    COMMIT;
END;
/
