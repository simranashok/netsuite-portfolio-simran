# PO Approval via Email (No Login)

Lets a Purchase Order approver approve or reject directly from an emailed
link — no NetSuite login — while still requiring mandatory OTP
verification before the decision counts. Three scripts, no Client Script:
all validation and processing happens server-side.

## Custom Record: PO Email Approval Token/Log

`customrecord_po_email_approval_log` tracks one row per approval request
and is the audit trail for the whole flow.

| Field | Purpose |
|---|---|
| `custrecord_poeat_po` | The Purchase Order |
| `custrecord_poeat_approver` | Intended approver (Employee) |
| `custrecord_poeat_approver_email` | Approver's email at time of send |
| `custrecord_poeat_token_hash` | SHA-256 hash of the bearer token (raw token never stored) |
| `custrecord_poeat_token_expiry` | Link expiry |
| `custrecord_poeat_action` | Approve / Reject |
| `custrecord_poeat_status` | Pending, OTP Sent, Submitted, Approved, Rejected, Expired, Error |
| `custrecord_poeat_otp_hash` | SHA-256 hash of the current OTP |
| `custrecord_poeat_otp_expiry` | OTP validity window |
| `custrecord_poeat_otp_attempts` | Failed OTP attempt counter |
| `custrecord_poeat_email_sent` | When the approval email went out |
| `custrecord_poeat_submitted` | When the approver's decision was recorded |
| `custrecord_poeat_processed` | When the Scheduled Script applied it |
| `custrecord_poeat_reject_reason` | Mandatory reason on reject |
| `custrecord_poeat_error` | Error detail if processing failed |

## Flow

1. **UE_POApprovalEmailNotifier** (User Event, `afterSubmit` on Purchase
   Order) — if the PO is Pending Approval and has a Next Approver, and no
   active log record already exists for that PO + approver (duplicate
   prevention), it generates a random token, stores only its hash on a
   new log record, and emails the approver an Approve link and a Reject
   link (built with `N/url`) plus the PO PDF (`N/render`).
2. Approver clicks a link → **SL_POApprovalExternal** (external Suitelet,
   deployed *Available without Login*). `GET` validates the token (exists,
   unexpired, not already used), re-checks the PO is still pending and the
   approver is still current, then emails a fresh 6-digit OTP to the
   approver's address **on the log record** — never to whatever address
   might have opened the link — and shows an OTP entry form (with a
   mandatory rejection-reason field when the action is Reject).
3. `POST` validates the OTP against its stored hash, tracks failed
   attempts (locking the link after 5), and — once verified — sets the
   log record's status to Submitted. The Suitelet never writes to the PO
   itself.
4. **SS_POApprovalProcessor** (Scheduled Script) picks up Submitted log
   records, re-validates the PO is still pending and the approver still
   current (it may have moved on since submission), then applies the
   Approve/Reject to the PO and marks the log Approved/Rejected —or Error,
   with the message captured, if a validation fails at this final step.

## Why OTP is mandatory

The email link alone can't approve or reject anything — it only unlocks
an OTP challenge sent to the approver's own address. This stops
accidental approval from email-scanner auto-click, and means a forwarded
email can't be used to complete the approval, since the code goes to the
original approver only.

## Files

| File | Script Type | Role |
|---|---|---|
| [`UE_POApprovalEmailNotifier.js`](UE_POApprovalEmailNotifier.js) | User Event | Detects pending approval, issues token, sends approval email + PO PDF |
| [`SL_POApprovalExternal.js`](SL_POApprovalExternal.js) | Suitelet (external) | Validates link, OTP challenge/verify, captures decision |
| [`SS_POApprovalProcessor.js`](SS_POApprovalProcessor.js) | Scheduled Script | Applies verified decisions to the PO, governance-aware |

Reference/illustrative implementation written to demonstrate the pattern —
not derived from any employer or client codebase. Record/field/script/
deployment ids (`customrecord_po_email_approval_log` and its
`custrecord_poeat_*` fields, `custbody_po_rejection_reason`,
`customscript_sl_po_approval_ext` / `customdeploy_sl_po_approval_ext`) are
representative placeholders, not real configuration.
