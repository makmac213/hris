"use client";
// Sign-in only. The anon key can't read any table (migration 0019); data comes from the server.

import { createBrowserClient } from "@supabase/ssr";

export const browserAuthClient = () => createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
