import { OpeningView } from "@/features/recruitment/RecruitmentView";

export const metadata = { title: "Opening" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OpeningView id={id} />;
}
