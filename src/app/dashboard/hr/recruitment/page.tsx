import { RecruitmentShell } from "@/components/hr/recruitment/recruitment-shell";

import { RecruitmentDesignPreview } from "@/components/hr/recruitment/recruitment-design-preview";

export default async function RecruitmentPage({ searchParams }: { searchParams: Promise<{ previa?: string }> }) {

  if (process.env.NODE_ENV === "development" && (await searchParams).previa === "layouts") return <RecruitmentDesignPreview />;

  return <RecruitmentShell section="jobs" />;
}
