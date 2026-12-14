import { Suspense } from "react";
import { CashCountingHub } from "@/features/financial/cash-counting-sessions/components/cash-counting-hub";
export default function Page(){return <Suspense fallback={<p>Carregando…</p>}><CashCountingHub/></Suspense>;}
