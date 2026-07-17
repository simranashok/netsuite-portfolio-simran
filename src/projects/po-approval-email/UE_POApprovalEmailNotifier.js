/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 *
 * UE_POApprovalEmailNotifier
 * ---------------------------
 * Deployed on Purchase Order, afterSubmit. When a PO is Pending Approval
 * and has a Next Approver, this script issues a one-time approval token,
 * logs it on a PO Email Approval Token/Log record, and emails the approver
 * an Approve/Reject link (plus the PO PDF) so they can act without logging
 * in to NetSuite. SL_POApprovalExternal validates the link and collects
 * the OTP-verified decision; SS_POApprovalProcessor applies it to the PO.
 *
 * Before sending, the script checks for an existing active log record for
 * the same PO + approver so re-saves of an already-notified PO (e.g. a
 * minor edit while still pending) don't trigger duplicate emails.
 *
 * Reference/illustrative implementation written to demonstrate the
 * pattern — not derived from any employer or client codebase.
 */
define(['N/record', 'N/search', 'N/email', 'N/render', 'N/url', 'N/crypto', 'N/encode', 'N/log'],
    (record, search, email, render, url, crypto, encode, log) => {

    const PO_RECORD_TYPE = record.Type.PURCHASE_ORDER;
    const APPROVAL_STATUS_PENDING = '1'; // NetSuite's standard Approval Status list value for "Pending Approval"

    const LOG_RECORD_TYPE = 'customrecord_po_email_approval_log';
    const LOG_FIELD_PO = 'custrecord_poeat_po';
    const LOG_FIELD_APPROVER = 'custrecord_poeat_approver';
    const LOG_FIELD_APPROVER_EMAIL = 'custrecord_poeat_approver_email';
    const LOG_FIELD_TOKEN_HASH = 'custrecord_poeat_token_hash';
    const LOG_FIELD_TOKEN_EXPIRY = 'custrecord_poeat_token_expiry';
    const LOG_FIELD_STATUS = 'custrecord_poeat_status';
    const LOG_FIELD_EMAIL_SENT = 'custrecord_poeat_email_sent';

    // Status list values shared across all three scripts in this project.
    const STATUS_PENDING = '1';
    const STATUS_OTP_SENT = '2';
    const STATUS_SUBMITTED = '3';
    const ACTIVE_STATUSES = [STATUS_PENDING, STATUS_OTP_SENT, STATUS_SUBMITTED];

    const TOKEN_VALID_DAYS = 7;

    // Representative placeholders — substitute real ids/deployment in an actual account.
    const EXTERNAL_SUITELET_SCRIPT_ID = 'customscript_sl_po_approval_ext';
    const EXTERNAL_SUITELET_DEPLOYMENT_ID = 'customdeploy_sl_po_approval_ext';
    const NOTIFICATION_SENDER_EMPLOYEE_ID = '1000'; // dedicated "AP Notifications" service employee

    function afterSubmit(context) {
        if (context.type === context.UserEventType.DELETE) {
            return;
        }

        const poId = context.newRecord.id;
        const poFields = search.lookupFields({
            type: PO_RECORD_TYPE,
            id: poId,
            columns: ['approvalstatus', 'nextapprover', 'tranid', 'entity', 'total']
        });

        if (!isPendingApproval(poFields) || !hasNextApprover(poFields)) {
            return;
        }

        const approverId = poFields.nextapprover[0].value;

        if (hasActiveLog(poId, approverId)) {
            return;
        }

        const approverEmail = lookupEmployeeEmail(approverId);
        if (!approverEmail) {
            log.error({ title: 'PO approval email skipped', details: `Employee ${approverId} has no email on file` });
            return;
        }

        const rawToken = generateToken();
        const logId = createLogRecord(poId, approverId, approverEmail, rawToken);

        sendApprovalEmail({
            poId,
            poFields,
            approverEmail,
            approverName: poFields.nextapprover[0].text,
            rawToken
        });

        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: logId,
            values: { [LOG_FIELD_EMAIL_SENT]: new Date() }
        });
    }

    function isPendingApproval(poFields) {
        return poFields.approvalstatus && poFields.approvalstatus[0].value === APPROVAL_STATUS_PENDING;
    }

    function hasNextApprover(poFields) {
        return Array.isArray(poFields.nextapprover) && poFields.nextapprover.length > 0;
    }

    function lookupEmployeeEmail(employeeId) {
        const result = search.lookupFields({ type: search.Type.EMPLOYEE, id: employeeId, columns: ['email'] });
        return result.email || null;
    }

    // An "active" log means the approval request is still in flight for this
    // PO/approver pair (Pending, OTP Sent, or Submitted) — anything terminal
    // (Approved/Rejected/Expired/Error) should not block a fresh notification.
    function hasActiveLog(poId, approverId) {
        const results = search.create({
            type: LOG_RECORD_TYPE,
            filters: [
                [LOG_FIELD_PO, 'anyof', poId],
                'AND', [LOG_FIELD_APPROVER, 'anyof', approverId],
                'AND', [LOG_FIELD_STATUS, 'anyof', ACTIVE_STATUSES]
            ],
            columns: ['internalid']
        }).run().getRange({ start: 0, end: 1 });

        return results.length > 0;
    }

    function createLogRecord(poId, approverId, approverEmail, rawToken) {
        const tokenExpiry = new Date();
        tokenExpiry.setDate(tokenExpiry.getDate() + TOKEN_VALID_DAYS);

        const logRecord = record.create({ type: LOG_RECORD_TYPE, isDynamic: true });
        logRecord.setValue({ fieldId: LOG_FIELD_PO, value: poId });
        logRecord.setValue({ fieldId: LOG_FIELD_APPROVER, value: approverId });
        logRecord.setValue({ fieldId: LOG_FIELD_APPROVER_EMAIL, value: approverEmail });
        logRecord.setValue({ fieldId: LOG_FIELD_TOKEN_HASH, value: hash(rawToken) });
        logRecord.setValue({ fieldId: LOG_FIELD_TOKEN_EXPIRY, value: tokenExpiry });
        logRecord.setValue({ fieldId: LOG_FIELD_STATUS, value: STATUS_PENDING });
        return logRecord.save();
    }

    // The raw token is what goes in the emailed link; only its hash is
    // persisted, so a copy of the log record alone can't be used to forge
    // a valid approval link. Seeded from timestamp + randomness — a
    // real deployment should back this with a stronger CSPRNG source.
    function generateToken() {
        return hash(`${Date.now()}-${Math.random()}-${Math.random()}`);
    }

    function hash(value) {
        const hashObj = crypto.createHash({ algorithm: crypto.HashAlg.SHA256 });
        hashObj.update({ input: value, inputEncoding: encode.Encoding.UTF_8 });
        return hashObj.digest({ outputEncoding: encode.Encoding.HEX });
    }

    function sendApprovalEmail({ poId, poFields, approverEmail, approverName, rawToken }) {
        const approveLink = buildActionLink(rawToken, 'approve');
        const rejectLink = buildActionLink(rawToken, 'reject');
        const poPdf = render.transaction({ entityId: poId, printMode: render.PrintMode.PDF });

        const body = [
            `Hi ${approverName},`,
            '',
            `Purchase Order ${poFields.tranid} (Vendor: ${poFields.entity[0].text}, Total: ${poFields.total}) is awaiting your approval.`,
            '',
            `Approve: ${approveLink}`,
            `Reject: ${rejectLink}`,
            '',
            'You will be asked to verify a one-time code sent to this email address before your decision is recorded. This link is only valid for you and cannot be forwarded to complete approval.'
        ].join('\n');

        email.send({
            author: NOTIFICATION_SENDER_EMPLOYEE_ID,
            recipients: approverEmail,
            subject: `Action Required: Approve PO ${poFields.tranid}`,
            body,
            attachments: [poPdf]
        });
    }

    function buildActionLink(rawToken, action) {
        return url.resolveScript({
            scriptId: EXTERNAL_SUITELET_SCRIPT_ID,
            deploymentId: EXTERNAL_SUITELET_DEPLOYMENT_ID,
            returnExternalUrl: true,
            params: { token: rawToken, action }
        });
    }

    return { afterSubmit };
});
