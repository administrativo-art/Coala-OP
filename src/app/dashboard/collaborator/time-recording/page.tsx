"use client";

import { use } from "react";

import { MyTimeRecordingPage, parseTimeRecordingView } from "@/features/dp/rep-p/my-time-recording-page";

export default function CollaboratorTimeRecordingRoute({ searchParams }: { searchParams: Promise<{ view?: string; month?: string }> }) {
  const query = use(searchParams);
  return <MyTimeRecordingPage initialView={parseTimeRecordingView(query.view)} month={/^\d{4}-(0[1-9]|1[0-2])$/.test(query.month ?? "") ? query.month : undefined} />;
}
