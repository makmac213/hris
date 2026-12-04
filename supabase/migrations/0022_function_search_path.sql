-- Supabase security advisor follow-ups (docs/security-audit.md). Neither was reachable from a browser, because
-- anon and authenticated can't execute any function in public (0019), but both are cheap to close.

-- 1. Pin search_path on every function that didn't, so a function never resolves a name through a schema the
--    caller put first (lint 0011_function_search_path_mutable).
alter function shift_span_minutes(shift_codes) set search_path = public, pg_temp;
alter function decide_correction(uuid, uuid, boolean, text) set search_path = public, pg_temp;
alter function shift_assignment_leave_guard() set search_path = public, pg_temp;
alter function can_approve(uuid, uuid) set search_path = public, pg_temp;
alter function payslips_read_only() set search_path = public, pg_temp;
alter function record_punch(uuid, uuid, time_record_kind, timestamptz, date, uuid, text, double precision, double precision, real, text) set search_path = public, pg_temp;
alter function audit_log_append_only() set search_path = public, pg_temp;
alter function audit_value(text, jsonb) set search_path = public, pg_temp;
alter function org_guard() set search_path = public, pg_temp;
alter function audit_private(text, text) set search_path = public, pg_temp;
alter function audit_shown(text, text, jsonb) set search_path = public, pg_temp;

-- 2. current_org() is only used by the restrictive company policies. Signed-in browsers have no table access, so
--    they never need it; without execute, those policies fail closed (lint 0029).
revoke execute on function current_org() from authenticated;
