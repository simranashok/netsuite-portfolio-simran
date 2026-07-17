/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 *
 * SL_POApprovalExternal
 * -----------------------
 * Deployed "Available without Login" so an approver can act on a PO
 * approval email without a NetSuite session. Clicking Approve/Reject in
 * the email lands here with a token + action; the link alone never
 * approves anything — it only triggers a 6-digit OTP emailed to the
 * approver on file, and the decision is recorded as "Submitted" only
 * after that OTP is verified. SS_POApprovalProcessor applies the
 * decision to the PO afterward, so this Suitelet never writes to the
 * transaction directly.
 *
 * GET  — validate the token/action, email a fresh OTP, show the OTP
 *        entry form (plus a mandatory rejection-reason field on reject).
 * POST — verify the submitted OTP (with attempt limiting) and, on
 *        reject, require a reason, then mark the log record Submitted.
 *
 * All error messages shown to the approver are intentionally generic so
 * the page can't be used to enumerate valid tokens or PO state.
 *
 * Reference/illustrative implementation written to demonstrate the
 * pattern — not derived from any employer or client codebase.
 */
define(['N/record', 'N/search', 'N/email', 'N/crypto', 'N/encode', 'N/ui/serverWidget', 'N/ui/message'],
    (record, search, email, crypto, encode, serverWidget, message) => {

    const PO_RECORD_TYPE = search.Type.PURCHASE_ORDER;
    const APPROVAL_STATUS_PENDING = '1';

    const LOG_RECORD_TYPE = 'customrecord_po_email_approval_log';
    const LOG_FIELD_PO = 'custrecord_poeat_po';
    const LOG_FIELD_APPROVER = 'custrecord_poeat_approver';
    const LOG_FIELD_APPROVER_EMAIL = 'custrecord_poeat_approver_email';
    const LOG_FIELD_TOKEN_HASH = 'custrecord_poeat_token_hash';
    const LOG_FIELD_TOKEN_EXPIRY = 'custrecord_poeat_token_expiry';
    const LOG_FIELD_ACTION = 'custrecord_poeat_action';
    const LOG_FIELD_STATUS = 'custrecord_poeat_status';
    const LOG_FIELD_OTP_HASH = 'custrecord_poeat_otp_hash';
    const LOG_FIELD_OTP_EXPIRY = 'custrecord_poeat_otp_expiry';
    const LOG_FIELD_OTP_ATTEMPTS = 'custrecord_poeat_otp_attempts';
    const LOG_FIELD_SUBMITTED = 'custrecord_poeat_submitted';
    const LOG_FIELD_REJECT_REASON = 'custrecord_poeat_reject_reason';

    const STATUS_PENDING = '1';
    const STATUS_OTP_SENT = '2';
    const STATUS_SUBMITTED = '3';
    const STATUS_EXPIRED = '6';

    const ACTION_APPROVE = '1';
    const ACTION_REJECT = '2';
    const ACTION_BY_PARAM = { approve: ACTION_APPROVE, reject: ACTION_REJECT };

    const OTP_LENGTH = 6;
    const OTP_TTL_MINUTES = 10;
    const MAX_OTP_ATTEMPTS = 5;

    // Representative placeholder — dedicated "AP Notifications" service employee.
    const NOTIFICATION_SENDER_EMPLOYEE_ID = '1000';

    const GENERIC_INVALID_MESSAGE = 'This approval link is invalid or has already been used. If you believe this is an error, contact Accounts Payable.';
    const GENERIC_OTP_ERROR = 'That code is incorrect or has expired. Please try again.';

    function onRequest(context) {
        if (context.request.method === 'GET') {
            handleGet(context);
        } else {
            handlePost(context);
        }
    }

    function handleGet(context) {
        const rawToken = context.request.parameters.token;
        const actionParam = context.request.parameters.action;
        const actionValue = ACTION_BY_PARAM[actionParam];

        const log = findActiveLogByToken(rawToken);
        if (!log || !actionValue) {
            renderMessage(context, GENERIC_INVALID_MESSAGE);
            return;
        }

        if (log.status !== STATUS_PENDING && log.status !== STATUS_OTP_SENT) {
            renderMessage(context, GENERIC_INVALID_MESSAGE);
            return;
        }

        if (isExpired(log.tokenExpiry)) {
            markStatus(log.id, STATUS_EXPIRED);
            renderMessage(context, 'This approval link has expired. Ask the requester to resubmit the PO for approval.');
            return;
        }

        if (!isStillActionable(log)) {
            renderMessage(context, 'This purchase order no longer requires your action — it may already have been processed or reassigned.');
            return;
        }

        const otp = generateOtp();
        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: log.id,
            values: {
                [LOG_FIELD_ACTION]: actionValue,
                [LOG_FIELD_STATUS]: STATUS_OTP_SENT,
                [LOG_FIELD_OTP_HASH]: hash(otp),
                [LOG_FIELD_OTP_EXPIRY]: otpExpiryDate(),
                [LOG_FIELD_OTP_ATTEMPTS]: 0
            }
        });

        email.send({
            author: NOTIFICATION_SENDER_EMPLOYEE_ID,
            recipients: log.approverEmail,
            subject: 'Your PO Approval Verification Code',
            body: `Your verification code is ${otp}. It expires in ${OTP_TTL_MINUTES} minutes and can be used ${MAX_OTP_ATTEMPTS} times before this link is locked.`
        });

        renderOtpForm(context, { token: rawToken, action: actionParam });
    }

    function handlePost(context) {
        const params = context.request.parameters;
        const rawToken = params.token;
        const actionParam = params.action;
        const actionValue = ACTION_BY_PARAM[actionParam];

        const log = findActiveLogByToken(rawToken);
        if (!log || !actionValue || log.status !== STATUS_OTP_SENT) {
            renderMessage(context, GENERIC_INVALID_MESSAGE);
            return;
        }

        if (isExpired(log.otpExpiry)) {
            markStatus(log.id, STATUS_EXPIRED);
            renderMessage(context, 'This code has expired. Request a new approval email and try again.');
            return;
        }

        if (hash(params.custpage_otp || '') !== log.otpHash) {
            handleFailedOtpAttempt(context, log, rawToken, actionParam);
            return;
        }

        const rejectReason = (params.custpage_rejectreason || '').trim();
        if (actionValue === ACTION_REJECT && !rejectReason) {
            renderOtpForm(context, { token: rawToken, action: actionParam, error: 'A rejection reason is required.' });
            return;
        }

        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: log.id,
            values: {
                [LOG_FIELD_STATUS]: STATUS_SUBMITTED,
                [LOG_FIELD_SUBMITTED]: new Date(),
                [LOG_FIELD_REJECT_REASON]: rejectReason
            }
        });

        renderMessage(context, 'Thank you — your response has been recorded and will be processed shortly.');
    }

    function handleFailedOtpAttempt(context, log, rawToken, actionParam) {
        const attempts = log.otpAttempts + 1;

        if (attempts >= MAX_OTP_ATTEMPTS) {
            markStatus(log.id, STATUS_EXPIRED);
            renderMessage(context, 'Too many incorrect attempts. This link has been locked — request a new approval email.');
            return;
        }

        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: log.id,
            values: { [LOG_FIELD_OTP_ATTEMPTS]: attempts }
        });

        renderOtpForm(context, { token: rawToken, action: actionParam, error: GENERIC_OTP_ERROR });
    }

    // Re-checks that the PO is still pending and that this log's approver
    // is still the current Next Approver, in case the PO moved on (e.g.
    // approved through the standard UI, or reassigned) between the email
    // being sent and the link being clicked.
    function isStillActionable(log) {
        const poFields = search.lookupFields({ type: PO_RECORD_TYPE, id: log.poId, columns: ['approvalstatus', 'nextapprover'] });
        const currentApprover = Array.isArray(poFields.nextapprover) && poFields.nextapprover.length
            ? poFields.nextapprover[0].value
            : null;

        return poFields.approvalstatus
            && poFields.approvalstatus[0].value === APPROVAL_STATUS_PENDING
            && currentApprover === log.approverId;
    }

    function findActiveLogByToken(rawToken) {
        if (!rawToken) {
            return null;
        }

        const results = search.create({
            type: LOG_RECORD_TYPE,
            filters: [[LOG_FIELD_TOKEN_HASH, 'is', hash(rawToken)]],
            columns: [
                LOG_FIELD_PO, LOG_FIELD_APPROVER, LOG_FIELD_APPROVER_EMAIL, LOG_FIELD_TOKEN_EXPIRY,
                LOG_FIELD_STATUS, LOG_FIELD_OTP_HASH, LOG_FIELD_OTP_EXPIRY, LOG_FIELD_OTP_ATTEMPTS
            ]
        }).run().getRange({ start: 0, end: 1 });

        if (!results.length) {
            return null;
        }

        const result = results[0];
        return {
            id: result.id,
            poId: result.getValue(LOG_FIELD_PO),
            approverId: result.getValue(LOG_FIELD_APPROVER),
            approverEmail: result.getValue(LOG_FIELD_APPROVER_EMAIL),
            tokenExpiry: result.getValue(LOG_FIELD_TOKEN_EXPIRY),
            status: result.getValue(LOG_FIELD_STATUS),
            otpHash: result.getValue(LOG_FIELD_OTP_HASH),
            otpExpiry: result.getValue(LOG_FIELD_OTP_EXPIRY),
            otpAttempts: parseInt(result.getValue(LOG_FIELD_OTP_ATTEMPTS), 10) || 0
        };
    }

    function markStatus(logId, status) {
        record.submitFields({ type: LOG_RECORD_TYPE, id: logId, values: { [LOG_FIELD_STATUS]: status } });
    }

    function isExpired(dateValue) {
        return !dateValue || new Date(dateValue).getTime() < Date.now();
    }

    function otpExpiryDate() {
        const expiry = new Date();
        expiry.setMinutes(expiry.getMinutes() + OTP_TTL_MINUTES);
        return expiry;
    }

    function generateOtp() {
        let otp = '';
        for (let i = 0; i < OTP_LENGTH; i += 1) {
            otp += Math.floor(Math.random() * 10);
        }
        return otp;
    }

    function hash(value) {
        const hashObj = crypto.createHash({ algorithm: crypto.HashAlg.SHA256 });
        hashObj.update({ input: value, inputEncoding: encode.Encoding.UTF_8 });
        return hashObj.digest({ outputEncoding: encode.Encoding.HEX });
    }

    function renderOtpForm(context, { token, action, error }) {
        const form = serverWidget.createForm({ title: 'PO Approval Verification' });

        if (error) {
            form.addPageInitMessage({ type: message.Type.WARNING, title: 'Please try again', message: error });
        }

        const introField = form.addField({ id: 'custpage_intro', type: serverWidget.FieldType.INLINEHTML, label: ' ' });
        introField.defaultValue = '<p>Enter the verification code we just emailed you to confirm your decision.</p>';

        const tokenField = form.addField({ id: 'token', type: serverWidget.FieldType.TEXT, label: 'Token' });
        tokenField.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
        tokenField.defaultValue = token;

        const actionField = form.addField({ id: 'action', type: serverWidget.FieldType.TEXT, label: 'Action' });
        actionField.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
        actionField.defaultValue = action;

        const otpField = form.addField({ id: 'custpage_otp', type: serverWidget.FieldType.TEXT, label: 'Verification Code' });
        otpField.isMandatory = true;

        if (action === 'reject') {
            const reasonField = form.addField({ id: 'custpage_rejectreason', type: serverWidget.FieldType.LONGTEXT, label: 'Rejection Reason' });
            reasonField.isMandatory = true;
        }

        form.addSubmitButton({ label: 'Submit' });
        context.response.writePage(form);
    }

    function renderMessage(context, text) {
        const form = serverWidget.createForm({ title: 'PO Approval' });
        const messageField = form.addField({ id: 'custpage_message', type: serverWidget.FieldType.INLINEHTML, label: ' ' });
        messageField.defaultValue = `<p>${text}</p>`;
        context.response.writePage(form);
    }

    return { onRequest };
});
