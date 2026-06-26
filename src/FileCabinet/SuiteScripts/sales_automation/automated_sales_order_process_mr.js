/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 *
 * Simple Sales Process Automation
 * - Reads pending sales requests from a custom staging record.
 * - Creates a Sales Order.
 * - Updates the staging record with status and Sales Order reference.
 * - Attempts automatic Item Fulfillment when the Sales Order can be fulfilled.
 */
define(['N/record', 'N/runtime', 'N/search', 'N/log'], (record, runtime, search, log) => {
  const CONFIG = {
    stagingRecordType: 'customrecord_auto_sales_request',
    fields: {
      status: 'custrecord_asr_status',
      customer: 'custrecord_asr_customer',
      item: 'custrecord_asr_item',
      quantity: 'custrecord_asr_quantity',
      location: 'custrecord_asr_location',
      memo: 'custrecord_asr_memo',
      salesOrder: 'custrecord_asr_sales_order',
      fulfillment: 'custrecord_asr_fulfillment',
      errorMessage: 'custrecord_asr_error_message',
    },
    statuses: {
      pending: 'PENDING',
      orderCreated: 'ORDER_CREATED',
      fulfilled: 'FULFILLED',
      error: 'ERROR',
    },
  };

  function getInputData() {
    return search.create({
      type: CONFIG.stagingRecordType,
      filters: [[CONFIG.fields.status, 'is', CONFIG.statuses.pending]],
      columns: [
        'internalid',
        CONFIG.fields.customer,
        CONFIG.fields.item,
        CONFIG.fields.quantity,
        CONFIG.fields.location,
        CONFIG.fields.memo,
      ],
    });
  }

  function map(context) {
    const result = JSON.parse(context.value);
    const requestId = result.id;

    try {
      const data = readRequest(result);
      validateRequest(data);

      const salesOrderId = createSalesOrder(data);
      updateRequest(requestId, {
        [CONFIG.fields.status]: CONFIG.statuses.orderCreated,
        [CONFIG.fields.salesOrder]: salesOrderId,
        [CONFIG.fields.errorMessage]: '',
      });

      const fulfillmentId = fulfillSalesOrder(salesOrderId, data.location);
      updateRequest(requestId, {
        [CONFIG.fields.status]: CONFIG.statuses.fulfilled,
        [CONFIG.fields.fulfillment]: fulfillmentId,
        [CONFIG.fields.errorMessage]: '',
      });

      context.write({
        key: requestId,
        value: JSON.stringify({ salesOrderId, fulfillmentId }),
      });
    } catch (error) {
      log.error({
        title: `Sales automation failed for request ${requestId}`,
        details: error,
      });

      updateRequest(requestId, {
        [CONFIG.fields.status]: CONFIG.statuses.error,
        [CONFIG.fields.errorMessage]: error.message || String(error),
      });
    }
  }

  function readRequest(result) {
    const getValue = (fieldId) => result.values[fieldId]?.value || result.values[fieldId];

    return {
      customer: getValue(CONFIG.fields.customer),
      item: getValue(CONFIG.fields.item),
      quantity: Number(getValue(CONFIG.fields.quantity)),
      location: getValue(CONFIG.fields.location),
      memo: getValue(CONFIG.fields.memo) || 'Auto-created Sales Order',
    };
  }

  function validateRequest(data) {
    if (!data.customer) {
      throw new Error('Customer is required.');
    }

    if (!data.item) {
      throw new Error('Item is required.');
    }

    if (!data.quantity || data.quantity <= 0) {
      throw new Error('Quantity must be greater than zero.');
    }
  }

  function createSalesOrder(data) {
    const salesOrder = record.create({
      type: record.Type.SALES_ORDER,
      isDynamic: true,
    });

    salesOrder.setValue({ fieldId: 'entity', value: data.customer });
    salesOrder.setValue({ fieldId: 'memo', value: data.memo });

    if (data.location) {
      salesOrder.setValue({ fieldId: 'location', value: data.location });
    }

    salesOrder.selectNewLine({ sublistId: 'item' });
    salesOrder.setCurrentSublistValue({
      sublistId: 'item',
      fieldId: 'item',
      value: data.item,
    });
    salesOrder.setCurrentSublistValue({
      sublistId: 'item',
      fieldId: 'quantity',
      value: data.quantity,
    });

    if (data.location) {
      salesOrder.setCurrentSublistValue({
        sublistId: 'item',
        fieldId: 'location',
        value: data.location,
      });
    }

    salesOrder.commitLine({ sublistId: 'item' });

    return salesOrder.save({
      enableSourcing: true,
      ignoreMandatoryFields: false,
    });
  }

  function fulfillSalesOrder(salesOrderId, location) {
    const fulfillment = record.transform({
      fromType: record.Type.SALES_ORDER,
      fromId: salesOrderId,
      toType: record.Type.ITEM_FULFILLMENT,
      isDynamic: true,
    });

    if (location) {
      fulfillment.setValue({ fieldId: 'shipstatus', value: 'C' });
    }

    const lineCount = fulfillment.getLineCount({ sublistId: 'item' });

    for (let line = 0; line < lineCount; line += 1) {
      fulfillment.selectLine({ sublistId: 'item', line });
      fulfillment.setCurrentSublistValue({
        sublistId: 'item',
        fieldId: 'itemreceive',
        value: true,
      });
      fulfillment.commitLine({ sublistId: 'item' });
    }

    return fulfillment.save({
      enableSourcing: true,
      ignoreMandatoryFields: false,
    });
  }

  function updateRequest(requestId, values) {
    record.submitFields({
      type: CONFIG.stagingRecordType,
      id: requestId,
      values,
      options: {
        enableSourcing: false,
        ignoreMandatoryFields: true,
      },
    });
  }

  function summarize(summary) {
    if (summary.inputSummary.error) {
      log.error({ title: 'Input error', details: summary.inputSummary.error });
    }

    summary.mapSummary.errors.iterator().each((key, error) => {
      log.error({ title: `Map error for request ${key}`, details: error });
      return true;
    });

    log.audit({
      title: 'Sales automation completed',
      details: {
        scriptId: runtime.getCurrentScript().id,
        usage: summary.usage,
        yields: summary.yields,
        concurrency: summary.concurrency,
      },
    });
  }

  return { getInputData, map, summarize };
});
