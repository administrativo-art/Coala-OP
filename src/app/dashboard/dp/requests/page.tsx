"use client";

import { HrRequestsPage } from "@/features/hr/requests/hr-requests-page";
import { PayrollConversationQueue } from "@/features/dp/payroll-cycle/payroll-conversation-queue";
import { useAuth } from "@/hooks/use-auth";

export default function DpRequestsPage() {
  const { permissions, isDefaultAdmin } = useAuth();
  const canRequests = isDefaultAdmin || permissions.dp?.requests?.view === true;
  const canPayslips = permissions.dp?.view === true && permissions.dp?.payslips?.respond === true;
  if (!canRequests && !canPayslips) {
    return <p className="p-6 text-muted-foreground">Sem permissão para acessar Solicitações.</p>;
  }
  return <div className="space-y-6">{canRequests ? <HrRequestsPage /> : null}{canPayslips ? <PayrollConversationQueue /> : null}</div>;
}
