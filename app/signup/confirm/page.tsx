import type { Metadata } from "next";
import { ConfirmSignup } from "@/features/auth/ConfirmSignup";

export const metadata: Metadata = { title: "Setting up your company" };

export default function ConfirmSignupPage() {
  return <ConfirmSignup />;
}
