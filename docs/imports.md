# Importing employees and pay from a CSV

Phase 18. For going live with a workforce that already exists, and for bulk updates afterwards. Admin and HR open **Employees, Import** (`/employees/import`), download the template, fill it in a spreadsheet, save it as CSV (UTF-8) and upload it. Every row is checked and shown before anything is saved. Nothing changes until they press **Import**.

## How rows are matched

- One row is one person. `work_email` is required on every row and is how a row finds someone already in PinoyHRIS (case doesn't matter).
- No match: the row adds a new person. Match: the row updates that person.
- For people already here, an empty cell keeps what's on file. A cell can't clear a value; do that on the profile.
- A row whose values are all the same as the record is "No change" and saves nothing, so the same file can be imported twice safely.
- `employee_number` is optional. If it's given it must not belong to someone else. If it's empty for someone new, the next number is given with the company's usual prefix.

## Columns

The template lists all 33 columns with a sample row. Column names are matched without regard to case, and spaces or dashes count as underscores. Columns it doesn't know are ignored and named in the preview.

| Group | Columns | Notes |
| --- | --- | --- |
| Person | first_name, middle_name, last_name, preferred_name, phone, birth_date, sex | For someone new, first_name and last_name are required. sex is M or F, as on the PhilHealth record. |
| Job | job_title, department, branch, client, manager_email, start_date | For someone new, job_title, department, branch and start_date are required. A department name that doesn't exist yet is created. A branch must exist already (Organization). client is a client code or name. manager_email is someone already here or someone in the same file. |
| Terms | employment_type, employment_status, regularized_on, contract_end_date | Project, seasonal and fixed-term employment needs a contract_end_date. |
| Schedule | shift_code, rest_days | rest_days like "Sat Sun" or "Fri Sat". Empty for someone new means Saturday and Sunday. |
| Pay | pay_basis, rate, managerial, on_ph_payroll, pay_effective_from | pay_basis is monthly or hourly. rate in PHP and may include commas. managerial and on_ph_payroll are yes or no. |
| Government and bank | tin, sss_no, philhealth_no, pagibig_mid, bank, bank_account_no, bank_account_name | The same format checks as the profile's Government numbers section. bank is a code like BDO. |

Dates may be YYYY-MM-DD or MM/DD/YYYY.

## What's checked

A row with any error is skipped and the rest still import. The preview shows the reason next to each skipped row, so the file can be fixed and uploaded again.

Errors:

- work_email missing or not an email; the same email or employee number twice in the file; an employee number that belongs to someone else.
- A required field missing for someone new.
- Dates that aren't real dates; unknown branch, client, shift code or bank; values outside the allowed lists.
- Government numbers in the wrong format.
- Pay that looks wrong: a monthly rate under ₱1,000 or an hourly rate over ₱10,000 (usually the wrong pay_basis).
- Managers: not here and not in the file, someone who has left, themselves, or a chain that loops back. A row whose manager's row has errors waits for that row.
- Someone who has left. Former employees aren't changed by an import.

Warnings (the row still imports):

- A new department will be created.
- A rate below the minimum wage setting. Payroll flags it and won't finalize until it's fixed, as for anyone else.
- No pay given for someone new: they aren't on payroll until pay is set.
- start_date differs from the record. Start dates aren't changed by an import, because they drive leave, probation and final pay; change it on the profile.

## What's saved

- **New people** are saved with their pay, a "hired" employment event noted "Imported", and their government numbers and bank account if given. They don't get an onboarding checklist: an import records people who already work here. Someone whose start date is after today is marked as onboarding. People with a Philippine branch and no employment_status are recorded as regular.
- **Updates** change only the columns given. A new job title or department also adds a title change or transfer event dated today, so the employment history stays complete. Pay is changed on the current compensation row.
- **New departments** are added first, then people (managers before their reports), then events, pay and government numbers.

## API

`POST /api/v1/imports/employees` with `{ "csv": "...", "dry_run": true }`. Admin and HR, or an API key with `employees:write`.

- `dry_run` is true by default, so a script that forgets it only gets a preview.
- The answer has `summary` (create, update, unchanged, skipped), `new_departments`, `ignored_columns` and `rows` (line, action, errors, warnings, changes).
- A file that can't be read at all (no work_email column, a column twice, too many rows) is a 422 with the reason under `error.details.csv`.
- Limits: 3,000 rows and 900 KB per file, under the API's 1 MB body cap. Split bigger files.

The browser and the server run the same checks (`lib/import.ts`), so the preview always matches what's saved.

## No database change

Imports write to tables that already exist (departments, employees, employment_events, compensation, employee_statutory). There's no migration for this phase.

## Not yet

- Year-to-date payroll figures for a mid-year go-live (listed under payroll in the roadmap).
- Leave balances carried over from the old system. Today they're entered as leave adjustments.
- Excel files directly. Save as CSV first.
- An undo for a whole import. Each change is in the audit log.
