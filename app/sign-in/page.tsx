import type { Metadata } from "next";
import { SignInForm } from "@/features/auth/SignInForm";
import { demoConfig } from "@/lib/demo-people";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const q = await searchParams;
  return <SignInForm next={q.next ?? "/"} error={q.error ?? null} demo={!!demoConfig()} />;
}
