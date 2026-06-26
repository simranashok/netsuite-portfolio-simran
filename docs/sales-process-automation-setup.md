# Sales Process Automation Setup

This starter automation uses a NetSuite Map/Reduce script to create Sales Orders from a custom staging record, update the source data with the result, and create Item Fulfillment automatically.

## 1. Create the staging custom record

Create a custom record type with this script ID:

```text
customrecord_auto_sales_request
```

Add these fields:

| Field label | Field ID | Type | Notes |
| --- | --- | --- | --- |
| Status | `custrecord_asr_status` | Free-form Text or List | Use `PENDING`, `ORDER_CREATED`, `FULFILLED`, `ERROR` |
| Customer | `custrecord_asr_customer` | List/Record: Customer | Required |
| Item | `custrecord_asr_item` | List/Record: Item | Required |
| Quantity | `custrecord_asr_quantity` | Decimal Number | Required |
| Location | `custrecord_asr_location` | List/Record: Location | Optional unless your account requires it |
| Memo | `custrecord_asr_memo` | Free-form Text | Optional |
| Sales Order | `custrecord_asr_sales_order` | List/Record: Transaction | Updated by script |
| Fulfillment | `custrecord_asr_fulfillment` | List/Record: Transaction | Updated by script |
| Error Message | `custrecord_asr_error_message` | Long Text | Updated by script |

## 2. Upload the script

Upload this file to the NetSuite File Cabinet:

```text
src/FileCabinet/SuiteScripts/sales_automation/automated_sales_order_process_mr.js
```

Then create a Script record:

```text
Script Type: Map/Reduce
API Version: 2.1
```

## 3. Deploy the script

Create a deployment and set it to run on demand or on a schedule, for example every 15 minutes.

Recommended deployment settings:

```text
Status: Scheduled
Execute As Role: Administrator or a role with Sales Order and Item Fulfillment permissions
Queue: 1
Concurrency Limit: 1 for first testing
```

## 4. Test flow

1. Create a new `Auto Sales Request` record.
2. Set Status to `PENDING`.
3. Select Customer, Item, Quantity, and Location.
4. Run the Map/Reduce deployment.
5. Confirm the source record changes to `FULFILLED`.
6. Open the Sales Order and Item Fulfillment links saved on the source record.

## Notes

- Auto fulfillment only works when the Sales Order can be transformed into Item Fulfillment in your account.
- If inventory, approvals, shipping setup, mandatory fields, or location rules block fulfillment, the request status becomes `ERROR` and the message is saved in `custrecord_asr_error_message`.
- If your custom record or field IDs are different, update the `CONFIG` object at the top of the script.
