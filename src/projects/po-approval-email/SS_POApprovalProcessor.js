/**
 * @NApiVersion 2.1
 * @NScriptType ScheduledScript
 *
 * SS_POApprovalProcessor
 * ------------------------
 * Applies OTP-verified email approval decisions to their Purchase Orders.
 * SL_POApprovalExternal never touches the PO directly — it only marks a
 * PO Email Approval Token/Log record "Submitted" once the approver has
 * verified their OTP. This script is the only place the transaction
 * itself gets updated, so a duplicate click or a slow network retry on
 * the Suitelet can't double-process the same decision.
 *
 * For each Submitted log record, it re-validates that the PO is still
 * pending and that the log's approver is still the current Next Approver
 * before applying Approve/Reject — the same PO could have moved on via
 * another channel between submission and this run. Failures are captured
 * per record (status -> Error, with the message) rather than aborting
 * the batch.
 *
 * Reference/illustrative implementation written to demonstrate the
 * pattern — not derived from any employer or client codebase.
 */
define(['N/record', 'N/search', 'N/runtime', 'N/log'], (record, search, runtime, log) => {

    const PO_RECORD_TYPE = record.Type.PURCHASE_ORDER;
    const APPROVAL_STATUS_PENDING = '1';
    const APPROVAL_STATUS_APPROVED = '2';
    const APPROVAL_STATUS_REJECTED = '3';

    const LOG_RECORD_TYPE = 'customrecord_po_email_approval_log';
    const LOG_FIELD_PO = 'custrecord_poeat_po';
    const LOG_FIELD_APPROVER = 'custrecord_poeat_approver';
    const LOG_FIELD_ACTION = 'custrecord_poeat_action';
    const LOG_FIELD_STATUS = 'custrecord_poeat_status';
    const LOG_FIELD_PROCESSED = 'custrecord_poeat_processed';
    const LOG_FIELD_REJECT_REASON = 'custrecord_poeat_reject_reason';
    const LOG_FIELD_ERROR = 'custrecord_poeat_error';

    const STATUS_SUBMITTED = '3';
    const STATUS_APPROVED = '4';
    const STATUS_REJECTED = '5';
    const STATUS_ERROR = '7';

    const ACTION_APPROVE = '1';
    const ACTION_REJECT = '2';

    // Representative placeholder — optional PO body field for the rejection
    // reason, per the assumption that the customer confirms it's available.
    const PO_REJECTION_REASON_FIELD = 'custbody_po_rejection_reason';

    const GOVERNANCE_THRESHOLD = 200;

    function execute(context) {
        let processed = 0;
        let failed = 0;

        findSubmittedLogs().run().each((result) => {
            if (runtime.getCurrentScript().getRemainingUsage() < GOVERNANCE_THRESHOLD) {
                log.audit({ title: 'Yielding before governance limit', details: `Processed ${processed} so far this run` });
                return false; // stop iterating; scheduler will re-trigger the next deployment cycle
            }

            try {
                applyDecision(result);
                processed += 1;
            } catch (e) {
                failed += 1;
                recordError(result.id, e.message || String(e));
                log.error({ title: `Failed to process log ${result.id}`, details: e });
            }

            return true;
        });

        log.audit({ title: 'PO approval processing complete', details: `Processed: ${processed}, Failed: ${failed}` });
    }

    function findSubmittedLogs() {
        return search.create({
            type: LOG_RECORD_TYPE,
            filters: [[LOG_FIELD_STATUS, 'anyof', STATUS_SUBMITTED]],
            columns: [LOG_FIELD_PO, LOG_FIELD_APPROVER, LOG_FIELD_ACTION, LOG_FIELD_REJECT_REASON]
        });
    }

    function applyDecision(result) {
        const logId = result.id;
        const poId = result.getValue(LOG_FIELD_PO);
        const approverId = result.getValue(LOG_FIELD_APPROVER);
        const action = result.getValue(LOG_FIELD_ACTION);
        const rejectReason = result.getValue(LOG_FIELD_REJECT_REASON);

        const poFields = search.lookupFields({ type: PO_RECORD_TYPE, id: poId, columns: ['approvalstatus', 'nextapprover'] });
        const currentApprover = Array.isArray(poFields.nextapprover) && poFields.nextapprover.length
            ? poFields.nextapprover[0].value
            : null;
        const currentStatus = poFields.approvalstatus ? poFields.approvalstatus[0].value : null;

        if (currentStatus !== APPROVAL_STATUS_PENDING) {
            recordError(logId, 'PO is no longer pending approval.');
            return;
        }

        if (currentApprover !== approverId) {
            recordError(logId, 'Approver is no longer the current approver for this PO.');
            return;
        }

        if (action === ACTION_APPROVE) {
            record.submitFields({ type: PO_RECORD_TYPE, id: poId, values: { approvalstatus: APPROVAL_STATUS_APPROVED } });
            markProcessed(logId, STATUS_APPROVED);
        } else if (action === ACTION_REJECT) {
            record.submitFields({
                type: PO_RECORD_TYPE,
                id: poId,
                values: { approvalstatus: APPROVAL_STATUS_REJECTED, [PO_REJECTION_REASON_FIELD]: rejectReason }
            });
            markProcessed(logId, STATUS_REJECTED);
        } else {
            recordError(logId, `Unrecognized action value: ${action}`);
        }
    }

    function markProcessed(logId, status) {
        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: logId,
            values: { [LOG_FIELD_STATUS]: status, [LOG_FIELD_PROCESSED]: new Date() }
        });
    }

    function recordError(logId, message) {
        record.submitFields({
            type: LOG_RECORD_TYPE,
            id: logId,
            values: { [LOG_FIELD_STATUS]: STATUS_ERROR, [LOG_FIELD_ERROR]: message, [LOG_FIELD_PROCESSED]: new Date() }
        });
    }

    return { execute };
});
