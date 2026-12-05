// Creates, resets or deletes the demo company (docs/demo-company.md).
//
//   npm run demo              load the demo company, or wipe and load it again; create its sign-ins
//   npm run demo -- --delete  delete the demo company and its sign-ins
//   npm run demo -- --sql     print the load as SQL, for a local database (no sign-ins)
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PINOYHRIS_DEMO_DOMAIN and PINOYHRIS_DEMO_PASSWORD
// from the environment or from .env.local. Needs migration 0032.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { seed } from "@/lib/mock-data";
import { buildDemoPlan, DEMO_NAME } from "@/lib/demo";
import { DEMO_PEOPLE, demoEmail } from "@/lib/demo-people";

const args = new Set(process.argv.slice(2));

function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
loadEnvFile(".env.local");
loadEnvFile(".env");

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) fail(`${name} is not set. See docs/demo-company.md.`);
  return v;
}

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const domain = (process.env.PINOYHRIS_DEMO_DOMAIN ?? "").trim().toLowerCase() || (args.has("--sql") ? "demo.example.com" : need("PINOYHRIS_DEMO_DOMAIN"));

if (args.has("--sql")) {
  const plan = buildDemoPlan(seed, { domain, newId: randomUUID });
  const json = JSON.stringify({ organization: plan.organization, steps: plan.steps });
  if (json.includes("$demo$")) fail("The plan contains the SQL quote marker.");
  process.stdout.write(`select load_demo_company($demo$${json}$demo$::jsonb);\n`);
  process.exit(0);
}

const sb = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const emails = new Set(DEMO_PEOPLE.map((p) => demoEmail(p, domain)));

/** Deletes every demo company with the demo name, and the demo sign-ins. Real companies are never touched. */
async function wipe(client: SupabaseClient) {
  const { data: orgs, error } = await client.from("organizations").select("id").eq("is_demo", true).eq("name", DEMO_NAME);
  if (error) fail(`Couldn't look for the demo company: ${error.message}. Has migration 0032 been applied?`);
  for (const o of orgs ?? []) {
    const { error: e } = await client.rpc("delete_demo_company", { org: o.id });
    if (e) fail(`Couldn't delete the old demo company: ${e.message}`);
    console.log(`Deleted the old demo company ${o.id}.`);
  }
  for (let page = 1; ; page++) {
    const { data, error: e } = await client.auth.admin.listUsers({ page, perPage: 1000 });
    if (e) fail(`Couldn't list sign-ins: ${e.message}`);
    for (const u of data.users) {
      if (!u.email || !emails.has(u.email.toLowerCase())) continue;
      const { error: d } = await client.auth.admin.deleteUser(u.id);
      if (d) fail(`Couldn't delete the sign-in for ${u.email}: ${d.message}`);
    }
    if (data.users.length < 1000) break;
  }
}

async function main() {
  if (args.has("--delete")) {
    await wipe(sb);
    console.log("The demo company and its sign-ins are gone.");
    return;
  }

  const password = need("PINOYHRIS_DEMO_PASSWORD");
  if (password.length < 12) fail("PINOYHRIS_DEMO_PASSWORD needs at least 12 characters.");

  // A real company that already uses one of these emails would clash with the demo people.
  const { data: taken, error: te } = await sb.from("employees").select("work_email, organizations!inner(is_demo)").in("work_email", [...emails]).eq("organizations.is_demo", false);
  if (te) fail(`Couldn't check the demo emails: ${te.message}`);
  if (taken?.length) fail(`${taken[0].work_email} already belongs to a real company. Choose another PINOYHRIS_DEMO_DOMAIN.`);

  await wipe(sb);

  const plan = buildDemoPlan(seed, { domain, newId: randomUUID });
  const rows = plan.steps.reduce((n, s) => n + s.rows.length, 0);
  console.log(`Loading ${DEMO_NAME}: ${rows} rows in ${plan.steps.length} steps.`);
  const { error: le } = await sb.rpc("load_demo_company", { plan: { organization: plan.organization, steps: plan.steps } });
  if (le) fail(`Couldn't load the demo company: ${le.message}`);

  for (const p of plan.people) {
    const { data, error } = await sb.auth.admin.createUser({ email: p.email, password, email_confirm: true, user_metadata: { demo: true } });
    if (error || !data.user) fail(`Couldn't create the sign-in for ${p.email}: ${error?.message}`);
    const { error: le2 } = await sb.from("employees").update({ user_id: data.user.id }).eq("id", p.employeeId).eq("organization_id", plan.organization.id as string);
    if (le2) fail(`Couldn't link ${p.email}: ${le2.message}`);
  }

  console.log(`\nDemo company ready: ${plan.organization.id}\n`);
  console.log("Sign in at /demo, or with these emails and PINOYHRIS_DEMO_PASSWORD:\n");
  for (const p of plan.people) console.log(`  ${p.sub.padEnd(36)} ${p.label.padEnd(20)} ${p.email}`);
  console.log("");
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
