"use client";

import { PageHero } from "@/components/patterns/page-hero";
import { CompetenceClosureSection } from "@/features/dp/time-adjustments/closure-section";
import { useAuth } from "@/hooks/use-auth";
import { RegionalPayrollSection } from "@/features/dp/payroll-cycle/regional-payroll-section";
import { PageContainer } from "@/components/layout/page-container";

export default function DpTimeClosurePage() {
  const { firebaseUser, permissions, isDefaultAdmin, users } = useAuth({ directory: true });
  const canPoint = isDefaultAdmin || (permissions.dp?.view === true && (permissions.dp?.timeClosure?.close === true || permissions.dp?.timeClosure?.reopen === true));
  const canPayroll = permissions.dp?.view === true && permissions.dp?.payroll?.view === true;
  if (!canPoint && !canPayroll) {
    return <p className="p-6 text-muted-foreground">Sem permissão para acessar o fechamento do ponto.</p>;
  }
  return (
    <PageContainer className="system-standard-page space-y-5 pb-8 font-ds">
      <PageHero
        kicker="Departamento Pessoal · Gestão do colaborador"
        title="Fechamento mensal"
        subtitle="Ponto, contador, recibos, pagamento e documentos por regional e competência."
      />
      {canPoint ? <CompetenceClosureSection firebaseUser={firebaseUser} people={users} payrollGrants={canPayroll ? permissions.dp.payroll : undefined} />
        : <RegionalPayrollSection firebaseUser={firebaseUser} grants={permissions.dp.payroll!} />}
    </PageContainer>
  );
}
