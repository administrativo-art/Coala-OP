import { LegacyCashRoute } from "@/features/financial/cash-counting-sessions/components/legacy-cash-route";
export default async function Page({params}:{params:Promise<{sessionId:string}>}){const {sessionId}=await params;return <LegacyCashRoute sessionId={sessionId}/>;}
