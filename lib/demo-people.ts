// The people you can be in the sample company: "view as" in the prototype, and the sign-ins of a demo company
// (docs/demo-company.md). `email` is the part of their work email before the @.

export const DEMO_PEOPLE = [
  { id: "e04", email: "marisol.delacruz", label: "Marisol Dela Cruz", sub: "Admin" },
  { id: "e01", email: "amara.okafor", label: "Amara Okafor", sub: "Executive" },
  { id: "e10", email: "leah.santos", label: "Leah Santos", sub: "HR" },
  { id: "e40", email: "jerome.tolentino", label: "Jerome Tolentino", sub: "Operations" },
  { id: "e41", email: "angelica.santiago", label: "Angelica Santiago", sub: "Team lead" },
  { id: "e06", email: "priya.raman", label: "Priya Raman", sub: "Manager" },
  { id: "e16", email: "miguel.ramos", label: "Miguel Ramos", sub: "Employee" },
  { id: "e25", email: "paolo.mendoza", label: "Paolo Mendoza", sub: "Employee, half-day" },
  { id: "e48", email: "noel.pascual", label: "Noel Pascual", sub: "Employee, with a notice to explain" },
] as const;

export type DemoPerson = (typeof DEMO_PEOPLE)[number];

/** Demo sign-in is on when the app runs on Supabase with the demo password and the demo email domain. */
export function demoConfig(): { domain: string; password: string } | null {
  if ((process.env.PINOYHRIS_DATA ?? process.env.HALDEN_DATA) !== "supabase") return null;
  const domain = process.env.PINOYHRIS_DEMO_DOMAIN?.trim().toLowerCase();
  const password = process.env.PINOYHRIS_DEMO_PASSWORD;
  return domain && password ? { domain, password } : null;
}

export const demoEmail = (p: Pick<DemoPerson, "email">, domain: string) => `${p.email}@${domain}`;
