# Simran Ashok

### NetSuite Principal Developer & Consultant

![NetSuite](https://img.shields.io/badge/NetSuite-Principal%20Developer-1C8C42?style=flat-square)
![SuiteScript](https://img.shields.io/badge/SuiteScript-2.x-F80000?style=flat-square)
![Integrations](https://img.shields.io/badge/Integrations-SFTP%20%7C%20REST%20%7C%20Pagero-0A66C2?style=flat-square)
![Role](https://img.shields.io/badge/Focus-Architecture%20%26%20Delivery-444444?style=flat-square)

---

## About

I work as a NetSuite Principal Developer/Consultant, owning the full lifecycle of NetSuite implementations end to end - solution architecture, development, integration, and delivery estimation. I typically run as the sole developer/architect on engagements, translating business requirements directly into technical design and shipped automation across core ERP processes.

## Core Expertise

### Business Process Ownership

| Process | Scope |
|---|---|
| Lead to Cash | End-to-end sales cycle automation in NetSuite |
| Order to Cash | Order management through collections |
| Sales Process | Quote, order, and fulfillment workflows |
| Invoicing & Billing | Automated invoice generation and billing workflows |
| Payment Processing | Payment automation and reconciliation |
| Revenue Recognition | Amortization schedules and journal entry automation |

### SuiteScript Development

| Script Type | Purpose |
|---|---|
| User Event Script | Record-level business logic (before/after submit, before load) |
| Client Script | Field-level validation and dynamic form behavior |
| Scheduled Script | Background and batch processing |
| Map/Reduce Script | High-volume, scalable data processing |
| Suitelet | Custom UI pages and guided workflows |
| RESTlet | Integration endpoints for external systems |

### Integration & Automation

- Pagero to NetSuite e-invoicing integration
- SFTP-based file transfer integrations
- REST-based system-to-system automation

### Solution Architecture & Delivery

- Independently leads solution design, technical architecture, and effort estimation
- Owns the complete project lifecycle: requirements, design, build, test, deployment
- Deep working knowledge of NetSuite navigation and configuration across modules

## Code Samples

The [`src/`](src/) directory contains SuiteScript 2.1 reference implementations covering User Event, Client Script, Scheduled Script, Map/Reduce, Suitelet, RESTlet, reusable SFTP integration, Pagero connector logic, and shared journal entry utilities. See [`src/README.md`](src/README.md) for the full index and how the pieces connect.

These are original, illustrative reference implementations written to demonstrate enterprise NetSuite patterns. They are not copied from any employer or client engagement.

### Sales Process Automation

This sample automates a simple sales order lifecycle from a custom staging record:

- Finds pending sales request records.
- Creates Sales Orders automatically.
- Updates the source request with status, Sales Order reference, Fulfillment reference, and error details.
- Attempts automatic Item Fulfillment after Sales Order creation.
- Captures failed records with actionable error messages.

Flow:

```text
Auto Sales Request
        |
        v
Map/Reduce Script finds PENDING records
        |
        v
Sales Order is created
        |
        v
Source request is updated with Sales Order reference
        |
        v
Item Fulfillment is created
        |
        v
Source request is marked FULFILLED
```

Files:

- [`src/FileCabinet/SuiteScripts/sales_automation/automated_sales_order_process_mr.js`](src/FileCabinet/SuiteScripts/sales_automation/automated_sales_order_process_mr.js)
- [`docs/sales-process-automation-setup.md`](docs/sales-process-automation-setup.md)

Default staging record:

```text
customrecord_auto_sales_request
```

Default statuses:

```text
PENDING
ORDER_CREATED
FULFILLED
ERROR
```

Production considerations:

- Test in a NetSuite Sandbox before enabling in production.
- Confirm required transaction fields, approval workflows, inventory availability, location rules, and shipping setup.
- Review role permissions and deployment frequency before scheduling.

## Certifications

### NetSuite

- NetSuite Certified SuiteFoundation Specialist
- NetSuite Certified ERP Consultant Professional
- NetSuite Certified Application Developer Professional
- NetSuite Certified SuiteCloud Developer Professional
- NetSuite Certified Web Services Developer Professional
- NetSuite Certified Administrator Professional
- NetSuite Certified AI Foundations Associate

### Oracle Cloud & Other

- Oracle Cloud Infrastructure 2025 Certified AI Foundations Associate
- Oracle Cloud Infrastructure 2025 Certified Generative AI Professional
- Oracle CPQ 2026 Certified Implementation Professional
- Oracle Certified Professional, Java EE 7 Application Developer

## Connect

- LinkedIn: [linkedin.com/in/simran-ashok](https://www.linkedin.com/in/simran-ashok)
