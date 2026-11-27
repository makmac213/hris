import { OffboardingCaseView } from "@/features/offboarding/OffboardingCaseView";

export const metadata = { title: "Offboarding case" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OffboardingCaseView id={id} />;
}
