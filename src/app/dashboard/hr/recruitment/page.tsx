import { RecruitmentShell } from "@/components/hr/recruitment/recruitment-shell";
import { RecruitmentComingSoon } from "@/components/hr/recruitment/recruitment-coming-soon";

import { RecruitmentDesignPreview } from "@/components/hr/recruitment/recruitment-design-preview";

export default async function RecruitmentPage({ searchParams }: { searchParams: Promise<{ previa?: string }> }) {
  if (process.env.NODE_ENV === "production") {
    return <RecruitmentComingSoon title="Gestão da vaga em construção" />;
  }

  if ((await searchParams).previa === "layouts") return <RecruitmentDesignPreview />;

  return <RecruitmentShell section="jobs" />;
}
